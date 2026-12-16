// One front door for market data: picks a provider, caches, and degrades gracefully.

import { all, appSetting, cacheGet, cacheSet, get, run } from '../db';
import { decrypt } from '../crypto';
import { env } from '../env';
import * as yahoo from './yahoo';
import * as finnhub from './finnhub';
import * as cnbc from './cnbc';
import { pool } from './http';
import { applyTrade, mergeQuote, type AssetEvent, type AssetProfileData, type InsiderTransaction, type NewsItem, type Quote, type SearchResult } from '../../shared/market';

export { yahoo, finnhub, cnbc };

/** Whether US prices come from CNBC, with pre-market and after-hours trades. Chosen in Settings. */
export const extendedHours = () => appSetting('extendedHours', false);

export function finnhubKey(): string {
  if (env.finnhubKey) return env.finnhubKey;
  const blob = appSetting<string | null>('finnhubKey', null);
  if (!blob) return '';
  try {
    return decrypt(blob);
  } catch {
    return '';
  }
}

export const keyOf = (dataSource: string, symbol: string) => `${dataSource}:${symbol}`;
export function splitKey(key: string): { dataSource: string; symbol: string } {
  const i = key.indexOf(':');
  return { dataSource: key.slice(0, i), symbol: key.slice(i + 1) };
}

// ---- quotes ------------------------------------------------------------------------------

const quoteCache = new Map<string, { q: Quote; at: number }>();
export const QUOTE_TTL = 15_000;

/** Latest quotes we have without calling out (used by the portfolio engine and the stream). */
export function cachedQuote(key: string): Quote | null {
  return quoteCache.get(key)?.q ?? null;
}
export function putQuote(key: string, q: Quote) {
  quoteCache.set(key, { q, at: Date.now() });
}
/** Stores a live trade without putting off the next price check, which also brings the previous close. */
export function putTrade(key: string, q: Quote) {
  quoteCache.set(key, { q, at: quoteCache.get(key)?.at ?? 0 });
}

/** Keeps the latest quotes on disk, so a restart does not begin with every holding at its last trade price. */
export function saveQuotes() {
  const quotes = [...quoteCache].filter(([k]) => !k.startsWith('MANUAL:')).map(([k, v]) => [k, v.q]);
  if (quotes.length) cacheSet('quotes:last', quotes, 7 * 86_400_000);
}

/** Loads the saved quotes as already out of date: they are shown at once and replaced by the next check. */
export function restoreQuotes() {
  for (const [k, q] of cacheGet<[string, Quote][]>('quotes:last') ?? []) if (!quoteCache.has(k)) quoteCache.set(k, { q, at: 0 });
}

/** Makes the next price check ask for everything again. */
export function expireQuotes() {
  for (const c of quoteCache.values()) c.at = 0;
}

function manualQuote(symbol: string): Quote | null {
  const rows = get<{ date: string; close: number }>(
    "SELECT date, close FROM prices WHERE data_source = 'MANUAL' AND symbol = ? ORDER BY date DESC LIMIT 1",
    symbol
  );
  const asset = get<{ currency: string; name: string }>("SELECT currency, name FROM assets WHERE data_source = 'MANUAL' AND symbol = ?", symbol);
  if (!rows || !asset) return null;
  return {
    dataSource: 'MANUAL',
    symbol,
    name: asset.name,
    price: rows.close,
    previousClose: null,
    change: null,
    changePct: null,
    currency: asset.currency,
    time: new Date(rows.date + 'T00:00:00Z').getTime(),
    source: 'MANUAL'
  };
}

