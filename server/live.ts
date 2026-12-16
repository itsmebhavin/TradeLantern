// Live prices. One poller for everyone who has the app open, plus Finnhub's trade stream for US
// tickers when a key is set. Browsers get updates over server-sent events.

import { all, appSetting } from './db';
import { env } from './env';
import { cachedQuote, finnhub, finnhubKey, getQuotes, putTrade, saveQuotes } from './market';
import { bumpPriceVersion } from './prices';
import { applyTrade, heldKeys, type Quote } from '../shared/market';
import type { UserSettings } from '../shared/settings';

interface Subscriber {
  id: number;
  userId: string;
  keys: Set<string>;
  send: (event: string, data: unknown) => void;
}

const subs = new Map<number, Subscriber>();
let nextId = 1;
let timer: NodeJS.Timeout | null = null;
const lastSent = new Map<string, number>();

/** Tickers that were sold completely are only checked this often. */
const SOLD_INTERVAL_MS = 15 * 60_000;
let soldCheckedAt = 0;

export const quoteInterval = () => Math.max(10, appSetting<number | null>('quoteInterval', null) ?? env.quoteInterval);

/** Tickers traded by these users that nobody holds, watches or shows any more. */
function soldKeys(keys: string[]): Set<string> {
  const traded = all<{ user_id: string; key: string; type: string; date: string; quantity: number }>(
    "SELECT user_id, data_source || ':' || symbol AS key, type, date, quantity FROM activities WHERE symbol IS NOT NULL AND type IN ('BUY','SELL')"
  );
  const splits = all<{ key: string; date: string; ratio: number }>("SELECT data_source || ':' || symbol AS key, date, ratio FROM splits");
  const keep = heldKeys(traded, splits);
  for (const w of all<{ key: string }>("SELECT data_source || ':' || symbol AS key FROM watchlist")) keep.add(w.key);
  for (const u of all<{ settings: string }>('SELECT settings FROM users')) {
    const s = JSON.parse(u.settings) as Partial<UserSettings>;
    for (const x of [...(s.benchmarks ?? []), ...(s.tickerTape ?? [])]) keep.add(`YAHOO:${x}`);
  }
  const ever = new Set(traded.map((t) => t.key));
  return new Set(keys.filter((k) => ever.has(k) && !keep.has(k)));
}

/** How many tickers each price check asks Finnhub about. */
export function finnhubSymbolCount(userId: string, settings: UserSettings): number {
  const keys = [...new Set([...unionKeys(), ...userQuoteKeys(userId, settings)])];
  const sold = soldKeys(keys);
  return keys.filter((k) => !sold.has(k) && finnhub.finnhubCovers(k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1))).length;
}

export function userQuoteKeys(userId: string, settings: UserSettings): string[] {
  const keys = new Set<string>();
  for (const r of all<{ data_source: string; symbol: string }>(
    `SELECT DISTINCT data_source, symbol FROM activities WHERE user_id = ? AND symbol IS NOT NULL AND type IN ('BUY','SELL')`,
    userId
  ))
    keys.add(`${r.data_source}:${r.symbol}`);
  for (const r of all<{ data_source: string; symbol: string }>('SELECT data_source, symbol FROM watchlist WHERE user_id = ?', userId))
    keys.add(`${r.data_source}:${r.symbol}`);
  if (settings.showTickerTape) for (const s of settings.tickerTape) keys.add(`YAHOO:${s}`);
  for (const b of settings.benchmarks) keys.add(`YAHOO:${b}`);
  return [...keys];
}

export function subscribe(userId: string, keys: string[], send: Subscriber['send']): () => void {
  const id = nextId++;
  subs.set(id, { id, userId, keys: new Set(keys), send });
  // Send what we already have straight away.
  const initial: Quote[] = [];
  for (const k of keys) {
    const q = cachedQuote(k);
    if (q) initial.push(q);
  }
  if (initial.length) send('quotes', initial);
  ensureRunning();
  syncStream();
  return () => {
    subs.delete(id);
    if (!subs.size) stop();
    else syncStream();
  };
}

function unionKeys(): string[] {
  const u = new Set<string>();
  for (const s of subs.values()) for (const k of s.keys) u.add(k);
  return [...u];
}

function broadcast(quotes: Quote[]) {
  if (!quotes.length) return;
  for (const s of subs.values()) {
    const mine = quotes.filter((q) => s.keys.has(`${q.dataSource}:${q.symbol}`));
    if (mine.length) {
      try {
        s.send('quotes', mine);
      } catch {
        /* connection closing */
      }
    }
  }
}

