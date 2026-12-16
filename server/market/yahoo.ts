// Yahoo Finance (no key). Endpoints are unofficial and can change; every call here fails soft.

import { env } from '../env';
import { fetchJson, fetchText, UpstreamError } from './http';
import { normalizeCurrency } from '../../shared/settings';
import type { AssetEvent, AssetProfileData, HistoryData, InsiderTransaction, NewsItem, Quote, SearchResult } from '../../shared/market';

const enc = encodeURIComponent;

function tsToDate(ts: number, gmtoffset = 0): string {
  return new Date((ts + gmtoffset) * 1000).toISOString().slice(0, 10);
}

function num(v: any): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && 'raw' in v) return num(v.raw);
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ---- chart: history, splits, dividends, and quotes ----------------------------------

interface ChartResult {
  meta: any;
  timestamp?: number[];
  indicators: { quote: { close: (number | null)[] }[] };
  events?: { splits?: Record<string, any>; dividends?: Record<string, any> };
}

async function chart(symbol: string, params: Record<string, string>): Promise<ChartResult> {
  const qs = new URLSearchParams({ interval: '1d', includePrePost: 'false', ...params }).toString();
  const data = await fetchJson<any>(`${env.urls.yahoo1}/v8/finance/chart/${enc(symbol)}?${qs}`);
  const r = data?.chart?.result?.[0];
  if (!r) {
    const msg = data?.chart?.error?.description || 'No data';
    throw new UpstreamError(`Yahoo: ${symbol}: ${msg}`, 404, 'query1.finance.yahoo.com');
  }
  return r;
}

/**
 * Daily history from `from` (YYYY-MM-DD) to now. Yahoo's closes are split-adjusted; we undo that so
 * stored prices are what the stock actually traded at on each day (see shared/engine/calculate.ts).
 */
export async function history(symbol: string, from: string): Promise<HistoryData> {
  const period1 = Math.floor(new Date(from + 'T00:00:00Z').getTime() / 1000);
  const period2 = Math.floor(Date.now() / 1000) + 86_400;
  const r = await chart(symbol, { period1: String(period1), period2: String(period2), events: 'div,split' });
  const gmt = Number(r.meta?.gmtoffset ?? 0);
  const { currency, divisor } = normalizeCurrency(r.meta?.currency);
  const splits = Object.values(r.events?.splits ?? {})
    .map((s: any) => ({ date: tsToDate(Number(s.date), gmt), ratio: Number(s.numerator) / Number(s.denominator) }))
    .filter((s) => Number.isFinite(s.ratio) && s.ratio > 0 && s.ratio !== 1)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const factorAfter = (date: string) => splits.reduce((f, s) => (s.date > date ? f * s.ratio : f), 1);

  const ts = r.timestamp ?? [];
  const closes = r.indicators?.quote?.[0]?.close ?? [];
  const byDate = new Map<string, number>();
  for (let i = 0; i < ts.length; i++) {
    const c = closes[i];
    if (c === null || c === undefined || !Number.isFinite(c) || c <= 0) continue;
    const d = tsToDate(ts[i], gmt);
    byDate.set(d, (c * factorAfter(d)) / divisor);
  }
  const dividends = Object.values(r.events?.dividends ?? {})
    .map((d: any) => {
      const date = tsToDate(Number(d.date), gmt);
      return { date, amount: (Number(d.amount) * factorAfter(date)) / divisor };
    })
    .filter((d) => Number.isFinite(d.amount) && d.amount > 0);
  return {
    currency,
    points: [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => (a.date < b.date ? -1 : 1)),
    splits,
    dividends
  };
}

export async function quote(symbol: string): Promise<Quote> {
  const r = await chart(symbol, { range: '1d' });
  const m = r.meta ?? {};
  const { currency, divisor } = normalizeCurrency(m.currency);
  const price = num(m.regularMarketPrice);
  if (price === null) throw new UpstreamError(`Yahoo: no price for ${symbol}`, 404, 'query1.finance.yahoo.com');
  const prev = num(m.previousClose) ?? num(m.chartPreviousClose);
  const p = price / divisor;
  const pc = prev !== null ? prev / divisor : null;
  return {
    dataSource: 'YAHOO',
    symbol,
    name: m.longName || m.shortName || null,
    price: p,
    previousClose: pc,
    change: pc !== null ? p - pc : null,
    changePct: pc ? p / pc - 1 : null,
    currency,
    time: (num(m.regularMarketTime) ?? Date.now() / 1000) * 1000,
    marketState: m.marketState ?? null,
    dayHigh: num(m.regularMarketDayHigh) !== null ? num(m.regularMarketDayHigh)! / divisor : null,
    dayLow: num(m.regularMarketDayLow) !== null ? num(m.regularMarketDayLow)! / divisor : null,
    volume: num(m.regularMarketVolume),
    high52: num(m.fiftyTwoWeekHigh) !== null ? num(m.fiftyTwoWeekHigh)! / divisor : null,
    low52: num(m.fiftyTwoWeekLow) !== null ? num(m.fiftyTwoWeekLow)! / divisor : null,
    exchange: m.fullExchangeName || m.exchangeName || null,
    source: 'YAHOO'
  };
}