export async function getQuotes(keys: string[], maxAgeMs = QUOTE_TTL): Promise<Record<string, Quote>> {
  const out: Record<string, Quote> = {};
  const need: string[] = [];
  for (const k of new Set(keys)) {
    const c = quoteCache.get(k);
    if (c && Date.now() - c.at < maxAgeMs) out[k] = c.q;
    else need.push(k);
  }
  const key = finnhubKey();
  const fromCnbc = extendedHours()
    ? await cnbc.quotes(need.map(splitKey).filter((s) => cnbc.cnbcCovers(s.dataSource, s.symbol)).map((s) => s.symbol))
    : new Map<string, cnbc.CnbcQuote>();
  await pool(need, 4, async (k) => {
    const { dataSource, symbol } = splitKey(k);
    const us = dataSource === 'YAHOO' ? fromCnbc.get(symbol) : undefined;
    let q: Quote | null = null;
    if (us) {
      q = mergeQuote(cachedQuote(k), us.regular, Date.now());
      if (us.extended) q = applyTrade(q, symbol, us.extended, 'CNBC');
    } else if (dataSource === 'MANUAL') q = manualQuote(symbol);
    else if (dataSource === 'FX') q = await yahoo.quote(`${symbol}=X`).catch(() => null);
    else {
      if (key && finnhub.finnhubCovers(dataSource, symbol)) q = await finnhub.quote(symbol, key).catch(() => null);
      if (!q) q = await yahoo.quote(symbol).catch(() => null);
      if (q && q.source === 'FINNHUB') {
        // Finnhub has no names or 52-week ranges; keep what Yahoo told us before.
        const prev = quoteCache.get(k)?.q ?? null;
        q = { ...prev, ...mergeQuote(prev, q, Date.now()) };
      }
    }
    if (q) {
      q.dataSource = dataSource;
      q.symbol = symbol;
      putQuote(k, q);
      out[k] = q;
    } else {
      const stale = quoteCache.get(k)?.q;
      if (stale) out[k] = stale;
    }
  });
  return out;
}

// ---- search ------------------------------------------------------------------------------

export async function search(q: string): Promise<SearchResult[]> {
  const cacheKey = `search:${q.toLowerCase()}`;
  const hit = cacheGet<SearchResult[]>(cacheKey);
  if (hit) return hit;
  let res: SearchResult[] = [];
  try {
    res = await yahoo.search(q);
  } catch {
    const key = finnhubKey();
    if (key) res = await finnhub.search(q, key).catch(() => []);
  }
  cacheSet(cacheKey, res, 6 * 3_600_000);
  return res;
}

// ---- asset profiles ----------------------------------------------------------------------------

export async function fetchProfile(dataSource: string, symbol: string): Promise<AssetProfileData | null> {
  if (dataSource !== 'YAHOO') return null;
  const cacheKey = `profile:${symbol}`;
  const hit = cacheGet<AssetProfileData>(cacheKey);
  if (hit) return hit;
  let p: AssetProfileData | null = null;
  try {
    p = await yahoo.profile(symbol);
  } catch {
    // quoteSummary can be blocked; fall back to what the chart endpoint tells us.
    p = await yahoo.basicProfile(symbol).catch(() => null);
  }
  if (p) cacheSet(cacheKey, p, (p.limited ? 1 : 12) * 3_600_000);
  return p;
}

/** Next earnings and ex-dividend dates from CNBC, for when Yahoo has none. Tickers it does not know, or all when it fails, are left out. */
export async function fetchCnbcEvents(symbols: string[]): Promise<Map<string, AssetEvent[]>> {
  const out = new Map<string, AssetEvent[]>();
  const need: string[] = [];
  for (const s of symbols.filter((s) => cnbc.cnbcCovers('YAHOO', s))) {
    const hit = cacheGet<AssetEvent[]>(`cnbc-events:${s}`);
    if (hit) out.set(s, hit);
    else need.push(s);
  }
  for (const [s, events] of await cnbc.events(need).catch(() => new Map<string, AssetEvent[]>())) {
    cacheSet(`cnbc-events:${s}`, events, 12 * 3_600_000);
    out.set(s, events);
  }
  return out;
}

