import { describe, expect, it } from 'vitest';
import { toGhostfolio } from '../server/exporter';
import { toTimestamp } from '../shared/engine/dates';
import { parseGhostfolioJson } from '../server/importer';

const act = (o: any) => ({ id: 'a-' + Math.random().toString(36).slice(2, 12), account_id: 'acc', type: 'BUY', data_source: 'YAHOO', symbol: 'VOO', date: '2024-09-01', time: null, quantity: 1, unit_price: 100, fee: 0, currency: 'USD', fx_rate: null, comment: null, lot_selection: null, ...o });
const run = (activities: any[], extra: any = {}) =>
  toGhostfolio({
    accounts: [{ id: 'acc', name: 'Broker', currency: 'USD', platform_id: 'p1', is_excluded: 0, comment: null, cost_basis_method: 'FIFO', cash_mode: 'BALANCES' }],
    balances: () => [],
    platforms: [{ id: 'p1', name: 'My Broker', url: null }],
    tags: [],
    activities,
    washSales: [],
    tagsOf: () => [],
    manualAssets: [],
    prices: () => [],
    splits: () => [],
    baseCurrency: 'USD',
    timeZone: 'America/Chicago',
    ...extra
  });

describe('export to Ghostfolio', () => {
  it('keeps the calendar day in every zone', () => {
    expect(toTimestamp('2024-03-06', null, 'America/Chicago')).toBe('2024-03-06T06:00:00.000Z');
    expect(toTimestamp('2024-07-06', null, 'America/Chicago')).toBe('2024-07-06T05:00:00.000Z');
    expect(toTimestamp('2024-03-06', null, 'Asia/Tokyo')).toBe('2024-03-06T00:00:00.000Z');
    expect(toTimestamp('2026-11-23', '10:38', 'America/Chicago')).toBe('2026-11-23T16:38:00.000Z');
  });
  it('leaves out what Ghostfolio would refuse', () => {
    const r = run([act({ type: 'INTEREST', data_source: null, symbol: null, comment: 'T-Bill' }), act({ type: 'INTEREST', data_source: null, symbol: null })]);
    expect(r.platforms).toEqual([]);
    expect(r.accounts[0].platformId).toBeNull();
    expect(r.activities.map((a) => [a.dataSource, a.symbol])).toEqual([[undefined, 'T-Bill'], [undefined, 'Interest']]);
  });
  it('gives manual assets a symbol Ghostfolio accepts', () => {
    const r = run([act({ data_source: 'MANUAL', symbol: 'HOUSE' })], { manualAssets: [{ symbol: 'HOUSE', name: 'House', currency: 'USD', asset_class: null, asset_sub_class: null, comment: null }] });
    expect(r.activities[0].symbol).toBe('GF_HOUSE');
    expect(r.assetProfiles[0].symbol).toBe('GF_HOUSE');
  });
  it('exports trades before a split in today’s shares, crypto and share-less payouts the Ghostfolio way', () => {
    const r = run(
      [act({ symbol: 'SCHG', quantity: 0.5, unit_price: 100 }), act({ symbol: 'SCHG', date: '2024-10-11', quantity: 2, unit_price: 25 }), act({ symbol: 'ETH-USD' }), act({ type: 'DIVIDEND', quantity: 0, unit_price: 12.34 })],
      { splits: (_: string, s: string) => (s === 'SCHG' ? [{ date: '2024-10-11', ratio: 4 }] : []) }
    );
    expect(r.activities.map((a) => [a.symbol, a.quantity, a.unitPrice])).toEqual([['SCHG', 2, 25], ['SCHG', 2, 25], ['ETHUSD', 1, 100], ['VOO', 1, 12.34]]);
  });
  it('only uses fields and values Ghostfolio 3.86 accepts', () => {
    // From its CreateOrderDto, CreateAccountWithBalancesDto and CreatePlatformDto, which refuse unknown fields.
    const r = run(
      [act({}), act({ type: 'SELL', fee: 0.11 }), act({ type: 'DIVIDEND', quantity: 0, unit_price: 5 }), act({ type: 'INTEREST', data_source: null, symbol: null }), act({ type: 'FEE', data_source: null, symbol: null }), act({ type: 'DEPOSIT', data_source: null, symbol: null })],
      { platforms: [{ id: 'p1', name: 'My Broker', url: 'https://broker.example' }] }
    );
    const order = ['accountId', 'comment', 'currency', 'dataSource', 'date', 'fee', 'quantity', 'symbol', 'tags', 'type', 'unitPrice'];
    expect(r.activities).toHaveLength(5);
    for (const { id, ...a } of r.activities) {
      expect(Object.keys(a).filter((k) => !order.includes(k))).toEqual([]);
      expect(['BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'FEE', 'LIABILITY']).toContain(a.type);
      expect(a.symbol).toBeTruthy();
      expect(Math.min(a.quantity, a.unitPrice, a.fee)).toBeGreaterThanOrEqual(0);
      expect(r.accounts.map((x) => x.id)).toContain(a.accountId);
    }
    expect(Object.keys(r.accounts[0]).sort()).toEqual(['balances', 'comment', 'currency', 'id', 'isExcluded', 'name', 'platformId']);
    expect(r.platforms).toEqual([{ id: 'p1', name: 'My Broker', url: 'https://broker.example' }]);
    expect(r.accounts[0].platformId).toBe('p1');
  });
  it('comes back into TradeLantern unchanged', () => {
    const acts = [
      act({ symbol: 'SCHG', quantity: 0.5, time: '09:30' }),
      act({ symbol: 'ETH-USD' }),
      act({ type: 'DIVIDEND', quantity: 0, unit_price: 12.34 }),
      act({ type: 'INTEREST', data_source: null, symbol: null, comment: 'T-Bill' }),
      act({ data_source: 'MANUAL', symbol: 'HOUSE' })
    ];
    const file = JSON.parse(JSON.stringify(run(acts, { splits: () => [{ date: '2024-10-11', ratio: 4 }], manualAssets: [{ symbol: 'HOUSE', name: 'House', currency: 'USD' }] })));
    for (const timeZone of ['America/Chicago', 'Asia/Tokyo']) {
      const plan = parseGhostfolioJson(file, { timeZone });
      expect(plan.rows.map((r) => [r.dataSource, r.symbol, r.date, r.time, r.quantity, r.unitPrice])).toEqual(acts.map((a) => [a.data_source, a.symbol, a.date, a.time, a.quantity, a.unit_price]));
      expect(plan.manualAssets[0]).toMatchObject({ symbol: 'HOUSE', name: 'House' });
      expect(plan.accounts[0].platform).toBe('My Broker');
    }
  });
});

it('carries wash-sale adjustments through export and import', () => {
  const out = run([act({})], { washSales: [{ id: 'w', account_id: 'acc', data_source: 'YAHOO', symbol: 'VOO', date: '2024-09-05', amount: 12.5 }] });
  expect(parseGhostfolioJson(out, { timeZone: 'America/Chicago' }).washSales).toEqual([
    { accountRef: 'acc', dataSource: 'YAHOO', symbol: 'VOO', date: '2024-09-05', amount: 12.5 }
  ]);
});
