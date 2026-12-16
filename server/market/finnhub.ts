// Finnhub (free key, 60 calls/min). Used for US quotes, live trades, company news, insider trades.

import { env } from '../env';
import { fetchJson } from './http';
import type { InsiderTransaction, NewsItem, Quote, SearchResult } from '../../shared/market';

const enc = encodeURIComponent;

function url(path: string, key: string, params: Record<string, string> = {}) {
  const qs = new URLSearchParams({ ...params, token: key }).toString();
  return `${env.urls.finnhub}${path}?${qs}`;
}

/**
 * Finnhub's free plan covers US listings; tickers with an exchange suffix or crypto pairs go to Yahoo.
 * So do mutual funds (five letters ending in X), which it refuses with a 403.
 */
export function finnhubCovers(dataSource: string, symbol: string): boolean {
  return dataSource === 'YAHOO' && /^[A-Z]{1,5}$/.test(symbol) && !/^[A-Z]{4}X$/.test(symbol);
}

export async function quote(symbol: string, key: string): Promise<Quote> {
  const q = await fetchJson<any>(url('/quote', key, { symbol }));
  if (!q || !Number(q.c)) throw new Error(`Finnhub has no price for ${symbol}`);
  return {
    dataSource: 'YAHOO',
    symbol,
    price: Number(q.c),
    previousClose: Number(q.pc) || null,
    change: Number.isFinite(Number(q.d)) ? Number(q.d) : null,
    changePct: Number.isFinite(Number(q.dp)) ? Number(q.dp) / 100 : null,
    currency: 'USD',
    time: Number(q.t) * 1000 || Date.now(),
    dayHigh: Number(q.h) || null,
    dayLow: Number(q.l) || null,
    source: 'FINNHUB'
  };
}

export async function search(q: string, key: string): Promise<SearchResult[]> {
  const r = await fetchJson<any>(url('/search', key, { q }));
  return (r?.result ?? []).slice(0, 10).map((x: any) => ({
    dataSource: 'YAHOO',
    symbol: x.symbol,
    name: x.description || x.symbol,
    exchange: null,
    type: x.type || null
  }));
}

export async function companyNews(symbol: string, key: string, days = 10): Promise<NewsItem[]> {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const r = await fetchJson<any[]>(url('/company-news', key, { symbol, from, to }));
  return (r ?? []).slice(0, 30).map((n) => ({
    id: String(n.id ?? n.url),
    title: n.headline,
    publisher: n.source ?? null,
    url: n.url,
    time: Number(n.datetime) * 1000,
    symbols: String(n.related || symbol)
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean),
    summary: n.summary || null,
    image: n.image || null
  }));
}

export async function marketNews(key: string, category = 'general'): Promise<NewsItem[]> {
  const r = await fetchJson<any[]>(url('/news', key, { category }));
  return (r ?? []).slice(0, 40).map((n) => ({
    id: String(n.id ?? n.url),
    title: n.headline,
    publisher: n.source ?? null,
    url: n.url,
    time: Number(n.datetime) * 1000,
    symbols: n.related ? String(n.related).split(',').filter(Boolean) : [],
    summary: n.summary || null,
    image: n.image || null
  }));
}

const CODE_TEXT: Record<string, string> = {
  P: 'Open-market purchase',
  S: 'Open-market sale',
  A: 'Grant or award',
  M: 'Option exercise',
  F: 'Shares withheld for tax',
  G: 'Gift',
  D: 'Sold back to company',
  C: 'Conversion',
  X: 'Option exercise',
  J: 'Other'
};

export async function insiders(symbol: string, key: string): Promise<InsiderTransaction[]> {
  const r = await fetchJson<any>(url('/stock/insider-transactions', key, { symbol: enc(symbol) }));
  return (r?.data ?? []).slice(0, 100).map((t: any): InsiderTransaction => {
    const code = String(t.transactionCode ?? '');
    const change = Number(t.change) || 0;
    const price = Number(t.transactionPrice) || null;
    return {
      symbol,
      name: t.name ?? 'Unknown',
      relation: null,
      date: t.transactionDate ?? t.filingDate,
      filingDate: t.filingDate ?? null,
      shares: Math.abs(change),
      price,
      value: price ? Math.abs(change) * price : null,
      kind: code === 'P' ? 'BUY' : code === 'S' ? 'SELL' : 'OTHER',
      description: CODE_TEXT[code] ?? (code ? `Code ${code}` : null),
      source: 'FINNHUB'
    };
  });
}

export async function checkKey(key: string): Promise<boolean> {
  try {
    await quote('AAPL', key);
    return true;
  } catch {
    return false;
  }
}
