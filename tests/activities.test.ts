import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { AppEnv, AuthUser } from '../server/auth';
import { mergeSettings } from '../shared/settings';

const dividend = {
  accountId: 'a1',
  type: 'DIVIDEND',
  dataSource: 'YAHOO',
  symbol: 'GOOG',
  date: '2025-12-15',
  quantity: 0.5,
  unitPrice: 240,
  fee: 0,
  currency: 'USD'
};

let db: typeof import('../server/db');
let send: (method: string, path: string, body: unknown) => Promise<Response>;
const saved = () => db.all('SELECT type, symbol, date, quantity, unit_price, fee, comment FROM activities ORDER BY seq').map((r) => ({ ...r }));

beforeAll(async () => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'tl-'));
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
  db = await import('../server/db');
  const { activityRoutes } = await import('../server/routes/activities');
  const user: AuthUser = { id: 'u1', username: 'test', isAdmin: false, settings: mergeSettings({}), dataVersion: 1 };
  db.run("INSERT INTO users(id, username, password_hash, created_at) VALUES ('u1', 'test', '', '')");
  db.run("INSERT INTO accounts(id, user_id, name, currency, created_at) VALUES ('a1', 'u1', 'Test', 'USD', '')");
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set('user', user);
    await next();
  });
  app.route('/', activityRoutes);
  send = async (method, path, body) => app.request(path, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
});
beforeEach(() => void db.run('DELETE FROM activities'));
afterAll(() => vi.unstubAllGlobals());

it('saves a cash dividend as one entry', async () => {
  expect((await send('POST', '/', dividend)).status).toBe(200);
  expect(saved()).toMatchObject([{ type: 'DIVIDEND', quantity: 0.5, unit_price: 240 }]);
});

it('saves a reinvested dividend with the buy it paid for', async () => {
  expect((await send('POST', '/', { ...dividend, reinvested: true })).status).toBe(200);
  expect(saved()).toEqual([
    { type: 'DIVIDEND', symbol: 'GOOG', date: '2025-12-15', quantity: 0.5, unit_price: 240, fee: 0, comment: null },
    { type: 'BUY', symbol: 'GOOG', date: '2025-12-15', quantity: 0.5, unit_price: 240, fee: 0, comment: 'Reinvested dividend' }
  ]);
});

it('buys with what is left after tax is withheld', async () => {
  await send('POST', '/', { ...dividend, fee: 20, reinvested: true });
  expect(saved()).toMatchObject([
    { type: 'DIVIDEND', unit_price: 240, fee: 20 },
    { type: 'BUY', unit_price: 200, fee: 0 }
  ]);
});

it('saves nothing when a reinvested dividend is incomplete', async () => {
  for (const missing of [{ quantity: 0 }, { symbol: null }, { fee: 120 }]) {
    expect((await send('POST', '/', { ...dividend, ...missing, reinvested: true })).status).toBe(400);
  }
  expect(saved()).toEqual([]);
});

it('edits an entry in place', async () => {
  const { id } = (await (await send('POST', '/', dividend)).json()) as { id: string };
  expect((await send('PUT', `/${id}`, { ...dividend, unitPrice: 250, comment: 'fixed' })).status).toBe(200);
  expect(saved()).toMatchObject([{ type: 'DIVIDEND', unit_price: 250, comment: 'fixed' }]);
  expect((await send('PUT', '/unknown', dividend)).status).toBe(404);
});
