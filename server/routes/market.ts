import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { all, bumpDataVersion, get, run, tx } from '../db';
import { newId } from '../crypto';
import { requireAdmin, type AppEnv } from '../auth';
import { dedupeNews, ensureAsset, fetchProfile, getQuotes, marketNews, search, symbolInsiders, symbolNews, yahoo } from '../market';
import { subscribe, userQuoteKeys } from '../live';
import { assetFromRow, compute, safeJson } from '../portfolio';
import { addDays, isIsoDate, newestFirst, todayIn } from '../../shared/engine/dates';
import { scheduleSync, syncPrices } from '../prices';
import type { AssetEvent, InsiderTransaction } from '../../shared/market';
import { bad, jsonBody } from './util';

function keysParam(v: string | undefined): string[] {
  return (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.includes(':') ? s : `YAHOO:${s}`))
    .slice(0, 80);
}

/** Symbols the user cares about, biggest holdings first. */
function portfolioSymbols(user: Parameters<typeof compute>[0], limit = 15): string[] {
  const { result } = compute(user, {});
  const held = result.holdings.filter((h) => h.asset.dataSource === 'YAHOO').map((h) => h.asset.symbol);
  const watch = all<{ symbol: string }>("SELECT symbol FROM watchlist WHERE user_id = ? AND data_source = 'YAHOO' ORDER BY sort", user.id).map((w) => w.symbol);
  return [...new Set([...held, ...watch])].slice(0, limit);
}

