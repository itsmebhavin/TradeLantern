// Reads Robinhood's account activity report (Account → Reports and statements → Reports).
// Parsing is pure (see tests/robinhood.test.ts).

import type { ActivityType } from '../shared/engine/types';
import { diffDays } from '../shared/engine/dates';
import { dupKey, parseCsv, parseDate, parseNumber, type ImportPlan, type ImportRow } from './importer';

const COLUMNS = ['Activity Date', 'Instrument', 'Description', 'Trans Code', 'Quantity', 'Price', 'Amount'] as const;
type Column = (typeof COLUMNS)[number];

/** How far apart a dividend and its reinvestment, or two records of one trade, can be. */
const NEARBY_DAYS = 6;
const TRANSFERS = new Set(['ACH', 'RTP', 'WIRE']);
const SPLITS = new Set(['SPL', 'SPR']);

interface Entry {
  line: number;
  code: string;
  symbol: string | null;
  date: string;
  quantity: number;
  price: number;
  /** Money in (positive) or out (negative). */
  amount: number;
  description: string;
}

type Saved = Pick<ImportRow, 'type' | 'date' | 'dataSource' | 'symbol' | 'quantity' | 'unitPrice' | 'fee'>;

export function isRobinhoodCsv(content: string): boolean {
  const header = content.replace(/^﻿/, '').trimStart().split(/\r?\n/, 1)[0];
  return COLUMNS.every((c) => header.includes(c));
}

