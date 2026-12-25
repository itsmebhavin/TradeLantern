import { Hono } from 'hono';
import { all, bumpDataVersion, get, run, tx } from '../db';
import { newId } from '../crypto';
import type { AppEnv } from '../auth';
import { allocation, chart, dividends, performance, realizedReport, summary, xray } from '../portfolio';
import { health, priceAsAmountDividends } from '../health';
import { ensureAsset } from '../market';
import { scheduleSync } from '../prices';
import { bad, filtersFrom, toCsv, jsonBody } from './util';

export const portfolioRoutes = new Hono<AppEnv>()
  .get('/summary', (c) => c.json(summary(c.get('user'), filtersFrom(c), c.req.query('range') ?? 'MAX')))
  .get('/chart', (c) => {
    const u = c.get('user');
    const b = c.req.query('benchmarks');
    const benchmarks = b === undefined ? u.settings.benchmarks : b.split(',').filter(Boolean);
    return c.json(chart(u, filtersFrom(c), c.req.query('range') ?? '1Y', benchmarks.slice(0, 4)));
  })
  .get('/performance', (c) => c.json(performance(c.get('user'), filtersFrom(c), c.req.query('range') ?? 'YTD')))
  .get('/allocation', (c) => c.json(allocation(c.get('user'), filtersFrom(c))))
  .get('/xray', (c) => c.json(xray(c.get('user'), filtersFrom(c))))
  .get('/dividends', (c) => c.json(dividends(c.get('user'), filtersFrom(c))))
  .get('/realized', (c) => c.json(realizedReport(c.get('user'), filtersFrom(c), c.req.query('year') || null)))
  .get('/realized.csv', (c) => {
    const r = realizedReport(c.get('user'), filtersFrom(c), c.req.query('year') || null);
    const csv = toCsv(
      ['Account', 'Symbol', 'Name', 'Quantity', 'Date acquired', 'Date sold', 'Proceeds', 'Cost basis', 'Gain', 'Term', 'Method', `Currency`],
      r.rows.map((x) => [x.account, x.symbol, x.name, x.quantity, x.acquired, x.sold, x.proceeds.toFixed(2), x.cost.toFixed(2), x.gain.toFixed(2), x.term === 'LONG' ? 'Long' : 'Short', x.method, r.baseCurrency])
    );
    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="realized-gains-${c.req.query('year') || 'all'}.csv"`
    });
  })
  .get('/health', (c) => c.json(health(c.get('user'))))
  .post('/health/dismiss', async (c) => {
    const id = String((await jsonBody(c)).id ?? '');
    if (!id) return bad(c, 'Missing id');
    run('INSERT OR IGNORE INTO dismissed(user_id, key) VALUES (?, ?)', c.get('user').id, id);
    return c.json({ ok: true });
  })
  .post('/health/fix', async (c) => {
    const u = c.get('user');
    const { action, payload } = await jsonBody(c);
    if (action === 'unadjustSplit') {
      const { dataSource, symbol, date } = payload;
      const item = health(u).find((h) => h.kind === 'SPLIT_ALREADY_ADJUSTED' && h.id === `split:${dataSource}:${symbol}:${date}`);
      if (!item?.activityIds?.length) return bad(c, 'Nothing to fix');
      const splits = all<{ date: string; ratio: number }>('SELECT date, ratio FROM splits WHERE data_source = ? AND symbol = ?', dataSource, symbol);
      tx(() => {
        for (const id of item.activityIds!) {
          const a = get<{ date: string }>('SELECT date FROM activities WHERE id = ? AND user_id = ?', id, u.id);
          if (!a) continue;
          const f = splits.filter((s) => s.date > a.date).reduce((x, s) => x * s.ratio, 1);
          run('UPDATE activities SET unit_price = unit_price * ?, quantity = quantity / ?, updated_at = ? WHERE id = ? AND user_id = ?', f, f, new Date().toISOString(), id, u.id);
        }
        bumpDataVersion(u.id);
      });
      return c.json({ fixed: item.activityIds.length });
    }
    if (action === 'dividendPriceAsAmount') {
      const d = priceAsAmountDividends(u.id).find((x) => x.id === payload?.id);
      if (!d) return bad(c, 'Nothing to fix');
      const fee = get<{ fee: number }>('SELECT fee FROM activities WHERE id = ?', d.id)!.fee;
      const now = new Date().toISOString();
      tx(() => {
        // The amount typed was the price: shares × price is the dividend, and the buy paid that price less tax per share.
        run('UPDATE activities SET unit_price = ?, updated_at = ? WHERE id = ? AND user_id = ?', d.amount, now, d.id, u.id);
        if (d.buyId) run('UPDATE activities SET unit_price = ?, updated_at = ? WHERE id = ? AND user_id = ?', d.amount - fee / d.quantity, now, d.buyId, u.id);
        bumpDataVersion(u.id);
      });
      return c.json({ fixed: d.buyId ? 2 : 1 });
    }
    if (action === 'addDividends') {
      const { dataSource, symbol, currency } = payload;
      const payments: { date: string; unitPrice: number }[] = Array.isArray(payload.payments) ? payload.payments : [];
      let added = 0;
      tx(() => {
        for (const { date, unitPrice } of payments) {
        // Book it in each account that held shares on the ex-date.
        const accounts = all<{ id: string }>(
          "SELECT DISTINCT account_id AS id FROM activities WHERE user_id = ? AND data_source = ? AND symbol = ? AND type = 'BUY' AND date < ?",
          u.id,
          dataSource,
          symbol,
          date
        );
        for (const a of accounts) {
          const q = sharesInAccount(u.id, a.id, dataSource, symbol, date);
          if (q <= 1e-9) continue;
          const now = new Date().toISOString();
          const seq = (get<{ m: number | null }>('SELECT MAX(seq) AS m FROM activities')?.m ?? 0) + 1;
          run(
            `INSERT INTO activities(id, user_id, account_id, type, data_source, symbol, date, quantity, unit_price, fee, currency, comment, seq, created_at, updated_at)
             VALUES (?, ?, ?, 'DIVIDEND', ?, ?, ?, ?, ?, 0, ?, 'Added from data health (ex-date; gross, before tax)', ?, ?, ?)`,
            newId(),
            u.id,
            a.id,
            dataSource,
            symbol,
            date,
            q,
            unitPrice,
            currency,
            seq,
            now,
            now
          );
          added++;
        }
        }
        bumpDataVersion(u.id);
      });
      return c.json({ added });
    }
    if (action === 'renameSymbol') {
      const { dataSource, symbol, newSymbol } = payload;
      const next = String(newSymbol ?? '').trim().toUpperCase();
      if (!next) return bad(c, 'Enter the new symbol');
      await ensureAsset('YAHOO', next);
      tx(() => {
        run('UPDATE activities SET data_source = ?, symbol = ? WHERE user_id = ? AND data_source = ? AND symbol = ?', 'YAHOO', next, u.id, dataSource, symbol);
        run('UPDATE wash_sales SET data_source = ?, symbol = ? WHERE user_id = ? AND data_source = ? AND symbol = ?', 'YAHOO', next, u.id, dataSource, symbol);
        run('UPDATE OR IGNORE watchlist SET data_source = ?, symbol = ? WHERE user_id = ? AND data_source = ? AND symbol = ?', 'YAHOO', next, u.id, dataSource, symbol);
        bumpDataVersion(u.id);
      });
      scheduleSync();
      return c.json({ ok: true });
    }
    return bad(c, 'Unknown fix');
  });

function sharesInAccount(userId: string, accountId: string, ds: string, sym: string, exDate: string): number {
  const acts = all<{ type: string; date: string; quantity: number }>(
    "SELECT type, date, quantity FROM activities WHERE user_id = ? AND account_id = ? AND data_source = ? AND symbol = ? AND type IN ('BUY','SELL') AND date < ? AND is_draft = 0",
    userId,
    accountId,
    ds,
    sym,
    exDate
  );
  const splits = all<{ date: string; ratio: number }>('SELECT date, ratio FROM splits WHERE data_source = ? AND symbol = ? AND date < ?', ds, sym, exDate);
  let q = 0;
  for (const a of acts) q += (a.type === 'BUY' ? 1 : -1) * a.quantity * splits.filter((s) => s.date > a.date).reduce((x, s) => x * s.ratio, 1);
  return Math.max(0, q);
}


