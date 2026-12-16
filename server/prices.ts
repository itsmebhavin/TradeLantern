// Keeps daily price history, splits and dividends in SQLite for every symbol anyone needs.

import { addDays, fromDate } from '../shared/engine/dates';
import { all, get, run, tx } from './db';
import { allUsers } from './auth';
import { pool } from './market/http';
import { yahoo } from './market';

let priceVersion = 1;
export const getPriceVersion = () => priceVersion;
export const bumpPriceVersion = () => {
  priceVersion++;
};

interface Need {
  dataSource: string;
  symbol: string;
  from: string;
}

/** Yahoo symbol for an FX pair stored as data_source 'FX', symbol 'EURUSD'. */
const yahooSymbol = (n: { dataSource: string; symbol: string }) => (n.dataSource === 'FX' ? `${n.symbol}=X` : n.symbol);

export function neededSymbols(): Need[] {
  const today = fromDate(new Date());
  const needs = new Map<string, Need>();
  const add = (dataSource: string, symbol: string, from: string) => {
    const k = `${dataSource}:${symbol}`;
    const cur = needs.get(k);
    if (!cur || from < cur.from) needs.set(k, { dataSource, symbol, from });
  };

  const held = all<{ data_source: string; symbol: string; first: string }>(
    `SELECT data_source, symbol, MIN(date) AS first FROM activities
     WHERE data_source IS NOT NULL AND data_source NOT IN ('MANUAL') AND symbol IS NOT NULL
     GROUP BY data_source, symbol`
  );
  for (const h of held) add(h.data_source, h.symbol, addDays(h.first, -10));
  const earliest = held.reduce((m, h) => (h.first < m ? h.first : m), addDays(today, -400));

  for (const w of all<{ data_source: string; symbol: string }>('SELECT DISTINCT data_source, symbol FROM watchlist')) {
    if (w.data_source !== 'MANUAL') add(w.data_source, w.symbol, addDays(today, -400));
  }

  // Benchmarks: as far back as any portfolio goes.
  const users = allUsers();
  for (const u of users) for (const b of u.settings.benchmarks) add('YAHOO', b, addDays(earliest, -10));

  // FX: every currency in use against USD (the engine crosses through USD).
  const currencies = new Set<string>();
  for (const r of all<{ c: string }>('SELECT DISTINCT currency AS c FROM accounts')) currencies.add(r.c);
  for (const r of all<{ c: string }>('SELECT DISTINCT currency AS c FROM activities')) currencies.add(r.c);
  for (const r of all<{ c: string }>(
    `SELECT DISTINCT a.currency AS c FROM assets a JOIN activities x ON x.data_source = a.data_source AND x.symbol = a.symbol`
  ))
    currencies.add(r.c);
  for (const u of users) currencies.add(u.settings.baseCurrency);
  for (const c of currencies) {
    if (c && c !== 'USD' && /^[A-Z]{3}$/.test(c)) add('FX', `${c}USD`, addDays(earliest, -10));
  }
  return [...needs.values()];
}

export interface SyncReport {
  synced: number;
  failed: { symbol: string; error: string }[];
  newSplits: { symbol: string; date: string; ratio: number }[];
}

let running: Promise<SyncReport> | null = null;

/** Syncs everything that is missing or older than `maxAgeMs`. Concurrent calls share one run. */
export function syncPrices(opts: { force?: boolean; only?: { dataSource: string; symbol: string }[] } = {}): Promise<SyncReport> {
  if (running) return running;
  running = doSync(opts).finally(() => {
    running = null;
  });
  return running;
}

