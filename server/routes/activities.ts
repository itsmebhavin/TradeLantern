import { Hono } from 'hono';
import { z } from 'zod';
import { all, bumpDataVersion, get, run, tx } from '../db';
import { newId } from '../crypto';
import type { AppEnv, AuthUser } from '../auth';
import { ACTIVITY_TYPES, calculate, isIsoDate, newestFirst, type EngineActivity } from '../../shared/engine';
import { normalizeCurrency } from '../../shared/settings';
import { bad, toCsv, jsonBody } from './util';
import { ensureAsset } from '../market';
import { scheduleSync } from '../prices';
import { activityRowToEngine, buildContext } from '../portfolio';

const activityBody = z.object({
  accountId: z.string().min(1, 'Choose an account'),
  type: z.enum(ACTIVITY_TYPES as [string, ...string[]]),
  dataSource: z.string().nullable().optional(),
  symbol: z.string().trim().max(64).nullable().optional(),
  date: z.string().refine(isIsoDate, 'Use a date like 2025-03-31'),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  quantity: z.number().min(0).default(0),
  unitPrice: z.number().min(0).default(0),
  fee: z.number().min(0).default(0),
  currency: z.string().min(3).max(3),
  fxRate: z.number().positive().nullable().optional(),
  comment: z.string().max(2000).nullable().optional(),
  lotSelection: z
    .array(z.object({ lotId: z.string(), quantity: z.number().positive() }))
    .nullable()
    .optional(),
  tags: z.array(z.string()).optional(),
  isDraft: z.boolean().optional(),
  /** Save a sell even when it is larger than the position. */
  force: z.boolean().optional(),
  /** New dividends only: also add the buy of the shares it paid for. */
  reinvested: z.boolean().optional()
});
type ActivityBody = z.infer<typeof activityBody>;

function nextSeq(): number {
  return (get<{ m: number | null }>('SELECT MAX(seq) AS m FROM activities')?.m ?? 0) + 1;
}

function validate(u: AuthUser, b: ActivityBody): string | null {
  if (!get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', b.accountId, u.id)) return 'Account not found';
  const needsSymbol = ['BUY', 'SELL', 'LIABILITY'].includes(b.type);
  if (needsSymbol && !b.symbol) return 'Choose a symbol';
  if ((b.type === 'BUY' || b.type === 'SELL') && !(b.quantity > 0)) return 'Quantity must be more than 0';
  if (['DIVIDEND', 'INTEREST', 'DEPOSIT', 'WITHDRAWAL', 'LIABILITY'].includes(b.type) && !(b.unitPrice > 0)) return 'Enter an amount';
  if (b.reinvested) {
    if (b.type !== 'DIVIDEND') return 'Only a dividend can be reinvested';
    if (!b.symbol) return 'Choose a symbol';
    if (!(b.quantity > 0)) return 'Enter the shares you received';
    if (b.fee >= b.quantity * b.unitPrice) return 'The tax withheld must be less than the dividend';
  }
  if (b.type === 'FEE' && !(b.fee > 0) && !(b.unitPrice > 0)) return 'Enter the fee';
  if (b.date > new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)) return 'The date is in the future';
  if (b.symbol && b.dataSource === 'MANUAL' && !get("SELECT 1 FROM assets WHERE data_source = 'MANUAL' AND symbol = ? AND (user_id = ? OR user_id IS NULL)", b.symbol, u.id))
    return 'Unknown manual asset';
  return null;
}

