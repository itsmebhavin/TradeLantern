// Wash-sale adjustments: losses a broker did not allow, moved into the cost of the shares still held.

import { Hono } from 'hono';
import { z } from 'zod';
import { bumpDataVersion, get, run, tx } from '../db';
import { newId } from '../crypto';
import type { AppEnv } from '../auth';
import { compute } from '../portfolio';
import { isIsoDate, todayIn } from '../../shared/engine/dates';
import { bad, jsonBody } from './util';

const body = z.object({
  accountId: z.string(),
  dataSource: z.string(),
  symbol: z.string(),
  date: z.string().refine(isIsoDate, 'Choose a date'),
  amount: z.number().positive('Enter an amount above 0').max(1e12)
});

export const washSaleRoutes = new Hono<AppEnv>()
  .post('/', async (c) => {
    const u = c.get('user');
    const b = body.safeParse(await jsonBody(c));
    if (!b.success) return bad(c, b.error.issues[0].message);
    const { accountId, dataSource, symbol, date, amount } = b.data;
    if (!get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', accountId, u.id)) return bad(c, 'Account not found', 404);
    if (date > todayIn(u.settings.timeZone)) return bad(c, 'The date is in the future');
    const lots = compute(u, { accounts: [accountId] }).result.holdings.find((h) => h.assetKey === `${dataSource}:${symbol}`)?.lots ?? [];
    if (!lots.some((l) => l.date <= date)) return bad(c, 'None of the shares you hold in that account were bought by that date');
    const id = newId();
    tx(() => {
      run(
        'INSERT INTO wash_sales(id, user_id, account_id, data_source, symbol, date, amount) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id,
        u.id,
        accountId,
        dataSource,
        symbol,
        date,
        amount
      );
      bumpDataVersion(u.id);
    });
    return c.json({ id });
  })
  .delete('/:id', (c) => {
    const u = c.get('user');
    const r = tx(() => {
      const res = run('DELETE FROM wash_sales WHERE id = ? AND user_id = ?', c.req.param('id'), u.id);
      bumpDataVersion(u.id);
      return res;
    });
    return r.changes ? c.json({ ok: true }) : bad(c, 'Adjustment not found', 404);
  });