function readEntries(content: string): Entry[] {
  const [header, ...body] = parseCsv(content, ',');
  const at = Object.fromEntries(COLUMNS.map((c) => [c, header.findIndex((h) => h.trim() === c)])) as Record<Column, number>;
  return body
    .map((r, i) => {
      const get = (c: Column) => (r[at[c]] ?? '').trim();
      return {
        line: i + 2,
        code: get('Trans Code').toUpperCase(),
        symbol: get('Instrument').replace('.', '-') || null, // BRK.B is BRK-B on Yahoo
        date: parseDate(get('Activity Date'), 'MDY', 'UTC')?.date ?? '',
        quantity: Math.abs(parseNumber(get('Quantity')) ?? 0),
        price: parseNumber(get('Price')) ?? 0,
        amount: parseNumber(get('Amount')) ?? 0,
        description: get('Description').split('\n')[0]
      };
    })
    .filter((e) => e.code && e.date) // the last line is a disclaimer
    .reverse(); // the report is newest first
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Finds the buy each dividend paid for: same stock and amount, at most a few days later. */
function pairReinvestments(entries: Entry[]): Map<Entry, Entry> {
  const buys = new Set(entries.filter((e) => e.code === 'BUY'));
  const pairs = new Map<Entry, Entry>();
  for (const d of entries) {
    if (d.code !== 'CDIV') continue;
    for (const b of buys) {
      const days = diffDays(d.date, b.date);
      if (b.symbol !== d.symbol || days < 0 || days > NEARBY_DAYS || Math.abs(b.amount + d.amount) > 0.011) continue;
      pairs.set(d, b);
      buys.delete(b);
      break;
    }
  }
  return pairs;
}

/** Turns a report line into an activity, or null when it needs a person to decide. */
function toActivity(e: Entry, reinvestedBy: Entry | undefined, isReinvestment: boolean): (Pick<ImportRow, 'type' | 'quantity' | 'unitPrice' | 'fee'> & { comment?: string }) | null {
  const paid = Math.abs(e.amount);
  const fee = (comment: string) => ({ type: 'FEE' as ActivityType, quantity: 0, unitPrice: 0, fee: paid, comment });
  switch (e.code) {
    case 'BUY':
      // The exact amount paid; the report rounds the price to cents.
      return e.quantity > 0 ? { type: 'BUY', quantity: e.quantity, unitPrice: paid / e.quantity, fee: 0, comment: isReinvestment ? 'Reinvested dividend' : undefined } : null;
    case 'SELL': {
      if (!(e.quantity > 0)) return null;
      const charged = Math.max(0, round2(round2(e.quantity * e.price) - paid));
      return { type: 'SELL', quantity: e.quantity, unitPrice: (paid + charged) / e.quantity, fee: charged };
    }
    case 'CDIV': {
      if (!(e.amount > 0)) return null;
      const shares = reinvestedBy?.quantity ?? 1;
      return { type: 'DIVIDEND', quantity: shares, unitPrice: paid / shares, fee: 0 };
    }
    case 'SDIV':
      return e.quantity > 0 ? { type: 'BUY', quantity: e.quantity, unitPrice: 0, fee: 0, comment: 'Stock dividend, no cost' } : null;
    case 'INT':
      return e.amount > 0 ? { type: 'INTEREST', quantity: 1, unitPrice: paid, fee: 0, comment: e.description } : fee(e.description);
    case 'AFEE':
      return fee('ADR fee');
    case 'GOLD':
      return fee(e.description);
    default:
      return null;
  }
}

export function parseRobinhoodCsv(content: string): ImportPlan {
  const entries = readEntries(content);
  const pairs = pairReinvestments(entries);
  const reinvestments = new Set(pairs.values());
  const plan: ImportPlan = {
    format: 'robinhood-csv',
    baseCurrency: null,
    accounts: [{ ref: 'robinhood', name: 'Robinhood', currency: 'USD', comment: null, platform: 'Robinhood', isExcluded: false, balances: [], existingId: null }],
    tags: [],
    manualAssets: [],
    rows: [],
    warnings: []
  };
  const byHand: string[] = [];
  let transfers = 0;
  let splits = 0;
  for (const e of entries) {
    if (TRANSFERS.has(e.code)) transfers++;
    else if (SPLITS.has(e.code)) splits++;
    else {
      const a = toActivity(e, pairs.get(e), reinvestments.has(e));
      if (!a) byHand.push(`${e.date} ${[e.symbol, e.description].filter(Boolean).join(' ')} (${e.code})`);
      else
        plan.rows.push({
          ...a,
          line: e.line,
          accountRef: 'robinhood',
          dataSource: e.symbol ? 'YAHOO' : null,
          symbol: e.symbol,
          date: e.date,
          time: null,
          currency: 'USD',
          fxRate: null,
          comment: a.comment ?? null,
          tagRefs: [],
          status: 'new',
          include: true
        });
    }
  }
  if (!plan.rows.length) plan.warnings.push('No activities found in this report.');
  if (byHand.length) plan.warnings.push(`Not imported. Add these by hand if you have not already: ${byHand.join('; ')}.`);
  if (splits) plan.warnings.push(`${splits} split ${splits === 1 ? 'line' : 'lines'} left out: splits are applied automatically.`);
  if (transfers) plan.warnings.push(`${transfers} bank ${transfers === 1 ? 'transfer' : 'transfers'} left out.`);
  return plan;
}

/** Whether two entries could be the same one, allowing for rounded shares or a rounded amount. */
function similarSize(a: Saved, b: Saved): boolean {
  const total = (x: Saved) => x.quantity * x.unitPrice + x.fee;
  if (Math.abs(total(a) - total(b)) <= 0.02) return true;
  const isTrade = a.type === 'BUY' || a.type === 'SELL';
  return isTrade && Math.abs(a.quantity - b.quantity) <= a.quantity * 0.01;
}

/**
 * Unticks rows that look like something saved a little differently: typed by hand with rounded numbers
 * or another date, or a dividend imported before its reinvestment was in the report. Runs after
 * markDuplicates, on one account's activities. Each saved entry can explain only one row.
 */
export function markPossibleDuplicates(plan: ImportPlan, saved: Saved[]) {
  const left = new Set(saved);
  const take = (r: ImportRow, matches: (s: Saved) => boolean) => {
    const distance = (s: Saved) => Math.abs(diffDays(s.date, r.date));
    const [best] = [...left].filter(matches).sort((a, b) => distance(a) - distance(b) || Math.abs(a.quantity - r.quantity) - Math.abs(b.quantity - r.quantity));
    if (best) left.delete(best);
    return best;
  };
  for (const r of plan.rows) if (r.status === 'duplicate') take(r, (s) => dupKey('', s) === dupKey('', r));
  // Same-day matches first, so a nearby row cannot claim them.
  for (const days of [0, NEARBY_DAYS]) {
    for (const r of plan.rows) {
      if (r.status !== 'new') continue;
      const match = take(r, (s) => s.type === r.type && s.symbol === r.symbol && Math.abs(diffDays(s.date, r.date)) <= days && similarSize(r, s));
      if (!match) continue;
      r.status = 'possible';
      r.reason = `Looks like the one saved on ${match.date}`;
      r.include = false;
    }
  }
}
