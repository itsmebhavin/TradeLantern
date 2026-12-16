// Market data shapes shared by the server and the UI.

export interface Quote {
  dataSource: string;
  symbol: string;
  name?: string | null;
  price: number;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  currency: string;
  time: number;
  marketState?: string | null;
  dayHigh?: number | null;
  dayLow?: number | null;
  volume?: number | null;
  high52?: number | null;
  low52?: number | null;
  exchange?: string | null;
  source: 'YAHOO' | 'FINNHUB' | 'CNBC' | 'MANUAL' | 'STREAM';
}

export interface SearchResult {
  dataSource: string;
  symbol: string;
  name: string;
  exchange: string | null;
  type: string | null;
  currency?: string | null;
}

export interface NewsItem {
  id: string;
  title: string;
  publisher: string | null;
  url: string;
  time: number;
  symbols: string[];
  summary?: string | null;
  image?: string | null;
}

export interface InsiderTransaction {
  symbol: string;
  name: string;
  relation: string | null;
  date: string;
  filingDate: string | null;
  shares: number;
  price: number | null;
  value: number | null;
  /** BUY = open-market purchase, SELL = sale, OTHER = grants, option exercises, gifts. */
  kind: 'BUY' | 'SELL' | 'OTHER';
  description: string | null;
  source: 'FINNHUB' | 'YAHOO';
}

export interface AssetEvent {
  symbol: string;
  dataSource: string;
  kind: 'EARNINGS' | 'EX_DIVIDEND' | 'DIVIDEND_PAY' | 'SPLIT';
  date: string;
  /** Last possible day, when only a range is known. */
  endDate?: string | null;
  /** Not confirmed by the company. */
  estimated?: boolean;
  detail: string | null;
}

export interface AssetProfileData {
  name: string | null;
  currency: string | null;
  assetClass: string | null;
  assetSubClass: string | null;
  sector: string | null;
  industry: string | null;
  country: string | null;
  sectors: { name: string; weight: number }[];
  countries: { name: string; weight: number }[];
  topHoldings: { symbol: string | null; name: string; weight: number }[];
  url: string | null;
  description: string | null;
  exchange: string | null;
  dividendYield: number | null;
  dividendRate: number | null;
  marketCap: number | null;
  pe: number | null;
  beta: number | null;
  expenseRatio: number | null;
  events: AssetEvent[];
  /** Only the basics, because Yahoo refused the full lookup. */
  limited?: boolean;
}

export interface HistoryData {
  currency: string;
  /** Daily closes as traded (not split-adjusted), in major currency units. */
  points: { date: string; close: number }[];
  splits: { date: string; ratio: number }[];
  /** Dividends per share as paid (not split-adjusted). */
  dividends: { date: string; amount: number }[];
}

/** Tickers someone still holds, counting splits. Leftovers under 0.001 shares count as sold. */
export function heldKeys(
  trades: { user_id: string; key: string; type: string; date: string; quantity: number }[],
  splits: { key: string; date: string; ratio: number }[]
): Set<string> {
  const qty = new Map<string, number>();
  for (const t of trades) {
    const ratio = splits.reduce((f, s) => (s.key === t.key && s.date > t.date ? f * s.ratio : f), 1);
    const k = `${t.user_id}|${t.key}`;
    qty.set(k, (qty.get(k) ?? 0) + (t.type === 'BUY' ? 1 : -1) * t.quantity * ratio);
  }
  return new Set([...qty].filter(([, q]) => q > 0.001).map(([k]) => k.slice(k.indexOf('|') + 1)));
}

const easternTime = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric' });

/** The US trading day a moment belongs to, as a day number. A day starts with pre-market at 4 am Eastern; weekends belong to Friday. */
export function tradingDay(time: number): number {
  const p = Object.fromEntries(easternTime.formatToParts(time).map((x) => [x.type, Number(x.value)]));
  const day = Math.floor((Date.UTC(p.year, p.month - 1, p.day, p.hour) - 4 * 3_600_000) / 86_400_000);
  const weekday = (day + 4) % 7; // day 0 was a Thursday
  return weekday === 6 ? day - 1 : weekday === 0 ? day - 2 : day;
}

function priced(q: Quote, price: number, previousClose: number | null): Quote {
  return {
    ...q,
    price,
    previousClose,
    change: previousClose ? price - previousClose : null,
    changePct: previousClose ? price / previousClose - 1 : null
  };
}

/**
 * A US quote from a price check, combined with what we had. The check only knows regular hours, so a
 * later pre-market or after-hours trade keeps its price. Once a new trading day starts, the last close
 * becomes the previous close.
 */
export function mergeQuote(prev: Quote | null, checked: Quote, now: number): Quote {
  const latest = prev && prev.time > checked.time ? prev : checked;
  const previousClose = tradingDay(now) > tradingDay(checked.time) ? checked.price : checked.previousClose;
  return { ...priced(checked, latest.price, previousClose), time: latest.time, source: latest.source };
}

/** A quote moved on by one live, pre-market or after-hours trade. */
export function applyTrade(prev: Quote | null, symbol: string, trade: { price: number; time: number }, source: Quote['source'] = 'STREAM'): Quote {
  const base: Quote = prev ?? { dataSource: 'YAHOO', symbol, currency: 'USD', price: trade.price, previousClose: null, change: null, changePct: null, time: trade.time, source };
  if (trade.time < base.time) return base;
  const previousClose = tradingDay(trade.time) > tradingDay(base.time) ? base.price : base.previousClose;
  return { ...priced(base, trade.price, previousClose), time: trade.time, source };
}