/** Runs the account's lots with the proposed activity and reports what a sell would realize. */
function previewSell(u: AuthUser, b: ActivityBody, excludeId: string | null) {
  const key = `${b.dataSource ?? 'YAHOO'}:${b.symbol}`;
  const ctx = buildContext(u, { accounts: [b.accountId], symbols: [key] });
  const acts = ctx.input.activities.filter((a) => a.id !== excludeId);
  const id = '__preview__';
  const { currency, divisor } = normalizeCurrency(b.currency);
  const proposed: EngineActivity = {
    id,
    accountId: b.accountId,
    type: b.type as EngineActivity['type'],
    assetKey: key,
    date: b.date,
    order: Number.MAX_SAFE_INTEGER,
    quantity: b.quantity,
    unitPrice: b.unitPrice / divisor,
    fee: b.fee / divisor,
    currency,
    fxRate: b.fxRate ?? null,
    lotSelection: b.lotSelection ?? null
  };
  // Lots open just before the sell.
  const before = calculate({ ...ctx.input, activities: acts.filter((a) => a.date <= b.date), endDate: b.date, checkpoints: [] });
  const after = calculate({ ...ctx.input, activities: [...acts, proposed], endDate: b.date, checkpoints: [] });
  const ev = after.realized.find((r) => r.activityId === id) ?? null;
  const held = before.holdings.find((h) => h.assetKey === key);
  const laterOversell = after.warnings.filter((w) => w.code === 'OVERSELL' && w.activityId !== id);
  return {
    method: ctx.input.accounts[0]?.costBasisMethod,
    heldBefore: held?.quantity ?? 0,
    lots: newestFirst(held?.lots ?? []),
    realized: ev,
    oversell: after.warnings.some((w) => w.code === 'OVERSELL' && w.activityId === id),
    breaksLaterSells: laterOversell.map((w) => w.message),
    baseCurrency: ctx.input.baseCurrency
  };
}

const COLUMNS = ['account_id', 'type', 'data_source', 'symbol', 'date', 'time', 'quantity', 'unit_price', 'fee', 'currency', 'fx_rate', 'comment', 'lot_selection', 'is_draft'];

/** The values for COLUMNS, in the same order. */
function columnValues(b: ActivityBody) {
  return [
    b.accountId,
    b.type,
    b.dataSource ?? null,
    b.symbol ?? null,
    b.date,
    b.time ?? null,
    b.quantity,
    b.unitPrice,
    b.fee,
    b.currency,
    b.fxRate ?? null,
    b.comment ?? null,
    b.lotSelection?.length ? JSON.stringify(b.lotSelection) : null,
    b.isDraft ? 1 : 0
  ];
}

function addTags(userId: string, activityId: string, tags: string[] = []) {
  for (const t of tags) {
    if (get('SELECT 1 FROM tags WHERE id = ? AND user_id = ?', t, userId)) run('INSERT OR IGNORE INTO activity_tags(activity_id, tag_id) VALUES (?, ?)', activityId, t);
  }
}

function insertActivity(userId: string, id: string, b: ActivityBody) {
  const now = new Date().toISOString();
  run(
    `INSERT INTO activities(id, user_id, ${COLUMNS.join(', ')}, seq, created_at, updated_at) VALUES (?, ?, ${COLUMNS.map(() => '?').join(', ')}, ?, ?, ?)`,
    id,
    userId,
    ...columnValues(b),
    nextSeq(),
    now,
    now
  );
  addTags(userId, id, b.tags);
}

function updateActivity(userId: string, id: string, b: ActivityBody) {
  const r = run(
    `UPDATE activities SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND user_id = ?`,
    ...columnValues(b),
    new Date().toISOString(),
    id,
    userId
  );
  if (!r.changes) throw Object.assign(new Error('Activity not found'), { status: 404 });
  run('DELETE FROM activity_tags WHERE activity_id = ?', id);
  addTags(userId, id, b.tags);
}

/** The purchase made with a reinvested dividend: the same shares, paid for with what was left after tax. */
function reinvestedBuy(dividend: ActivityBody): ActivityBody {
  return { ...dividend, type: 'BUY', unitPrice: dividend.unitPrice - dividend.fee / dividend.quantity, fee: 0, comment: dividend.comment || 'Reinvested dividend' };
}

