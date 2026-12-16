// Lot bookkeeping: which shares a sell closes under each cost-basis method.

import { isLongTerm } from './dates';
import type { CostBasisMethod, Lot, MatchedLot } from './types';

/** Quantities smaller than this are treated as zero (float dust from fractional shares). */
export const QTY_EPSILON = 1e-9;

export function isZero(q: number, scale = 1): boolean {
  return Math.abs(q) <= QTY_EPSILON * Math.max(1, Math.abs(scale));
}

export interface MatchResult {
  matched: MatchedLot[];
  matchedQuantity: number;
  unmatchedQuantity: number;
  costBase: number;
  costAsset: number;
  badSelection: string[];
}

function take(lot: Lot, quantity: number, saleDate: string, proceedsPerUnitBase: number): MatchedLot {
  const fraction = quantity / lot.quantity;
  const costBase = lot.costBase * fraction;
  const costAsset = lot.costAsset * fraction;
  lot.quantity -= quantity;
  lot.costBase -= costBase;
  lot.costAsset -= costAsset;
  if (isZero(lot.quantity, lot.originalQuantity)) {
    lot.quantity = 0;
    lot.costBase = 0;
    lot.costAsset = 0;
  }
  const proceedsBase = proceedsPerUnitBase * quantity;
  return {
    lotId: lot.id,
    lotDate: lot.date,
    quantity,
    costBase,
    costAsset,
    proceedsBase,
    gainBase: proceedsBase - costBase,
    term: isLongTerm(lot.date, saleDate) ? 'LONG' : 'SHORT'
  };
}

function orderLots(lots: Lot[], method: CostBasisMethod): Lot[] {
  const open = lots.filter((l) => l.quantity > 0);
  switch (method) {
    case 'LIFO':
      return open.reverse();
    case 'HIFO':
      return open.sort((a, b) => b.costBase / b.quantity - a.costBase / a.quantity);
    default:
      return open; // FIFO, SPECIFIC remainder. Lots are kept in buy order.
  }
}

/**
 * Closes `quantity` shares from `lots` (mutated in place) and reports the cost of what was sold.
 * `proceedsPerUnitBase` is the net sale price per share in the base currency, used to split gains per lot.
 */
export function matchSell(
  lots: Lot[],
  quantity: number,
  method: CostBasisMethod,
  saleDate: string,
  proceedsPerUnitBase: number,
  selection?: { lotId: string; quantity: number }[] | null
): MatchResult {
  const matched: MatchedLot[] = [];
  const badSelection: string[] = [];
  let remaining = quantity;

  if (method === 'AVERAGE') {
    const open = lots.filter((l) => l.quantity > 0);
    const total = open.reduce((s, l) => s + l.quantity, 0);
    const q = Math.min(remaining, total);
    if (q > 0 && total > 0) {
      const fraction = q / total;
      for (const lot of open) {
        matched.push(take(lot, lot.quantity * fraction, saleDate, proceedsPerUnitBase));
      }
      remaining -= q;
    }
  } else {
    if (method === 'SPECIFIC' && selection?.length) {
      for (const pick of selection) {
        if (remaining <= 0) break;
        const lot = lots.find((l) => l.id === pick.lotId);
        if (!lot || lot.quantity <= 0) {
          badSelection.push(pick.lotId);
          continue;
        }
        const q = Math.min(pick.quantity, lot.quantity, remaining);
        if (q > 0) {
          matched.push(take(lot, q, saleDate, proceedsPerUnitBase));
          remaining -= q;
        }
      }
    }
    for (const lot of orderLots(lots, method)) {
      if (isZero(remaining, quantity)) break;
      const q = Math.min(lot.quantity, remaining);
      matched.push(take(lot, q, saleDate, proceedsPerUnitBase));
      remaining -= q;
    }
  }

  if (isZero(remaining, quantity)) remaining = 0;
  const costBase = matched.reduce((s, m) => s + m.costBase, 0);
  const costAsset = matched.reduce((s, m) => s + m.costAsset, 0);
  return {
    matched,
    matchedQuantity: quantity - remaining,
    unmatchedQuantity: remaining,
    costBase,
    costAsset,
    badSelection
  };
}

export function applySplit(lots: Lot[], ratio: number): void {
  for (const lot of lots) {
    if (lot.quantity > 0) lot.quantity *= ratio;
  }
}

export function openQuantity(lots: Lot[]): number {
  let q = 0;
  for (const l of lots) q += l.quantity;
  return q;
}
