// Money-weighted return (XIRR) for dated cash flows.
// Sign convention: money you put in is negative, money you get back (and the ending value) is positive.

import { diffDays } from './dates';

export interface Flow {
  date: string;
  amount: number;
}

function npv(rate: number, flows: Flow[], t0: string): number {
  let s = 0;
  for (const f of flows) s += f.amount / Math.pow(1 + rate, diffDays(t0, f.date) / 365);
  return s;
}

function dnpv(rate: number, flows: Flow[], t0: string): number {
  let s = 0;
  for (const f of flows) {
    const t = diffDays(t0, f.date) / 365;
    s -= (t * f.amount) / Math.pow(1 + rate, t + 1);
  }
  return s;
}

/** Annualized internal rate of return, or null when it is undefined (no sign change, no flows). */
export function xirr(input: Flow[]): number | null {
  const flows = input.filter((f) => Math.abs(f.amount) > 1e-9).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (flows.length < 2) return null;
  if (!flows.some((f) => f.amount > 0) || !flows.some((f) => f.amount < 0)) return null;
  const t0 = flows[0].date;
  if (diffDays(t0, flows[flows.length - 1].date) === 0) return null;

  // Newton first, from a few starting points.
  for (const guess of [0.1, 0, -0.5, 1]) {
    let r = guess;
    for (let i = 0; i < 100; i++) {
      const f = npv(r, flows, t0);
      const d = dnpv(r, flows, t0);
      if (!Number.isFinite(f) || !Number.isFinite(d) || d === 0) break;
      const next = r - f / d;
      if (next <= -0.999999) break;
      if (Math.abs(next - r) < 1e-10) return next;
      r = next;
    }
  }

  // Bisection fallback over a wide bracket.
  let lo = -0.9999;
  let hi = 100;
  let flo = npv(lo, flows, t0);
  const fhi = npv(hi, flows, t0);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid, flows, t0);
    if (Math.abs(fm) < 1e-9 || hi - lo < 1e-12) return mid;
    if (fm * flo < 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}