async function write(u: AuthUser, b: ActivityBody, id: string | null): Promise<{ id: string } | { error: string; status: 400 | 404 | 409 }> {
  const err = validate(u, b);
  if (err) return { error: err, status: 400 };
  const { currency, divisor } = normalizeCurrency(b.currency);
  const ds = b.symbol ? (b.dataSource || 'YAHOO') : null;
  const symbol = b.symbol ? (ds === 'YAHOO' ? b.symbol.toUpperCase() : b.symbol) : null;
  if (b.type === 'SELL' && !b.force) {
    const p = previewSell(u, { ...b, dataSource: ds, symbol }, id);
    if (p.oversell) return { error: `You hold ${+p.heldBefore.toFixed(8)} in this account on that date, less than you are selling.`, status: 409 };
  }
  if (ds && symbol) await ensureAsset(ds, symbol, { currency, userId: u.id });
  const row = { ...b, dataSource: ds, symbol, currency, unitPrice: b.unitPrice / divisor, fee: b.fee / divisor };
  const activityId = id ?? newId();
  tx(() => {
    if (id) updateActivity(u.id, id, row);
    else {
      insertActivity(u.id, activityId, row);
      if (b.reinvested) insertActivity(u.id, newId(), reinvestedBuy(row));
    }
    bumpDataVersion(u.id);
  });
  scheduleSync();
  return { id: activityId };
}

function listQuery(u: AuthUser, q: Record<string, string | undefined>) {
  const where = ['x.user_id = ?'];
  const params: any[] = [u.id];
  if (q.account) {
    where.push('x.account_id = ?');
    params.push(q.account);
  }
  if (q.type) {
    const types = q.type.split(',');
    where.push(`x.type IN (${types.map(() => '?').join(',')})`);
    params.push(...types);
  }
  if (q.symbol) {
    const [ds, ...rest] = q.symbol.split(':');
    where.push('x.data_source = ? AND x.symbol = ?');
    params.push(ds, rest.join(':'));
  }
  if (q.tag) {
    where.push('x.id IN (SELECT activity_id FROM activity_tags WHERE tag_id = ?)');
    params.push(q.tag);
  }
  if (q.from) {
    where.push('x.date >= ?');
    params.push(q.from);
  }
  if (q.to) {
    where.push('x.date <= ?');
    params.push(q.to);
  }
  if (q.q) {
    where.push('(x.symbol LIKE ? OR x.comment LIKE ? OR s.name LIKE ?)');
    const like = `%${q.q}%`;
    params.push(like, like, like);
  }
  return { where: where.join(' AND '), params };
}

