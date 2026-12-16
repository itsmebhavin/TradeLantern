// Period maths on the engine's daily series: returns for 1D … MAX, monthly returns, benchmarks.

import { addDays, addMonths, addYears, diffDays, toDate } from './dates';
import type { DayPoint, PricePoint } from './types';
import { xirr, type Flow } from './xirr';

export type RangeId = '1D' | 'WTD' | 'MTD' | 'YTD' | '1Y' | '3Y' | '5Y' | 'MAX' | string;

export const RANGES: { id: RangeId; label: string }[] = [
  { id: '1D', label: '1D' },
  { id: 'WTD', label: 'WTD' },
  { id: 'MTD', label: 'MTD' },
  { id: 'YTD', label: 'YTD' },
  { id: '1Y', label: '1Y' },
  { id: '3Y', label: '3Y' },
  { id: '5Y', label: '5Y' },
  { id: 'MAX', label: 'Max' }
];

/**
 * The baseline date of a range: the period starts at the close of this day.
 * Calendar years can be requested as e.g. "2024".
 */
export function rangeBaseline(range: RangeId, end: string, first: string | null): string {
  // With no first activity known, ranges are not clamped (MAX then falls back to 100 years).
  const dayBeforeFirst = first ? addDays(first, -1) : addYears(end, -100);
  let b: string;
  if (/^\d{4}$/.test(range)) b = `${Number(range) - 1}-12-31`;
  else {
    switch (range) {
      case '1D':
        b = addDays(end, -1);
        break;
      case 'WTD': {
        const dow = (toDate(end).getUTCDay() + 6) % 7; // Monday = 0
        b = addDays(end, -dow - 1);
        break;
      }
      case 'MTD':
        b = addDays(end.slice(0, 8) + '01', -1);
        break;
      case 'YTD':
        b = `${Number(end.slice(0, 4)) - 1}-12-31`;
        break;
      case '1Y':
        b = addYears(end, -1);
        break;
      case '3Y':
        b = addYears(end, -3);
        break;
      case '5Y':
        b = addYears(end, -5);
        break;
      case '6M':
        b = addMonths(end, -6);
        break;
      default:
        b = dayBeforeFirst;
    }
  }
  return b < dayBeforeFirst ? dayBeforeFirst : b;
}

export function rangeEnd(range: RangeId, end: string): string {
  if (/^\d{4}$/.test(range)) {
    const ye = `${range}-12-31`;
    return ye < end ? ye : end;
  }
  return end;
}

export interface PeriodSummary {
  baseline: string;
  end: string;
  startValue: number;
  endValue: number;
  startNetWorth: number;
  endNetWorth: number;
  inflow: number;
  outflow: number;
  income: number;
  fees: number;
  realized: number;
  deposits: number;
  /** End value − start value − money added + money taken out + income. */
  netGain: number;
  /** Time-weighted return, total return (dividends counted). */
  twr: number;
  /** Time-weighted return of prices only. */
  twrPrice: number;
  /** TWR per year, for periods longer than a year. */
  twrAnnualized: number | null;
  /** Money-weighted return (XIRR), per year; null for periods shorter than a year. */
  mwrAnnualized: number | null;
  /** Money-weighted return over the period itself. */
  mwr: number | null;
  /** Modified Dietz: gain over time-weighted average capital. */
  simpleReturn: number | null;
  changeNetWorth: number;
}

/** Index of the last point on or before `date` (days are consecutive calendar days). */
function indexAt(days: DayPoint[], date: string): number {
  if (!days.length || date < days[0].date) return -1;
  const i = diffDays(days[0].date, date);
  return Math.min(i, days.length - 1);
}