export const marketRoutes = new Hono<AppEnv>()
  .get('/search', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 1) return c.json([]);
    const u = c.get('user');
    const manual = all(
      "SELECT symbol, name, currency FROM assets WHERE data_source = 'MANUAL' AND (user_id = ? OR user_id IS NULL) AND (name LIKE ? OR symbol LIKE ?) LIMIT 5",
      u.id,
      `%${q}%`,
      `%${q}%`
    ).map((m) => ({ dataSource: 'MANUAL', symbol: m.symbol, name: m.name, exchange: 'Manual', type: 'Manual', currency: m.currency }));
    const remote = await search(q).catch(() => []);
    return c.json([...manual, ...remote]);
  })
  .get('/quotes', async (c) => {
    const keys = keysParam(c.req.query('symbols'));
    return c.json(await getQuotes(keys));
  })
  .get('/stream', (c) => {
    const u = c.get('user');
    const extra = keysParam(c.req.query('extra'));
    return streamSSE(c, async (stream) => {
      const keys = [...new Set([...userQuoteKeys(u.id, u.settings), ...extra])];
      let open = true;
      const unsubscribe = subscribe(u.id, keys, (event, data) => {
        if (open) stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {});
      });
      stream.onAbort(() => {
        open = false;
        unsubscribe();
      });
      while (open) {
        await stream.writeSSE({ event: 'ping', data: String(Date.now()) }).catch(() => {
          open = false;
        });
        await stream.sleep(25_000);
      }
      unsubscribe();
    });
  })
  .get('/history/:ds/:symbol', async (c) => {
    const ds = c.req.param('ds');
    const symbol = c.req.param('symbol');
    const range = c.req.query('range') ?? '1Y';
    if (range === '1D' || range === '5D') {
      if (ds !== 'YAHOO') return c.json({ intraday: true, points: [] });
      const pts = await yahoo.intraday(symbol, range === '1D' ? '1d' : '5d').catch(() => []);
      return c.json({ intraday: true, points: pts.map((p) => ({ date: new Date(p.t).toISOString(), close: p.c })) });
    }
    const days = { '1M': 31, '3M': 92, '6M': 183, YTD: 0, '1Y': 366, '3Y': 1096, '5Y': 1827, MAX: 36500 }[range] ?? 366;
    const today = todayIn(c.get('user').settings.timeZone);
    const from = range === 'YTD' ? `${today.slice(0, 4)}-01-01` : addDays(today, -days);
    let points = all<{ date: string; close: number }>('SELECT date, close FROM prices WHERE data_source = ? AND symbol = ? AND date >= ? ORDER BY date', ds, symbol, from);
    const have = get<{ first_date: string }>('SELECT first_date FROM price_sync WHERE data_source = ? AND symbol = ?', ds, symbol);
    if (ds === 'YAHOO' && (!have || have.first_date > from) && range !== 'MAX') {
      // Not synced this far back (a watchlist symbol, say): fetch for display only.
      const h = await yahoo.history(symbol, from).catch(() => null);
      if (h) points = h.points;
    }
    const splits = all('SELECT date, ratio FROM splits WHERE data_source = ? AND symbol = ? AND date >= ?', ds, symbol, from);
    return c.json({ intraday: false, points, splits });
  })
  .get('/asset/:ds/:symbol', async (c) => {
    const u = c.get('user');
    const ds = c.req.param('ds');
    const symbol = c.req.param('symbol');
    const key = `${ds}:${symbol}`;
    let row = get('SELECT * FROM assets WHERE data_source = ? AND symbol = ?', ds, symbol);
    if (!row && ds === 'YAHOO') {
      await ensureAsset(ds, symbol);
      row = get('SELECT * FROM assets WHERE data_source = ? AND symbol = ?', ds, symbol);
    }
    if (!row) return bad(c, 'Unknown symbol', 404);
    if (row.user_id && row.user_id !== u.id) return bad(c, 'Unknown symbol', 404);
    const [quotes, profile] = await Promise.all([getQuotes([key]), fetchProfile(ds, symbol).catch(() => null)]);
    const { result } = compute(u, { symbols: [key] }, key);
    const holding = result.holdings[0] ?? result.closedHoldings[0] ?? null;
    const accounts = new Map(all('SELECT id, name FROM accounts WHERE user_id = ?', u.id).map((a) => [a.id, a.name]));
    return c.json({
      asset: assetFromRow(row),
      overrides: safeJson(row.overrides, {}),
      quote: quotes[key] ?? null,
      profile,
      holding: holding && { ...holding, snapshots: undefined },
      lots: newestFirst(holding?.lots ?? []).map((l) => ({ ...l, accountName: accounts.get(l.accountId) ?? '?' })),
      realized: result.realized.map((r) => ({ ...r, accountName: accounts.get(r.accountId) ?? '?' })).reverse(),
      washSales: all('SELECT id, account_id AS accountId, date, amount FROM wash_sales WHERE user_id = ? AND data_source = ? AND symbol = ? ORDER BY date DESC', u.id, ds, symbol).map(
        (w) => ({ ...w, accountName: accounts.get(w.accountId) ?? '?' })
      ),
      income: [...result.income].reverse(),
      days: result.assetDays,
      splits: all('SELECT date, ratio, source FROM splits WHERE data_source = ? AND symbol = ? ORDER BY date DESC', ds, symbol),
      dividends: all('SELECT date, amount FROM corporate_dividends WHERE data_source = ? AND symbol = ? ORDER BY date DESC LIMIT 40', ds, symbol),
      inWatchlist: !!get('SELECT 1 FROM watchlist WHERE user_id = ? AND data_source = ? AND symbol = ?', u.id, ds, symbol),
      warnings: result.warnings
    });
  })
  .put('/asset/:ds/:symbol', async (c) => {
    // Overrides for name, class, sectors and countries (e.g. an ETF's country split Yahoo does not give).
    const u = c.get('user');
    const ds = c.req.param('ds');
    const symbol = c.req.param('symbol');
    const row = get('SELECT user_id FROM assets WHERE data_source = ? AND symbol = ?', ds, symbol);
    if (!row || (row.user_id && row.user_id !== u.id)) return bad(c, 'Unknown symbol', 404);
    const b = await jsonBody(c);
    const o: Record<string, unknown> = {};
    if (typeof b.name === 'string' && b.name.trim()) o.name = b.name.trim();
    if (typeof b.assetClass === 'string' && b.assetClass) o.assetClass = b.assetClass;
    if (typeof b.assetSubClass === 'string' && b.assetSubClass) o.assetSubClass = b.assetSubClass;
    const weights = (v: any) =>
      Array.isArray(v)
        ? v
            .map((x) => ({ name: String(x.name ?? '').trim(), weight: Number(x.weight) }))
            .filter((x) => x.name && x.weight > 0 && x.weight <= 1)
        : undefined;
    if (weights(b.sectors)?.length) o.sectors = weights(b.sectors);
    if (weights(b.countries)?.length) o.countries = weights(b.countries);
    if (ds === 'MANUAL' && typeof b.currency === 'string' && /^[A-Z]{3}$/.test(b.currency)) run("UPDATE assets SET currency = ? WHERE data_source = 'MANUAL' AND symbol = ?", b.currency, symbol);
    tx(() => {
      run('UPDATE assets SET overrides = ? WHERE data_source = ? AND symbol = ?', JSON.stringify(o), ds, symbol);
      bumpDataVersion(u.id);
    });
    return c.json({ ok: true });
  })
  .post('/manual-asset', async (c) => {
    // A house, a private company, a collectible, a loan: anything without a ticker.
    const u = c.get('user');
    const b = await jsonBody(c);
    const name = String(b.name ?? '').trim();
    const currency = String(b.currency ?? '').toUpperCase();
    if (!name || !/^[A-Z]{3}$/.test(currency)) return bad(c, 'A name and a currency are needed');
    const symbol = newId();
    run(
      `INSERT INTO assets(data_source, symbol, user_id, name, currency, asset_class, asset_sub_class, profile_updated_at) VALUES ('MANUAL', ?, ?, ?, ?, ?, ?, ?)`,
      symbol,
      u.id,
      name,
      currency,
      b.assetClass ?? null,
      b.assetSubClass ?? null,
      new Date().toISOString()
    );
    return c.json({ dataSource: 'MANUAL', symbol, name, currency });
  })
  .post('/prices/:symbol', async (c) => {
    // Valuations entered by hand: for a MANUAL asset (a house price, a loan balance), or for a fund no provider
    // prices right now. Ticker prices are shared by everyone on the server, so only the admin enters those.
    const u = c.get('user');
    const symbol = c.req.param('symbol');
    const ds = c.req.query('ds') ?? 'MANUAL';
    if (ds !== 'MANUAL' && !u.isAdmin) return bad(c, 'Only the admin can set the price of a ticker', 403);
    if (!get('SELECT 1 FROM assets WHERE data_source = ? AND symbol = ? AND (user_id = ? OR user_id IS NULL)', ds, symbol, u.id)) return bad(c, 'Unknown asset', 404);
    const b = await jsonBody(c);
    if (!isIsoDate(b.date) || !(Number(b.close) >= 0)) return bad(c, 'A date and a value are needed');
    tx(() => {
      run('INSERT INTO prices(data_source, symbol, date, close) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET close = excluded.close', ds, symbol, b.date, Number(b.close));
      bumpDataVersion(u.id);
    });
    return c.json({ ok: true });
  })
  .get('/prices/:symbol', (c) =>
    c.json(all('SELECT date, close FROM prices WHERE data_source = ? AND symbol = ? ORDER BY date DESC LIMIT 200', c.req.query('ds') ?? 'MANUAL', c.req.param('symbol')))
  )
  // Splits are shared by everyone on the server, so only the admin edits them.
  .post('/splits/:ds/:symbol', requireAdmin, async (c) => {
    const u = c.get('user');
    const b = await jsonBody(c);
    const ratio = Number(b.numerator) / Number(b.denominator || 1);
    if (!isIsoDate(b.date) || !(ratio > 0) || ratio === 1) return bad(c, 'Enter the split date and ratio, e.g. 8 for 1');
    tx(() => {
      run(
        `INSERT INTO splits(data_source, symbol, date, ratio, source) VALUES (?, ?, ?, ?, 'MANUAL')
         ON CONFLICT DO UPDATE SET ratio = excluded.ratio, source = 'MANUAL'`,
        c.req.param('ds'),
        c.req.param('symbol'),
        b.date,
        ratio
      );
      run('UPDATE users SET data_version = data_version + 1');
    });
    return c.json({ ok: true, by: u.id });
  })
  .delete('/splits/:ds/:symbol/:date', requireAdmin, (c) => {
    tx(() => {
      run('DELETE FROM splits WHERE data_source = ? AND symbol = ? AND date = ?', c.req.param('ds'), c.req.param('symbol'), c.req.param('date'));
      run('UPDATE users SET data_version = data_version + 1');
    });
    return c.json({ ok: true });
  })
  .get('/news', async (c) => {
    const u = c.get('user');
    const scope = c.req.query('scope') ?? 'portfolio';
    if (scope === 'market') return c.json(await marketNews());
    const symbols = c.req.query('symbols') ? keysParam(c.req.query('symbols')).map((k) => k.split(':')[1]) : portfolioSymbols(u, 12);
    const lists = await Promise.all(symbols.map((s) => symbolNews(s).catch(() => [])));
    return c.json(dedupeNews(lists.flat()).slice(0, 80));
  })
  .get('/insiders', async (c) => {
    const u = c.get('user');
    const symbols = c.req.query('symbols')
      ? keysParam(c.req.query('symbols')).map((k) => k.split(':')[1])
      : portfolioSymbols(u, 12).filter((s) => !s.includes('-') && !s.startsWith('^'));
    const results = await Promise.all(symbols.map(async (s) => ({ symbol: s, ...(await symbolInsiders(s)) })));
    const items: InsiderTransaction[] = results.flatMap((r) => r.items);
    items.sort((a, b) => (a.date < b.date ? 1 : -1));
    const since = addDays(todayIn(u.settings.timeZone), -90);
    const summary = symbols.map((s) => {
      const recent = items.filter((i) => i.symbol === s && i.date >= since);
      const bought = recent.filter((i) => i.kind === 'BUY').reduce((t, i) => t + (i.value ?? 0), 0);
      const sold = recent.filter((i) => i.kind === 'SELL').reduce((t, i) => t + (i.value ?? 0), 0);
      return { symbol: s, buys: recent.filter((i) => i.kind === 'BUY').length, sells: recent.filter((i) => i.kind === 'SELL').length, bought, sold, net: bought - sold };
    });
    return c.json({ items: items.slice(0, 300), summary, errors: results.filter((r) => r.error).map((r) => ({ symbol: r.symbol, error: r.error })) });
  })
  .get('/events', async (c) => {
    const u = c.get('user');
    const symbols = portfolioSymbols(u, 25);
    const today = todayIn(u.settings.timeZone);
    const profiles = await Promise.all(symbols.map((s) => fetchProfile('YAHOO', s).catch(() => null)));
    const events: AssetEvent[] = profiles.flatMap((p) => p?.events ?? []).filter((e) => e.date >= addDays(today, -3));
    events.sort((a, b) => (a.date < b.date ? -1 : 1));
    return c.json(events);
  })
  .get('/watchlist', async (c) => {
    const u = c.get('user');
    const rows = all(
      `SELECT w.data_source, w.symbol, w.sort, s.name, s.currency FROM watchlist w
       LEFT JOIN assets s ON s.data_source = w.data_source AND s.symbol = w.symbol WHERE w.user_id = ? ORDER BY w.sort, w.added_at`,
      u.id
    );
    const quotes = await getQuotes(rows.map((r) => `${r.data_source}:${r.symbol}`), 60_000);
    // 30-day closes for sparklines, from stored prices.
    const from = addDays(todayIn(u.settings.timeZone), -45);
    return c.json(
      rows.map((r) => ({
        dataSource: r.data_source,
        symbol: r.symbol,
        name: r.name ?? quotes[`${r.data_source}:${r.symbol}`]?.name ?? r.symbol,
        currency: r.currency,
        quote: quotes[`${r.data_source}:${r.symbol}`] ?? null,
        spark: all<{ close: number }>('SELECT close FROM prices WHERE data_source = ? AND symbol = ? AND date >= ? ORDER BY date', r.data_source, r.symbol, from).map(
          (p) => p.close
        )
      }))
    );
  })
  .post('/watchlist', async (c) => {
    const u = c.get('user');
    const b = await jsonBody(c);
    const ds = b.dataSource || 'YAHOO';
    const symbols: string[] = (Array.isArray(b.symbols) ? b.symbols : [b.symbol]).map((s: string) => String(s ?? '').trim()).filter(Boolean);
    if (!symbols.length) return bad(c, 'Enter a symbol');
    const max = get<{ m: number | null }>('SELECT MAX(sort) AS m FROM watchlist WHERE user_id = ?', u.id)?.m ?? 0;
    let i = 1;
    for (const raw of symbols) {
      const sym = ds === 'YAHOO' ? raw.toUpperCase() : raw;
      await ensureAsset(ds, sym);
      run('INSERT OR IGNORE INTO watchlist(user_id, data_source, symbol, sort, added_at) VALUES (?, ?, ?, ?, ?)', u.id, ds, sym, max + i++, new Date().toISOString());
    }
    scheduleSync();
    return c.json({ ok: true });
  })
  .put('/watchlist/order', async (c) => {
    const u = c.get('user');
    const keys: string[] = (await jsonBody(c)).keys ?? [];
    tx(() => keys.forEach((k, i) => {
      const [ds, ...rest] = k.split(':');
      run('UPDATE watchlist SET sort = ? WHERE user_id = ? AND data_source = ? AND symbol = ?', i, u.id, ds, rest.join(':'));
    }));
    return c.json({ ok: true });
  })
  .delete('/watchlist/:ds/:symbol', (c) => {
    run('DELETE FROM watchlist WHERE user_id = ? AND data_source = ? AND symbol = ?', c.get('user').id, c.req.param('ds'), c.req.param('symbol'));
    return c.json({ ok: true });
  })
  .post('/sync', async (c) => {
    const r = await syncPrices({ force: true });
    return c.json(r);
  });
