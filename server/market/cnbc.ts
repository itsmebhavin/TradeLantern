// CNBC's website quotes (no key, unofficial). Used for US prices that include pre-market and
// after-hours trades. One request covers many tickers.

import { env } from '../env';
import { fetchJson } from './http';
import { toTimestamp } from '../../shared/engine/dates';
import type { Quote } from '../../shared/market';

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

/** Quotes by ticker. Tickers CNBC does not know, or all of them when it fails, are left out. */
export async function quotes(symbols: string[]): Promise<Map<string, CnbcQuote>> {
  const out = new Map<string, CnbcQuote>();
  try {
    for (let i = 0; i < symbols.length; i += BATCH) {
      const params = new URLSearchParams({
        symbols: symbols.slice(i, i + BATCH).join('|'),
        requestMethod: 'itv',
        noform: '1',
        partnerId: '2',
        fund: '1',
        exthrs: '1',
        output: 'json'
      });
      const found = parseQuotes(await fetchJson(`${env.urls.cnbc}/quote-html-webservice/restQuote/symbolType/symbol?${params}`, { timeoutMs: 6000 }));
      if (!found.size && symbols.length > 1) throw new Error('CNBC sent no prices');
      for (const [k, q] of found) out.set(k, q);
    }
    lastError = null;
  } catch (e: any) {
    lastError = String(e?.message ?? e);
  }
  return out;
}