/** Intraday or short-range chart for the UI (not stored). */
export async function intraday(symbol: string, range: '1d' | '5d'): Promise<{ t: number; c: number }[]> {
  const r = await chart(symbol, { range, interval: range === '1d' ? '5m' : '30m' });
  const { divisor } = normalizeCurrency(r.meta?.currency);
  const ts = r.timestamp ?? [];
  const closes = r.indicators?.quote?.[0]?.close ?? [];
  const out: { t: number; c: number }[] = [];
  for (let i = 0; i < ts.length; i++) {
    const c = closes[i];
    if (c !== null && c !== undefined && Number.isFinite(c)) out.push({ t: ts[i] * 1000, c: c / divisor });
  }
  return out;
}

// ---- search and news --------------------------------------------------------------------

const TYPE_MAP: Record<string, string> = {
  EQUITY: 'Stock',
  ETF: 'ETF',
  MUTUALFUND: 'Fund',
  CRYPTOCURRENCY: 'Crypto',
  INDEX: 'Index',
  CURRENCY: 'Currency',
  FUTURE: 'Future'
};

export async function search(q: string): Promise<SearchResult[]> {
  const data = await fetchJson<any>(
    `${env.urls.yahoo2}/v1/finance/search?q=${enc(q)}&quotesCount=10&newsCount=0&listsCount=0&enableFuzzyQuery=false`
  );
  return (data?.quotes ?? [])
    .filter((x: any) => x.symbol && x.quoteType && x.quoteType !== 'OPTION')
    .map((x: any) => ({
      dataSource: 'YAHOO',
      symbol: x.symbol,
      name: x.longname || x.shortname || x.symbol,
      exchange: x.exchDisp || x.exchange || null,
      type: TYPE_MAP[x.quoteType] ?? x.typeDisp ?? x.quoteType
    }));
}

export async function news(query: string, count = 12): Promise<NewsItem[]> {
  const data = await fetchJson<any>(
    `${env.urls.yahoo2}/v1/finance/search?q=${enc(query)}&quotesCount=0&newsCount=${count}&listsCount=0`
  );
  return (data?.news ?? [])
    .filter((n: any) => n.link && n.title)
    .map((n: any) => ({
      id: n.uuid || n.link,
      title: n.title,
      publisher: n.publisher ?? null,
      url: n.link,
      time: Number(n.providerPublishTime) * 1000,
      symbols: n.relatedTickers ?? [],
      image: n.thumbnail?.resolutions?.find((r: any) => r.width >= 140)?.url ?? n.thumbnail?.resolutions?.[0]?.url ?? null
    }));
}

// ---- quoteSummary (needs a cookie + crumb) --------------------------------------------------

let session: { cookie: string; crumb: string; at: number } | null = null;
let refusedAt = 0;

async function getSession(force = false) {
  if (session && !force && Date.now() - session.at < 3_600_000) return session;
  // Once refused, leave Yahoo alone for a while instead of asking again for every ticker.
  if (Date.now() - refusedAt < 15 * 60_000) throw new UpstreamError('Yahoo: could not get a session crumb', 429, 'query2.finance.yahoo.com');
  const fc = await fetchText(env.urls.yahooCookie, { redirect: 'manual' });
  const cookies = (fc.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).filter(Boolean);
  const cookie = cookies.join('; ');
  const cr = await fetchText(`${env.urls.yahoo2}/v1/test/getcrumb`, { headers: { Cookie: cookie } });
  const crumb = cr.text.trim();
  if (cr.status >= 400 || !crumb || crumb.includes('<') || crumb.length > 50) {
    refusedAt = Date.now();
    throw new UpstreamError('Yahoo: could not get a session crumb', cr.status, 'query2.finance.yahoo.com');
  }
  session = { cookie, crumb, at: Date.now() };
  return session;
}

