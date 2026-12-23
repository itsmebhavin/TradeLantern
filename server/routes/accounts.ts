import { Hono } from 'hono';
import { z } from 'zod';
import { all, bumpDataVersion, get, run, tx } from '../db';
import { newId } from '../crypto';
import type { AppEnv } from '../auth';
import { isIsoDate } from '../../shared/engine/dates';
import { bad, jsonBody } from './util';
import { scheduleSync } from '../prices';

const accountBody = z.object({
  name: z.string().trim().min(1).max(100),
  currency: z.string().trim().length(3).transform((s) => s.toUpperCase()),
  platformId: z.string().nullable().optional(),
  platformName: z.string().trim().max(100).nullable().optional(),
  costBasisMethod: z.enum(['FIFO', 'LIFO', 'HIFO', 'AVERAGE', 'SPECIFIC']).default('FIFO'),
  cashMode: z.enum(['BALANCES', 'LEDGER']).default('BALANCES'),
  isExcluded: z.boolean().default(false),
  comment: z.string().max(1000).nullable().optional()
});

function platformFor(userId: string, platformId?: string | null, platformName?: string | null): string | null {
  if (platformId && get('SELECT 1 FROM platforms WHERE id = ? AND user_id = ?', platformId, userId)) return platformId;
  if (platformName) {
    const existing = get<{ id: string }>('SELECT id FROM platforms WHERE user_id = ? AND name = ? COLLATE NOCASE', userId, platformName);
    if (existing) return existing.id;
    const id = newId();
    run('INSERT INTO platforms(id, user_id, name) VALUES (?, ?, ?)', id, userId, platformName);
    return id;
  }
  return null;
}

export const accountRoutes = new Hono<AppEnv>()
  .get('/', (c) => {
    const u = c.get('user');
    const accounts = all(
      `SELECT a.*, p.name AS platform_name,
        (SELECT COUNT(*) FROM activities x WHERE x.account_id = a.id) AS activity_count
       FROM accounts a LEFT JOIN platforms p ON p.id = a.platform_id WHERE a.user_id = ? ORDER BY a.name`,
      u.id
    ).map((a) => ({
      id: a.id,
      name: a.name,
      currency: a.currency,
      platformId: a.platform_id,
      platformName: a.platform_name,
      costBasisMethod: a.cost_basis_method,
      cashMode: a.cash_mode,
      isExcluded: !!a.is_excluded,
      comment: a.comment,
      activityCount: a.activity_count,
      balances: all('SELECT id, date, value, comment FROM account_balances WHERE account_id = ? ORDER BY date DESC', a.id)
    }));
    const platforms = all('SELECT id, name, url FROM platforms WHERE user_id = ? ORDER BY name', u.id);
    return c.json({ accounts, platforms });
  })
  .post('/', async (c) => {
    const u = c.get('user');
    const b = accountBody.safeParse(await jsonBody(c));
    if (!b.success) return bad(c, b.error.issues[0].message);
    const id = newId();
    tx(() => {
      run(
        `INSERT INTO accounts(id, user_id, name, currency, platform_id, cost_basis_method, cash_mode, is_excluded, comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        u.id,
        b.data.name,
        b.data.currency,
        platformFor(u.id, b.data.platformId, b.data.platformName),
        b.data.costBasisMethod,
        b.data.cashMode,
        b.data.isExcluded ? 1 : 0,
        b.data.comment ?? null,
        new Date().toISOString()
      );
      bumpDataVersion(u.id);
    });
    scheduleSync();
    return c.json({ id });
  })
  .put('/:id', async (c) => {
    const u = c.get('user');
    const id = c.req.param('id');
    if (!get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', id, u.id)) return bad(c, 'Account not found', 404);
    const b = accountBody.safeParse(await jsonBody(c));
    if (!b.success) return bad(c, b.error.issues[0].message);
    tx(() => {
      run(
        `UPDATE accounts SET name = ?, currency = ?, platform_id = ?, cost_basis_method = ?, cash_mode = ?, is_excluded = ?, comment = ?
         WHERE id = ? AND user_id = ?`,
        b.data.name,
        b.data.currency,
        platformFor(u.id, b.data.platformId, b.data.platformName),
        b.data.costBasisMethod,
        b.data.cashMode,
        b.data.isExcluded ? 1 : 0,
        b.data.comment ?? null,
        id,
        u.id
      );
      bumpDataVersion(u.id);
    });
    scheduleSync();
    return c.json({ ok: true });
  })
  .delete('/:id', (c) => {
    const u = c.get('user');
    const id = c.req.param('id');
    const r = tx(() => {
      const res = run('DELETE FROM accounts WHERE id = ? AND user_id = ?', id, u.id);
      if (res.changes && u.settings.defaultAccount === id) run('UPDATE users SET settings = ? WHERE id = ?', JSON.stringify({ ...u.settings, defaultAccount: null }), u.id);
      bumpDataVersion(u.id);
      return res;
    });
    if (!r.changes) return bad(c, 'Account not found', 404);
    return c.json({ ok: true });
  })
  .post('/:id/balances', async (c) => {
    const u = c.get('user');
    const id = c.req.param('id');
    if (!get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', id, u.id)) return bad(c, 'Account not found', 404);
    const b = await jsonBody(c);
    if (!isIsoDate(b.date) || !Number.isFinite(Number(b.value))) return bad(c, 'A date and a number are needed');
    tx(() => {
      run(
        `INSERT INTO account_balances(id, account_id, date, value, comment) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account_id, date) DO UPDATE SET value = excluded.value, comment = excluded.comment`,
        newId(),
        id,
        b.date,
        Number(b.value),
        b.comment ?? null
      );
      bumpDataVersion(u.id);
    });
    return c.json({ ok: true });
  })
  .delete('/:id/balances/:bid', (c) => {
    const u = c.get('user');
    const id = c.req.param('id');
    if (!get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', id, u.id)) return bad(c, 'Account not found', 404);
    tx(() => {
      run('DELETE FROM account_balances WHERE id = ? AND account_id = ?', c.req.param('bid'), id);
      bumpDataVersion(u.id);
    });
    return c.json({ ok: true });
  })
  .get('/tags', (c) => c.json(all('SELECT id, name FROM tags WHERE user_id = ? ORDER BY name', c.get('user').id)))
  .post('/tags', async (c) => {
    const u = c.get('user');
    const name = String((await jsonBody(c)).name ?? '').trim();
    if (!name) return bad(c, 'Name the tag');
    const existing = get<{ id: string }>('SELECT id FROM tags WHERE user_id = ? AND name = ?', u.id, name);
    if (existing) return c.json(existing);
    const id = newId();
    run('INSERT INTO tags(id, user_id, name) VALUES (?, ?, ?)', id, u.id, name);
    return c.json({ id, name });
  })
  .delete('/tags/:id', (c) => {
    const u = c.get('user');
    tx(() => {
      run('DELETE FROM tags WHERE id = ? AND user_id = ?', c.req.param('id'), u.id);
      bumpDataVersion(u.id);
    });
    return c.json({ ok: true });
  });