async function doSync(opts: { force?: boolean; only?: { dataSource: string; symbol: string }[] }): Promise<SyncReport> {
  let needs = neededSymbols();
  if (opts.only?.length) {
    const want = new Set(opts.only.map((o) => `${o.dataSource}:${o.symbol}`));
    needs = needs.filter((n) => want.has(`${n.dataSource}:${n.symbol}`));
  }
  const report: SyncReport = { synced: 0, failed: [], newSplits: [] };
  const now = Date.now();
  const todo = needs.filter((n) => {
    const s = get<{ first_date: string | null; synced_at: number | null }>(
      'SELECT first_date, synced_at FROM price_sync WHERE data_source = ? AND symbol = ?',
      n.dataSource,
      n.symbol
    );
    if (!s || !s.first_date || s.first_date > n.from) return true; // need older data
    if (opts.force || opts.only) return true;
    return !s.synced_at || now - s.synced_at > 3 * 3_600_000;
  });

  await pool(todo, 3, async (n) => {
    const s = get<{ first_date: string | null; last_date: string | null }>(
      'SELECT first_date, last_date FROM price_sync WHERE data_source = ? AND symbol = ?',
      n.dataSource,
      n.symbol
    );
    const full = !s?.first_date || s.first_date > n.from;
    const from = full ? n.from : addDays(s!.last_date ?? n.from, -10);
    try {
      const h = await yahoo.history(yahooSymbol(n), from);
      tx(() => {
        for (const p of h.points) {
          run(
            'INSERT INTO prices(data_source, symbol, date, close) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET close = excluded.close',
            n.dataSource,
            n.symbol,
            p.date,
            p.close
          );
        }
        for (const sp of h.splits) {
          const had = get('SELECT source FROM splits WHERE data_source = ? AND symbol = ? AND date = ?', n.dataSource, n.symbol, sp.date);
          if (!had) {
            run('INSERT INTO splits(data_source, symbol, date, ratio, source) VALUES (?, ?, ?, ?, ?)', n.dataSource, n.symbol, sp.date, sp.ratio, 'AUTO');
            report.newSplits.push({ symbol: n.symbol, date: sp.date, ratio: sp.ratio });
          } else if (had.source === 'AUTO') {
            run('UPDATE splits SET ratio = ? WHERE data_source = ? AND symbol = ? AND date = ?', sp.ratio, n.dataSource, n.symbol, sp.date);
          }
        }
        for (const d of h.dividends) {
          run(
            'INSERT INTO corporate_dividends(data_source, symbol, date, amount) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = excluded.amount',
            n.dataSource,
            n.symbol,
            d.date,
            d.amount
          );
        }
        const last = h.points[h.points.length - 1]?.date ?? null;
        // first_date records how far back we have asked for (not the first bar), so a symbol that
        // listed later than the request is not fetched in full again on every sync.
        run(
          `INSERT INTO price_sync(data_source, symbol, first_date, last_date, synced_at, error) VALUES (?, ?, ?, ?, ?, NULL)
           ON CONFLICT(data_source, symbol) DO UPDATE SET
             first_date = CASE WHEN ? = 1 THEN excluded.first_date ELSE price_sync.first_date END,
             last_date = COALESCE(excluded.last_date, price_sync.last_date),
             synced_at = excluded.synced_at, error = NULL`,
          n.dataSource,
          n.symbol,
          full ? n.from : (s?.first_date ?? n.from),
          last,
          Date.now(),
          full ? 1 : 0
        );
        if (h.currency && n.dataSource === 'YAHOO') {
          run('UPDATE assets SET currency = ? WHERE data_source = ? AND symbol = ? AND currency != ?', h.currency, n.dataSource, n.symbol, h.currency);
        }
      });
      report.synced++;
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      run(
        `INSERT INTO price_sync(data_source, symbol, synced_at, error) VALUES (?, ?, ?, ?)
         ON CONFLICT(data_source, symbol) DO UPDATE SET synced_at = excluded.synced_at, error = excluded.error`,
        n.dataSource,
        n.symbol,
        Date.now(),
        msg
      );
      report.failed.push({ symbol: n.symbol, error: msg });
    }
  });
  if (report.synced) bumpPriceVersion();
  return report;
}

let debounce: NodeJS.Timeout | null = null;
/** Called after activities change: fetch history for new symbols soon, without blocking the request. */
export function scheduleSync() {
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    syncPrices().catch(() => {});
  }, 1500);
}

export function syncStatus() {
  return all<{ data_source: string; symbol: string; first_date: string; last_date: string; synced_at: number; error: string | null }>(
    'SELECT data_source, symbol, first_date, last_date, synced_at, error FROM price_sync ORDER BY symbol'
  );
}
