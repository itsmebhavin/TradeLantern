// Works out the dividends a company will probably pay next, from what it paid over the past year.

import { addDays, diffDays } from './engine/dates';
import type { AssetEvent } from './market';

export interface CalendarData {
  events: CalendarEvent[];
  /** Symbols whose company lookup failed, so their announced dates are missing. */
  missing: string[];
}

export interface CalendarEvent extends AssetEvent {
  name: string;
  /** False when the symbol is only on the watchlist. */
  held: boolean;
  /** Dividend per share in `currency`. For a coming date, the last comparable payout. */
  perShare: number | null;
  currency: string | null;
  /** What a coming dividend should pay on the shares held now, in the base currency, before tax. */
  expectedBase: number | null;
}

interface Payout {
  date: string;
  amount: number;
}

/** Usual days between payouts, from the latest few. One payout alone is taken as yearly. `paid` is oldest first. */
function usualGap(paid: Payout[]): number {
  const recent = paid.slice(-5);
  const gaps = recent.slice(1).map((p, i) => diffDays(recent[i].date, p.date)).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : 365;
}

/** How far a payout can move from one year to the next and still be the same one. */
const toleranceDays = (paid: Payout[]) => Math.min(45, usualGap(paid) / 2);

/**
 * Last year's payouts moved on 52 weeks, which keeps the weekday. `known` ex-dividend dates, paid or announced,
 * replace the estimate they match. Nothing is expected from a company that has already skipped a payout.
 * `paid` is oldest first, here and below.
 */
export function expectedDividends(paid: Payout[], known: string[], today: string): Payout[] {
  if (!paid.length || diffDays(paid[paid.length - 1].date, today) > 2 * usualGap(paid)) return [];
  const tolerance = toleranceDays(paid);
  return paid
    .map((p) => ({ date: addDays(p.date, 364), amount: p.amount }))
    .filter((e) => e.date >= today && !known.some((k) => Math.abs(diffDays(k, e.date)) < tolerance));
}

/** Per-share amount to expect on an ex-dividend date: what was paid then, or on the nearest date a year earlier, or last. */
export function comparablePayout(paid: Payout[], exDate: string): number | null {
  const exact = paid.find((p) => p.date === exDate);
  if (exact) return exact.amount;
  const distance = (p: Payout) => Math.abs(diffDays(p.date, addDays(exDate, -364)));
  const [nearest] = [...paid].sort((a, b) => distance(a) - distance(b));
  if (!nearest) return null;
  return distance(nearest) < toleranceDays(paid) ? nearest.amount : paid[paid.length - 1].amount;
}

/** Weeks of a month ('YYYY-MM') as rows of seven dates, filled out with the days around it. `firstDay` is 1 for Monday to 7 for Sunday. */
export function monthWeeks(month: string, firstDay: number): string[][] {
  const first = `${month}-01`;
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay() || 7;
  const weeks: string[][] = [];
  let day = addDays(first, -((weekday - firstDay + 7) % 7));
  do {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)));
    day = addDays(day, 7);
  } while (day.startsWith(month));
  return weeks;
}