async function tick() {
  const every = unionKeys();
  if (!every.length) return;
  const sold = soldKeys(every);
  const soldDue = Date.now() - soldCheckedAt >= SOLD_INTERVAL_MS;
  if (soldDue) soldCheckedAt = Date.now();
  // Holdings first: Finnhub's free plan stops answering after 60 requests in a minute.
  const held = every.filter((k) => !sold.has(k));
  const keys = soldDue ? [...held, ...every.filter((k) => sold.has(k))] : held;
  const unpriced = keys.filter((k) => !cachedQuote(k));
  const quotes = await getQuotes(keys, quoteInterval() * 1000 - 1000).catch(() => ({}) as Record<string, Quote>);
  const changed: Quote[] = [];
  for (const [k, q] of Object.entries(quotes)) {
    const sig = q.price * 1e6 + (q.previousClose ?? 0);
    if (lastSent.get(k) !== sig) {
      lastSent.set(k, sig);
      changed.push(q);
    }
  }
  // A first price changes how a holding is valued, so results worked out without it must not be reused.
  if (unpriced.some((k) => quotes[k])) bumpPriceVersion();
  if (changed.length) saveQuotes();
  broadcast(changed);
}

function ensureRunning() {
  if (timer) return;
  tick().catch(() => {});
  timer = setInterval(() => tick().catch(() => {}), quoteInterval() * 1000);
}

/** Picks up a new interval without a restart. */
export function restartPolling() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  ensureRunning();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  closeStream();
}

// ---- Finnhub trade stream -------------------------------------------------------------------

let ws: WebSocket | null = null;
let wsKey = '';
let subscribed = new Set<string>();
let reconnectTimer: NodeJS.Timeout | null = null;
const pending = new Map<string, { price: number; time: number }>(); // latest trade per symbol
let flushTimer: NodeJS.Timeout | null = null;

function streamSymbols(): string[] {
  const out: string[] = [];
  for (const k of unionKeys()) {
    const [ds, sym] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
    if (finnhub.finnhubCovers(ds, sym)) out.push(sym);
  }
  return out.slice(0, 50);
}

function syncStream() {
  const key = finnhubKey();
  if (!key || typeof WebSocket === 'undefined') {
    closeStream();
    return;
  }
  if (!ws || wsKey !== key) {
    openStream(key);
    return;
  }
  if (ws.readyState !== WebSocket.OPEN) return;
  const want = new Set(streamSymbols());
  for (const s of subscribed) if (!want.has(s)) ws.send(JSON.stringify({ type: 'unsubscribe', symbol: s }));
  for (const s of want) if (!subscribed.has(s)) ws.send(JSON.stringify({ type: 'subscribe', symbol: s }));
  subscribed = want;
}

function openStream(key: string) {
  closeStream();
  wsKey = key;
  try {
    ws = new WebSocket(`${env.urls.finnhubWs}?token=${encodeURIComponent(key)}`);
  } catch {
    ws = null;
    return;
  }
  ws.onopen = () => {
    subscribed = new Set();
    syncStream();
  };
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.type !== 'trade') return;
      for (const t of msg.data ?? []) if (t.s && t.p > 0) pending.set(t.s, { price: t.p, time: t.t || Date.now() });
      if (!flushTimer) flushTimer = setTimeout(flush, 1000);
    } catch {
      /* ignore */
    }
  };
  ws.onclose = () => {
    ws = null;
    if (subs.size && !reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        syncStream();
      }, 15_000);
    }
  };
  ws.onerror = () => {
    /* onclose follows */
  };
}

function flush() {
  flushTimer = null;
  const out: Quote[] = [];
  let first = false;
  for (const [sym, trade] of pending) {
    const k = `YAHOO:${sym}`;
    const prev = cachedQuote(k);
    if (!prev) first = true;
    const q = applyTrade(prev, sym, trade);
    putTrade(k, q);
    out.push(q);
  }
  pending.clear();
  if (first) bumpPriceVersion();
  broadcast(out);
}

function closeStream() {
  if (ws) {
    ws.onclose = null;
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  }
  ws = null;
  subscribed = new Set();
}

export function liveStatus() {
  return {
    subscribers: subs.size,
    symbols: unionKeys().length,
    streaming: !!ws && ws.readyState === 1,
    streamedSymbols: [...subscribed]
  };
}