async function quoteSummary(symbol: string, modules: string[]): Promise<any> {
  for (const force of [false, true]) {
    const s = await getSession(force);
    const url = `${env.urls.yahoo2}/v10/finance/quoteSummary/${enc(symbol)}?modules=${modules.join(',')}&crumb=${enc(s.crumb)}`;
    const { text, status } = await fetchText(url, { headers: { Cookie: s.cookie } });
    if (status === 401 || status === 403) continue;
    if (status >= 400) throw new UpstreamError(`Yahoo quoteSummary answered ${status}`, status, 'query2.finance.yahoo.com');
    const data = JSON.parse(text);
    const r = data?.quoteSummary?.result?.[0];
    if (!r) throw new UpstreamError(`Yahoo: no profile for ${symbol}`, 404, 'query2.finance.yahoo.com');
    return r;
  }
  throw new UpstreamError('Yahoo refused the session', 401, 'query2.finance.yahoo.com');
}

const SECTOR_NAMES: Record<string, string> = {
  realestate: 'Real Estate',
  consumer_cyclical: 'Consumer Cyclical',
  basic_materials: 'Basic Materials',
  consumer_defensive: 'Consumer Defensive',
  technology: 'Technology',
  communication_services: 'Communication Services',
  financial_services: 'Financial Services',
  utilities: 'Utilities',
  industrials: 'Industrials',
  energy: 'Energy',
  healthcare: 'Healthcare'
};

export function classify(quoteType: string | null, opts: { bondPosition?: number | null; category?: string | null; name?: string | null } = {}) {
  const bondish =
    (opts.bondPosition ?? 0) > 0.5 || /bond|treasury|fixed income|aggregate|municipal|t-bill/i.test(`${opts.category ?? ''} ${opts.name ?? ''}`);
  const reit = /reit|real estate/i.test(`${opts.category ?? ''} ${opts.name ?? ''}`);
  const gold = /gold|silver|precious|commodit/i.test(`${opts.category ?? ''} ${opts.name ?? ''}`);
  switch (quoteType) {
    case 'EQUITY':
      return { assetClass: 'EQUITY', assetSubClass: 'STOCK' };
    case 'ETF':
    case 'MUTUALFUND': {
      const sub = quoteType === 'ETF' ? 'ETF' : 'MUTUALFUND';
      if (bondish) return { assetClass: 'FIXED_INCOME', assetSubClass: sub };
      if (reit) return { assetClass: 'REAL_ESTATE', assetSubClass: sub };
      if (gold) return { assetClass: 'COMMODITY', assetSubClass: sub };
      return { assetClass: 'EQUITY', assetSubClass: sub };
    }
    case 'CRYPTOCURRENCY':
      return { assetClass: 'ALTERNATIVE_INVESTMENT', assetSubClass: 'CRYPTOCURRENCY' };
    case 'FUTURE':
      return { assetClass: 'COMMODITY', assetSubClass: 'COMMODITY' };
    case 'CURRENCY':
      return { assetClass: 'LIQUIDITY', assetSubClass: 'CASH' };
    default:
      return { assetClass: null, assetSubClass: null };
  }
}

export function isUsEquityCategory(category: string): boolean {
  if (/foreign|world|global|international|emerging|europe|japan|china|india|pacific|asia|latin|diversified|bond|muni|treasury|commodit|precious|currency|allocation|target|trading/i.test(category)) return false;
  return /^(large|mid|small|technology|health|financial|communications|consumer|industrials|natural resources|real estate|utilities|equity energy|equity precious|derivative income|options trading)/i.test(category);
}

/** Yahoo gives two earnings dates, the first and last possible day, until the company confirms one. */
export function calendarEvents(symbol: string, ce: any): AssetEvent[] {
  const events: AssetEvent[] = [];
  const add = (kind: AssetEvent['kind'], date: string, more: Partial<AssetEvent> = {}) => events.push({ symbol, dataSource: 'YAHOO', kind, date, detail: null, ...more });
  const days = [...new Set<string>((ce.earnings?.earningsDate ?? []).map(num).filter(Boolean).map(tsToDate))].sort();
  if (days.length) add('EARNINGS', days[0], { endDate: days.length > 1 ? days[days.length - 1] : null, estimated: days.length > 1 || ce.earnings.isEarningsDateEstimate === true });
  const exDividend = num(ce.exDividendDate);
  if (exDividend) add('EX_DIVIDEND', tsToDate(exDividend));
  const paid = num(ce.dividendDate);
  if (paid) add('DIVIDEND_PAY', tsToDate(paid));
  return events;
}