/** Makes sure an asset row exists; fills it from Yahoo when it can. Never throws. */
export async function ensureAsset(
  dataSource: string,
  symbol: string,
  hint: { currency?: string; name?: string; userId?: string | null; assetClass?: string | null; assetSubClass?: string | null; force?: boolean } = {}
): Promise<void> {
  const existing = get('SELECT profile_updated_at FROM assets WHERE data_source = ? AND symbol = ?', dataSource, symbol);
  if (!hint.force && existing && (existing.profile_updated_at || dataSource !== 'YAHOO')) return;
  let p: AssetProfileData | null = null;
  if (dataSource === 'YAHOO') {
    if (hint.force) run('DELETE FROM cache WHERE key = ?', `profile:${symbol}`);
    p = await fetchProfile(dataSource, symbol);
  }
  const currency = p?.currency || hint.currency || 'USD';
  const now = p ? new Date().toISOString() : null;
  run(
    `INSERT INTO assets(data_source, symbol, user_id, name, currency, asset_class, asset_sub_class, sector, industry, country,
       sectors, countries, top_holdings, exchange, url, profile_updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(data_source, symbol) DO UPDATE SET
       name = COALESCE(excluded.name, assets.name),
       currency = excluded.currency,
       asset_class = COALESCE(excluded.asset_class, assets.asset_class),
       asset_sub_class = COALESCE(excluded.asset_sub_class, assets.asset_sub_class),
       sector = COALESCE(excluded.sector, assets.sector),
       industry = COALESCE(excluded.industry, assets.industry),
       country = COALESCE(excluded.country, assets.country),
       sectors = COALESCE(excluded.sectors, assets.sectors),
       countries = COALESCE(excluded.countries, assets.countries),
       top_holdings = COALESCE(excluded.top_holdings, assets.top_holdings),
       exchange = COALESCE(excluded.exchange, assets.exchange),
       url = COALESCE(excluded.url, assets.url),
       profile_updated_at = COALESCE(excluded.profile_updated_at, assets.profile_updated_at)`,
    dataSource,
    symbol,
    dataSource === 'MANUAL' ? (hint.userId ?? null) : null,
    p?.name ?? hint.name ?? symbol,
    currency,
    p?.assetClass ?? hint.assetClass ?? null,
    p?.assetSubClass ?? hint.assetSubClass ?? null,
    p?.sector ?? null,
    p?.industry ?? null,
    p?.country ?? null,
    p?.sectors?.length ? JSON.stringify(p.sectors) : null,
    p?.countries?.length ? JSON.stringify(p.countries) : null,
    p?.topHoldings?.length ? JSON.stringify(p.topHoldings) : null,
    p?.exchange ?? null,
    p?.url ?? null,
    now
  );
}

// ---- news, insiders, events -----------------------------------------------------------------

/** Re-reads Yahoo profiles (sectors, holdings, class) for symbols in use, once a week. */
export async function refreshProfiles(): Promise<number> {
  const stale = all<{ symbol: string }>(
    `SELECT DISTINCT a.symbol FROM assets a JOIN activities x ON x.data_source = a.data_source AND x.symbol = a.symbol
     WHERE a.data_source = 'YAHOO' AND (a.profile_updated_at IS NULL OR a.profile_updated_at < ?) LIMIT 40`,
    new Date(Date.now() - 7 * 86_400_000).toISOString()
  );
  await pool(stale, 2, (r) => ensureAsset('YAHOO', r.symbol, { force: true }));
  return stale.length;
}

export async function symbolNews(symbol: string): Promise<NewsItem[]> {
  const cacheKey = `news:${symbol}`;
  const hit = cacheGet<NewsItem[]>(cacheKey);
  if (hit) return hit;
  const key = finnhubKey();
  let items: NewsItem[] = [];
  if (key && finnhub.finnhubCovers('YAHOO', symbol)) items = await finnhub.companyNews(symbol, key).catch(() => []);
  if (!items.length) items = await yahoo.news(symbol).catch(() => []);
  cacheSet(cacheKey, items, 15 * 60_000);
  return items;
}

export async function marketNews(): Promise<NewsItem[]> {
  const hit = cacheGet<NewsItem[]>('news:__market');
  if (hit) return hit;
  const key = finnhubKey();
  let items: NewsItem[] = [];
  if (key) items = await finnhub.marketNews(key).catch(() => []);
  if (!items.length) {
    const sets = await Promise.all(['stock market', 'Federal Reserve', 'earnings'].map((q) => yahoo.news(q, 10).catch(() => [])));
    items = sets.flat();
  }
  items = dedupeNews(items);
  cacheSet('news:__market', items, 10 * 60_000);
  return items;
}

export function dedupeNews(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  return items
    .filter((n) => {
      const k = n.url.split('?')[0] || n.title;
      const t = n.title.toLowerCase().replace(/\W+/g, ' ').trim();
      if (seen.has(k) || seen.has(t)) return false;
      seen.add(k);
      seen.add(t);
      return true;
    })
    .sort((a, b) => b.time - a.time);
}

export async function symbolInsiders(symbol: string): Promise<{ items: InsiderTransaction[]; error: string | null }> {
  const cacheKey = `insiders:${symbol}`;
  const hit = cacheGet<InsiderTransaction[]>(cacheKey);
  if (hit) return { items: hit, error: null };
  const key = finnhubKey();
  let items: InsiderTransaction[] = [];
  let error: string | null = null;
  try {
    if (key && finnhub.finnhubCovers('YAHOO', symbol)) items = await finnhub.insiders(symbol, key);
    else items = await yahoo.insiders(symbol);
  } catch (e: any) {
    try {
      items = await yahoo.insiders(symbol);
    } catch {
      error = e?.message ?? 'Unavailable';
    }
  }
  items.sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!error) cacheSet(cacheKey, items, 6 * 3_600_000);
  return { items, error };
}
