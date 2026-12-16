// CNBC's website quotes (no key, unofficial). Used for US prices that include pre-market and
// after-hours trades, and for the next earnings and ex-dividend dates. One request covers many tickers.

import { env } from '../env';
import { fetchJson } from './http';
import { toTimestamp } from '../../shared/engine/dates';
import type { AssetEvent, Quote } from '../../shared/market';

const BATCH = 50;
const NEW_YORK = 'America/New_York';

export interface CnbcQuote {
  /** The latest price from regular trading hours. */
  regular: Quote;
  /** The latest pre-market or after-hours trade. */
  extended: { price: number; time: number } | null;
}

const num = (s: unknown) => Number(String(s ?? '').replace(/[,+%$]/g, '')) || 0;

/** CNBC gives only a date once trading has closed; that stands for the 4 pm close. */
const timeOf = (s: unknown) => (typeof s !== 'string' || !s ? NaN : Date.parse(s.includes('T') ? s : toTimestamp(s, '16:00', NEW_YORK)));

export function parseQuotes(body: any): Map<string, CnbcQuote> {
  const out = new Map<string, CnbcQuote>();
  for (const q of [body?.FormattedQuoteResult?.FormattedQuote ?? []].flat()) {
    const price = num(q.last);
    const time = timeOf(q.last_time);
    if (!(price > 0) || !Number.isFinite(time) || q.currencyCode !== 'USD') continue;
    const change = num(q.change);
    const previousClose = price - change;
    const ext = q.ExtendedMktQuote;
    const extended = ext ? { price: num(ext.last), time: timeOf(ext.last_time) } : null;
    out.set(q.symbol, {
      regular: {
        dataSource: 'YAHOO',
        symbol: q.symbol,
        name: q.name,
        price,
        previousClose,
        change,
        changePct: previousClose > 0 ? change / previousClose : null,
        currency: 'USD',
        time,
        high52: num(q.yrhiprice) || null,
        low52: num(q.yrloprice) || null,
        source: 'CNBC'
      },
      extended: extended && extended.price > 0 && Number.isFinite(extended.time) ? extended : null
    });
  }
  return out;
}

/** Plain US tickers, mutual funds included. */
export const cnbcCovers = (dataSource: string, symbol: string) => dataSource === 'YAHOO' && /^[A-Z]{1,5}$/.test(symbol);

let lastError: string | null = null;
/** Why the latest request failed, or null if it worked. */
export const cnbcError = () => lastError;

async function request(symbols: string[], more: Record<string, string> = {}): Promise<any> {
  const params = new URLSearchParams({ symbols: symbols.join('|'), requestMethod: 'itv', noform: '1', partnerId: '2', fund: '1', exthrs: '1', output: 'json', ...more });
  return fetchJson(`${env.urls.cnbc}/quote-html-webservice/restQuote/symbolType/symbol?${params}`, { timeoutMs: 6000 });
}

/** Quotes by ticker. Tickers CNBC does not know, or all of them when it fails, are left out. */
export async function quotes(symbols: string[]): Promise<Map<string, CnbcQuote>> {
  const out = new Map<string, CnbcQuote>();
  try {
    for (let i = 0; i < symbols.length; i += BATCH) {
      const found = parseQuotes(await request(symbols.slice(i, i + BATCH)));
      if (!found.size && symbols.length > 1) throw new Error('CNBC sent no prices');
      for (const [k, q] of found) out.set(k, q);
    }
    lastError = null;
  } catch (e: any) {
    lastError = String(e?.message ?? e);
  }
  return out;
}

/** The next earnings date and the latest ex-dividend date by ticker, such as "01/27/2027(est)" in CNBC's words. */
export function parseEvents(body: any): Map<string, AssetEvent[]> {
  const out = new Map<string, AssetEvent[]>();
  for (const q of [body?.FormattedQuoteResult?.FormattedQuote ?? []].flat()) {
    if (!q.EventData) continue;
    const events: AssetEvent[] = [];
    const add = (kind: AssetEvent['kind'], text: unknown) => {
      const m = /^(\d\d)\/(\d\d)\/(\d{4})(.*)$/.exec(String(text ?? ''));
      if (m) events.push({ symbol: q.symbol, dataSource: 'YAHOO', kind, date: `${m[3]}-${m[1]}-${m[2]}`, detail: null, estimated: m[4].includes('est') });
    };
    add('EARNINGS', q.EventData.next_earnings_date);
    add('EX_DIVIDEND', q.EventData.div_ex_date);
    out.set(q.symbol, events);
  }
  return out;
}

export async function events(symbols: string[]): Promise<Map<string, AssetEvent[]>> {
  const out = new Map<string, AssetEvent[]>();
  for (let i = 0; i < symbols.length; i += BATCH) {
    for (const [k, e] of parseEvents(await request(symbols.slice(i, i + BATCH), { events: '1' }))) out.set(k, e);
  }
  return out;
}