export const activityRoutes = new Hono<AppEnv>()
  .get('/', (c) => {
    const u = c.get('user');
    const q = c.req.query();
    const { where, params } = listQuery(u, q);
    const limit = Math.min(500, Number(q.limit ?? 100));
    const offset = Math.max(0, Number(q.offset ?? 0));
    const total = get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM activities x LEFT JOIN assets s ON s.data_source = x.data_source AND s.symbol = x.symbol WHERE ${where}`,
      ...params
    )!.n;
    const rows = all(
      `SELECT x.*, s.name AS asset_name, a.name AS account_name,
        (SELECT GROUP_CONCAT(tag_id) FROM activity_tags WHERE activity_id = x.id) AS tag_ids
       FROM activities x
       LEFT JOIN assets s ON s.data_source = x.data_source AND s.symbol = x.symbol
       LEFT JOIN accounts a ON a.id = x.account_id
       WHERE ${where} ORDER BY x.date DESC, COALESCE(x.time, '') DESC, x.seq DESC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset
    );
    return c.json({ total, items: rows.map(toApi) });
  })
  .get('/export.csv', (c) => {
    const u = c.get('user');
    const { where, params } = listQuery(u, c.req.query());
    const rows = all(
      `SELECT x.*, a.name AS account_name FROM activities x LEFT JOIN accounts a ON a.id = x.account_id
       LEFT JOIN assets s ON s.data_source = x.data_source AND s.symbol = x.symbol WHERE ${where} ORDER BY x.date, x.seq`,
      ...params
    );
    const csv = toCsv(
      ['Date', 'Time', 'Type', 'Symbol', 'DataSource', 'Quantity', 'UnitPrice', 'Fee', 'Currency', 'FxRate', 'Account', 'Comment'],
      rows.map((r) => [r.date, r.time, r.type, r.symbol, r.data_source, r.quantity, r.unit_price, r.fee, r.currency, r.fx_rate, r.account_name, r.comment])
    );
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="activities.csv"' });
  })
  .post('/preview', async (c) => {
    const u = c.get('user');
    const raw = await jsonBody(c);
    const b = activityBody.safeParse(raw);
    if (!b.success) return bad(c, b.error.issues[0].message);
    if (b.data.type !== 'SELL' || !b.data.symbol) return c.json({ realized: null });
    if (!get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', b.data.accountId, u.id)) return bad(c, 'Account not found', 404);
    return c.json(previewSell(u, { ...b.data, dataSource: b.data.dataSource || 'YAHOO' }, raw.id ?? null));
  })
  .post('/', async (c) => {
    const b = activityBody.safeParse(await jsonBody(c));
    if (!b.success) return bad(c, b.error.issues[0].message);
    const r = await write(c.get('user'), b.data, null);
    if ('error' in r) return bad(c, r.error, r.status);
    return c.json(r);
  })
  .put('/:id', async (c) => {
    const b = activityBody.safeParse(await jsonBody(c));
    if (!b.success) return bad(c, b.error.issues[0].message);
    try {
      const r = await write(c.get('user'), b.data, c.req.param('id'));
      if ('error' in r) return bad(c, r.error, r.status);
      return c.json(r);
    } catch (e: any) {
      return bad(c, e.message, e.status ?? 400);
    }
  })
  .post('/delete', async (c) => {
    const u = c.get('user');
    const ids: string[] = (await jsonBody(c)).ids ?? [];
    if (!ids.length) return bad(c, 'Nothing selected');
    const n = tx(() => {
      let count = 0;
      for (const id of ids) count += Number(run('DELETE FROM activities WHERE id = ? AND user_id = ?', id, u.id).changes);
      bumpDataVersion(u.id);
      return count;
    });
    return c.json({ deleted: n });
  })
  .get('/:id', (c) => {
    const u = c.get('user');
    const r = get(
      `SELECT x.*, s.name AS asset_name, a.name AS account_name, (SELECT GROUP_CONCAT(tag_id) FROM activity_tags WHERE activity_id = x.id) AS tag_ids
       FROM activities x LEFT JOIN assets s ON s.data_source = x.data_source AND s.symbol = x.symbol
       LEFT JOIN accounts a ON a.id = x.account_id WHERE x.id = ? AND x.user_id = ?`,
      c.req.param('id'),
      u.id
    );
    if (!r) return bad(c, 'Not found', 404);
    return c.json(toApi(r));
  });

export function toApi(r: any) {
  const e = activityRowToEngine(r);
  return {
    id: r.id,
    accountId: r.account_id,
    accountName: r.account_name ?? null,
    type: r.type,
    dataSource: r.data_source,
    symbol: r.symbol,
    assetName: r.asset_name ?? null,
    date: r.date,
    time: r.time,
    quantity: r.quantity,
    unitPrice: r.unit_price,
    fee: r.fee,
    currency: r.currency,
    fxRate: r.fx_rate,
    comment: r.comment,
    lotSelection: e.lotSelection,
    isDraft: !!r.is_draft,
    tags: r.tag_ids ? String(r.tag_ids).split(',') : [],
    value: r.quantity > 0 ? r.quantity * r.unit_price : r.unit_price
  };
}