export async function profile(symbol: string): Promise<AssetProfileData> {
  const r = await quoteSummary(symbol, [
    'price',
    'quoteType',
    'assetProfile',
    'summaryProfile',
    'summaryDetail',
    'topHoldings',
    'fundProfile',
    'calendarEvents',
    'defaultKeyStatistics'
  ]);
  const ap = r.assetProfile ?? r.summaryProfile ?? {};
  const qt = r.quoteType?.quoteType ?? r.price?.quoteType ?? null;
  const th = r.topHoldings ?? {};
  const category = r.fundProfile?.categoryName ?? null;
  const name = r.price?.longName || r.price?.shortName || r.quoteType?.longName || null;
  const cls = classify(qt, { bondPosition: num(th.bondPosition), category, name });
  const sectors: { name: string; weight: number }[] = [];
  for (const w of th.sectorWeightings ?? []) {
    for (const [k, v] of Object.entries(w)) {
      const weight = num(v);
      if (weight && weight > 0) sectors.push({ name: SECTOR_NAMES[k] ?? k, weight });
    }
  }
  if (!sectors.length && ap.sector) sectors.push({ name: ap.sector, weight: 1 });
  const countries = ap.country ? [{ name: String(ap.country), weight: 1 }] : [];
  // Yahoo gives no country split for funds. A US-listed fund in a US equity category (Morningstar
  // puts funds there only when they hold mostly US stocks) is estimated as 100% United States.
  const usListed = /^(Nasdaq|NYSE|NYSEArca|NasdaqGS|NasdaqGM|NasdaqCM|BATS|Cboe|NMS|NYQ|PCX|BTS|NGM|NCM|ASE)/i.test(String(r.price?.exchangeName ?? ''));
  if (!countries.length && (qt === 'ETF' || qt === 'MUTUALFUND') && usListed && category && isUsEquityCategory(category)) {
    countries.push({ name: 'United States', weight: 1 });
  }
  const sd = r.summaryDetail ?? {};
  const fees = r.fundProfile?.feesExpensesInvestment ?? {};
  return {
    name,
    currency: normalizeCurrency(r.price?.currency).currency || null,
    ...cls,
    sector: ap.sector ?? null,
    industry: ap.industry ?? null,
    country: ap.country ?? null,
    sectors,
    countries,
    topHoldings: (th.holdings ?? []).map((h: any) => ({
      symbol: h.symbol ?? null,
      name: h.holdingName ?? h.symbol ?? '',
      weight: num(h.holdingPercent) ?? 0
    })),
    url: ap.website ?? null,
    description: ap.longBusinessSummary ?? r.assetProfile?.description ?? null,
    exchange: r.price?.exchangeName ?? null,
    dividendYield: num(sd.dividendYield) ?? num(sd.yield) ?? num(sd.trailingAnnualDividendYield),
    dividendRate: num(sd.dividendRate) ?? num(sd.trailingAnnualDividendRate),
    marketCap: num(sd.marketCap) ?? num(r.price?.marketCap),
    pe: num(sd.trailingPE),
    beta: num(sd.beta) ?? num(r.defaultKeyStatistics?.beta3Year),
    expenseRatio: num(fees.annualReportExpenseRatio) ?? num(r.defaultKeyStatistics?.annualReportExpenseRatio),
    events: calendarEvents(symbol, r.calendarEvents ?? {})
  };
}

/** Name, currency and kind from the chart endpoint, which needs no session. */
export async function basicProfile(symbol: string): Promise<AssetProfileData> {
  const { meta } = await chart(symbol, { range: '1d' });
  const name = meta.longName || meta.shortName || symbol;
  return {
    name,
    currency: normalizeCurrency(meta.currency).currency || null,
    ...classify(meta.instrumentType ?? null, { name }),
    sector: null,
    industry: null,
    country: null,
    sectors: [],
    countries: [],
    topHoldings: [],
    url: null,
    description: null,
    exchange: meta.fullExchangeName || meta.exchangeName || null,
    dividendYield: null,
    dividendRate: null,
    marketCap: null,
    pe: null,
    beta: null,
    expenseRatio: null,
    events: [],
    limited: true
  };
}

export async function insiders(symbol: string): Promise<InsiderTransaction[]> {
  const r = await quoteSummary(symbol, ['insiderTransactions']);
  return (r.insiderTransactions?.transactions ?? []).map((t: any): InsiderTransaction => {
    const text = String(t.transactionText ?? '');
    const kind: InsiderTransaction['kind'] = /purchase|buy/i.test(text) ? 'BUY' : /sale|sell/i.test(text) ? 'SELL' : 'OTHER';
    const shares = num(t.shares) ?? 0;
    const value = num(t.value);
    return {
      symbol,
      name: t.filerName ?? 'Unknown',
      relation: t.filerRelation ?? null,
      date: tsToDate(num(t.startDate) ?? 0),
      filingDate: null,
      shares,
      value,
      price: value && shares ? value / shares : null,
      kind,
      description: text || null,
      source: 'YAHOO'
    };
  });
}