export function summarize(days: DayPoint[], baseline: string, end: string): PeriodSummary {
  const bi = indexAt(days, baseline);
  const ei = indexAt(days, end);
  const b = bi >= 0 ? days[bi] : null;
  const e = ei >= 0 ? days[ei] : null;
  const startValue = b?.value ?? 0;
  const endValue = e?.value ?? 0;
  let inflow = 0,
    outflow = 0,
    income = 0,
    fees = 0,
    realized = 0,
    deposits = 0;
  const flows: Flow[] = [];
  const T = Math.max(1, diffDays(baseline, end));
  let weighted = 0;
  if (startValue > 0) flows.push({ date: baseline, amount: -startValue });
  for (let i = Math.max(0, bi + 1); i <= ei; i++) {
    const d = days[i];
    inflow += d.inflow;
    outflow += d.outflow;
    income += d.income;
    fees += d.fees;
    realized += d.realized;
    deposits += d.deposits;
    const net = -d.inflow + d.outflow + d.income;
    if (net !== 0) flows.push({ date: d.date, amount: net });
    // Buys count from the start of their day, sells and income from the end.
    const w = (T - diffDays(baseline, d.date) + 1) / T;
    weighted += d.inflow * Math.min(1, w) - (d.outflow + d.income) * Math.max(0, (T - diffDays(baseline, d.date)) / T);
  }
  if (endValue > 0) flows.push({ date: end, amount: endValue });
  const netGain = endValue - startValue - inflow + outflow + income;
  const twr = e ? e.twr / (b?.twr ?? 1) - 1 : 0;
  const twrPrice = e ? e.twrPrice / (b?.twrPrice ?? 1) - 1 : 0;
  const years = diffDays(baseline, end) / 365.25;
  const mwrAnnualized = xirr(flows);
  const mwr = mwrAnnualized === null ? null : Math.pow(1 + mwrAnnualized, diffDays(baseline, end) / 365) - 1;
  const avgCapital = startValue + weighted;
  return {
    baseline,
    end,
    startValue,
    endValue,
    startNetWorth: b?.netWorth ?? 0,
    endNetWorth: e?.netWorth ?? 0,
    inflow,
    outflow,
    income,
    fees,
    realized,
    deposits,
    netGain,
    twr,
    twrPrice,
    twrAnnualized: years >= 1 ? Math.pow(1 + twr, 1 / years) - 1 : null,
    // Annualizing a few days or months turns small moves into absurd yearly rates, so it is left out.
    mwrAnnualized: years >= 1 ? mwrAnnualized : null,
    mwr,
    simpleReturn: avgCapital > 1e-9 ? netGain / avgCapital : null,
    changeNetWorth: (e?.netWorth ?? 0) - (b?.netWorth ?? 0)
  };
}

/** Monthly time-weighted returns: { '2025': [jan..dec] } with null for months with no data. */
export function monthlyReturns(days: DayPoint[]): Record<string, (number | null)[]> {
  const out: Record<string, (number | null)[]> = {};
  if (!days.length) return out;
  const monthEnd = new Map<string, number>(); // 'YYYY-MM' -> twr factor at last day
  for (const d of days) monthEnd.set(d.date.slice(0, 7), d.twr);
  const months = [...monthEnd.keys()].sort();
  let prev = 1; // the growth factor before the first day
  for (const m of months) {
    const f = monthEnd.get(m)!;
    const [y, mm] = m.split('-');
    out[y] ??= Array(12).fill(null);
    out[y][Number(mm) - 1] = prev > 0 ? f / prev - 1 : null;
    prev = f;
  }
  return out;
}

export function yearlyReturns(days: DayPoint[]): { year: string; twr: number; netGain: number }[] {
  if (!days.length) return [];
  const first = days[0].date;
  const last = days[days.length - 1].date;
  const out: { year: string; twr: number; netGain: number }[] = [];
  for (let y = Number(first.slice(0, 4)); y <= Number(last.slice(0, 4)); y++) {
    const s = summarize(days, rangeBaseline(String(y), last, first), rangeEnd(String(y), last));
    out.push({ year: String(y), twr: s.twr, netGain: s.netGain });
  }
  return out;
}

/**
 * Benchmark growth aligned to the portfolio's days, rebased to 1 at the baseline.
 * Uses dividend-adjusted closes so the benchmark is a total return, like the portfolio TWR.
 */
export function benchmarkSeries(points: PricePoint[], dates: string[], baseline: string): (number | null)[] {
  const sorted = [...points].sort((a, b) => (a.date < b.date ? -1 : 1));
  const at = (date: string): number | null => {
    let lo = 0,
      hi = sorted.length - 1,
      f = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid].date <= date) {
        f = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return f < 0 ? null : sorted[f].close;
  };
  const b = at(baseline) ?? sorted[0]?.close ?? null;
  if (!b) return dates.map(() => null);
  return dates.map((d) => {
    const v = at(d);
    return v === null ? null : v / b;
  });
}

/** Largest peak-to-trough fall of the TWR index within the days given. */
export function maxDrawdown(days: DayPoint[]): { drawdown: number; peak: string | null; trough: string | null } {
  let peak = -Infinity;
  let peakDate: string | null = null;
  let worst = 0;
  let res = { drawdown: 0, peak: null as string | null, trough: null as string | null };
  for (const d of days) {
    if (d.twr > peak) {
      peak = d.twr;
      peakDate = d.date;
    }
    const dd = peak > 0 ? d.twr / peak - 1 : 0;
    if (dd < worst) {
      worst = dd;
      res = { drawdown: dd, peak: peakDate, trough: d.date };
    }
  }
  return res;
}

/** Annualized volatility of daily TWR returns (trading days only: days where the index moved). */
export function volatility(days: DayPoint[]): number | null {
  const r: number[] = [];
  for (let i = 1; i < days.length; i++) {
    const x = days[i].twr / days[i - 1].twr - 1;
    if (x !== 0 && Number.isFinite(x)) r.push(x);
  }
  if (r.length < 20) return null;
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  const v = r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v) * Math.sqrt(252);
}
