import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

it('keeps the latest quotes across a restart', async () => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'tl-'));
  const q = { dataSource: 'YAHOO', symbol: 'VOO', price: 633.02, previousClose: 630, change: 3.02, changePct: 0.0048, currency: 'USD', time: Date.now(), source: 'FINNHUB' as const };
  const before = await import('../server/market');
  before.putQuote('YAHOO:VOO', q);
  before.saveQuotes();

  vi.resetModules();
  const after = await import('../server/market');
  expect(after.cachedQuote('YAHOO:VOO')).toBeNull();
  after.restoreQuotes();
  expect(after.cachedQuote('YAHOO:VOO')).toEqual(q);
});

it('does not let a price check replace a newer pre-market trade with the last close', async () => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'tl-'));
  process.env.FINNHUB_API_KEY = 'test';
  vi.resetModules();
  const closedAt = Date.now() - 60_000;
  const fetched = vi.fn(async () => new Response(JSON.stringify({ c: 633, pc: 641, d: -8, dp: -1.2, t: closedAt / 1000 })));
  vi.stubGlobal('fetch', fetched);
  const { getQuotes, putTrade } = await import('../server/market');
  const { applyTrade } = await import('../shared/market');

  const first = (await getQuotes(['YAHOO:VOO']))['YAHOO:VOO'];
  expect(first.price).toBe(633);
  putTrade('YAHOO:VOO', applyTrade(first, 'VOO', { price: 640, time: Date.now() }));
  expect((await getQuotes(['YAHOO:VOO'], 0))['YAHOO:VOO']).toMatchObject({ price: 640, source: 'STREAM' });
  expect(fetched).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});
