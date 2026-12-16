import { describe, expect, it } from 'vitest';
import {
  calculate,
  monthlyReturns,
  newestFirst,
  rangeBaseline,
  summarize,
  xirr,
  type CostBasisMethod,
  type EngineActivity,
  type EngineInput,
  type PricePoint
} from '../shared/engine';

// ---- helpers ---------------------------------------------------------------------------

let seq = 0;
function act(p: Partial<EngineActivity> & Pick<EngineActivity, 'type' | 'date'>): EngineActivity {
  return {
    id: p.id ?? `a${++seq}`,
    accountId: p.accountId ?? 'acc',
    assetKey: p.assetKey === undefined ? 'YAHOO:AAA' : p.assetKey,
    order: p.order ?? seq,
    quantity: p.quantity ?? 0,
    unitPrice: p.unitPrice ?? 0,
    fee: p.fee ?? 0,
    currency: p.currency ?? 'USD',
    fxRate: p.fxRate ?? null,
    lotSelection: p.lotSelection ?? null,
    ...p
  } as EngineActivity;
}

function input(over: Partial<EngineInput> & { method?: CostBasisMethod; cashMode?: 'BALANCES' | 'LEDGER' }): EngineInput {
  return {
    baseCurrency: 'USD',
    accounts: [
      {
        id: 'acc',
        name: 'Broker',
        currency: 'USD',
        costBasisMethod: over.method ?? 'FIFO',
        cashMode: over.cashMode ?? 'BALANCES',
        balances: []
      }
    ],
    assets: {
      'YAHOO:AAA': { key: 'YAHOO:AAA', symbol: 'AAA', dataSource: 'YAHOO', name: 'AAA Inc', currency: 'USD', assetClass: 'EQUITY', assetSubClass: 'STOCK' },
      'YAHOO:EUR1': { key: 'YAHOO:EUR1', symbol: 'EUR1', dataSource: 'YAHOO', name: 'Euro Co', currency: 'EUR', assetClass: 'EQUITY', assetSubClass: 'STOCK' }
    },
    activities: [],
    splits: {},
    prices: {},
    fx: {},
    endDate: '2024-12-31',
    ...over
  };
}

const flat = (dates: [string, number][]): PricePoint[] => dates.map(([date, close]) => ({ date, close }));
const day = (r: ReturnType<typeof calculate>, d: string) => r.days.find((x) => x.date === d)!;

// ---- cost basis ------------------------------------------------------------------------

describe('cost basis methods', () => {
  const trades = () => [
    act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100, fee: 1, id: 'lot1' }),
    act({ type: 'BUY', date: '2024-02-01', quantity: 10, unitPrice: 120, fee: 1, id: 'lot2' }),
    act({ type: 'SELL', date: '2024-03-01', quantity: 15, unitPrice: 130, fee: 2, id: 'sell' })
  ];
  const prices = { 'YAHOO:AAA': flat([['2024-01-02', 100], ['2024-03-01', 130]]) };

  it.each([
    ['FIFO', 346.5, 600.5],
    ['LIFO', 246.5, 500.5],
    ['HIFO', 246.5, 500.5],
    ['AVERAGE', 296.5, 550.5]
  ] as const)('%s: realized gain and remaining cost include fees', (method, gain, remainingCost) => {
    const r = calculate(input({ method, activities: trades(), prices, endDate: '2024-03-01' }));
    expect(r.realized).toHaveLength(1);
    expect(r.realized[0].proceedsBase).toBeCloseTo(1948, 9);
    expect(r.realized[0].gainBase).toBeCloseTo(gain, 9);
    const h = r.holdings[0];
    expect(h.quantity).toBeCloseTo(5, 12);
    expect(h.costBase).toBeCloseTo(remainingCost, 9);
    expect(h.valueBase).toBeCloseTo(650, 9);
    expect(h.unrealizedBase).toBeCloseTo(650 - remainingCost, 9);
    // Nothing is lost: total return equals all money out + value − all money in.
    expect(h.totalReturnBase).toBeCloseTo(1948 + 650 - 1001 - 1201, 9);
  });

  it('SPECIFIC sells the chosen lot, then FIFO for the rest', () => {
    const acts = [
      act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100, id: 'A' }),
      act({ type: 'BUY', date: '2024-02-01', quantity: 10, unitPrice: 120, id: 'B' }),
      act({ type: 'SELL', date: '2024-03-01', quantity: 8, unitPrice: 130, lotSelection: [{ lotId: 'B', quantity: 5 }] })
    ];
    const r = calculate(input({ method: 'SPECIFIC', activities: acts, prices, endDate: '2024-03-01' }));
    // 5 from B at 120 + 3 from A at 100
    expect(r.realized[0].costBase).toBeCloseTo(5 * 120 + 3 * 100, 9);
    expect(r.realized[0].lots.map((l) => l.lotId)).toEqual(['B', 'A']);
  });

  it('splits realized gains into short and long term (held more than a year)', () => {
    const acts = [
      act({ type: 'BUY', date: '2023-01-10', quantity: 10, unitPrice: 50 }),
      act({ type: 'BUY', date: '2024-06-01', quantity: 10, unitPrice: 60 }),
      act({ type: 'SELL', date: '2024-07-01', quantity: 15, unitPrice: 70 })
    ];
    const r = calculate(input({ activities: acts, endDate: '2024-07-01' }));
    expect(r.realized[0].longTermGainBase).toBeCloseTo(200, 9);
    expect(r.realized[0].shortTermGainBase).toBeCloseTo(50, 9);
  });

  it('a share sold exactly one year after purchase is still short term', () => {
    const acts = [
      act({ type: 'BUY', date: '2023-03-15', quantity: 1, unitPrice: 10 }),
      act({ type: 'SELL', date: '2024-03-15', quantity: 1, unitPrice: 20 })
    ];
    const r = calculate(input({ activities: acts, endDate: '2024-03-15' }));
    expect(r.realized[0].shortTermGainBase).toBeCloseTo(10, 9);
    expect(r.realized[0].longTermGainBase).toBe(0);
  });

  it('handles several sells on the same day', () => {
    const acts = [
      act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100 }),
      act({ type: 'SELL', date: '2024-01-03', quantity: 3, unitPrice: 110 }),
      act({ type: 'SELL', date: '2024-01-03', quantity: 4, unitPrice: 120 })
    ];
    const r = calculate(input({ activities: acts, endDate: '2024-01-03' }));
    expect(r.realized.reduce((s, e) => s + e.gainBase, 0)).toBeCloseTo(110, 9);
    expect(r.holdings[0].quantity).toBeCloseTo(3, 12);
    expect(r.holdings[0].costBase).toBeCloseTo(300, 9);
  });

  it('a sell larger than the position counts only the shares held and warns', () => {
    const acts = [
      act({ type: 'BUY', date: '2024-01-02', quantity: 5, unitPrice: 100 }),
      act({ type: 'SELL', date: '2024-01-03', quantity: 10, unitPrice: 110 })
    ];
    const r = calculate(input({ activities: acts, endDate: '2024-01-03' }));
    expect(r.realized[0].quantity).toBe(5);
    expect(r.realized[0].gainBase).toBeCloseTo(50, 9);
    expect(r.warnings.some((w) => w.code === 'OVERSELL')).toBe(true);
    expect(r.holdings).toHaveLength(0);
    expect(r.closedHoldings).toHaveLength(1);
  });

  it('a same-day sell listed before its buy does not leave phantom shares when times are missing', () => {
    const acts = [
      act({ type: 'SELL', date: '2024-01-03', quantity: 100, unitPrice: 315 }),
      act({ type: 'BUY', date: '2024-01-03', quantity: 100, unitPrice: 313 })
    ];
    const r = calculate(input({ activities: acts, endDate: '2024-01-03' }));
    expect(r.holdings).toHaveLength(0);
    expect(r.realized[0].gainBase).toBeCloseTo(200, 9);
    expect(r.warnings.some((w) => w.code === 'OVERSELL')).toBe(false);
  });

  it('keeps the recorded order when both same-day trades have times', () => {
    const acts = [
      act({ type: 'SELL', date: '2024-01-03', quantity: 100, unitPrice: 315, timed: true }),
      act({ type: 'BUY', date: '2024-01-03', quantity: 100, unitPrice: 313, timed: true })
    ];
    const r = calculate(input({ activities: acts, endDate: '2024-01-03' }));
    expect(r.holdings[0].quantity).toBe(100);
    expect(r.warnings.some((w) => w.code === 'OVERSELL')).toBe(true);
  });

  it('a same-day sell the position already covers still comes before the buy', () => {
    const acts = [
      act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100 }),
      act({ type: 'SELL', date: '2024-01-03', quantity: 10, unitPrice: 110 }),
      act({ type: 'BUY', date: '2024-01-03', quantity: 10, unitPrice: 120 })
    ];
    const r = calculate(input({ activities: acts, endDate: '2024-01-03', method: 'LIFO' }));
    expect(r.realized[0].gainBase).toBeCloseTo(100, 9);
    expect(r.holdings[0].costBase).toBeCloseTo(1200, 9);
  });

  it('sells only from the account they were made in', () => {
    const base = input({});
    base.accounts.push({ id: 'acc2', name: 'IRA', currency: 'USD', costBasisMethod: 'LIFO', cashMode: 'BALANCES', balances: [] });
    base.activities = [
      act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100 }),
      act({ type: 'BUY', date: '2024-01-03', quantity: 10, unitPrice: 200, accountId: 'acc2' }),
      act({ type: 'BUY', date: '2024-01-04', quantity: 10, unitPrice: 300, accountId: 'acc2' }),
      act({ type: 'SELL', date: '2024-01-05', quantity: 5, unitPrice: 250, accountId: 'acc2' })
    ];
    base.endDate = '2024-01-05';
    const r = calculate(base);
    // acc2 is LIFO: sells from the 300 lot
    expect(r.realized[0].costBase).toBeCloseTo(1500, 9);
    const h = r.holdings[0];
    expect(h.accounts.find((a) => a.accountId === 'acc')!.quantity).toBe(10);
    expect(h.accounts.find((a) => a.accountId === 'acc2')!.quantity).toBe(15);
  });
});

// ---- splits -----------------------------------------------------------------------------

describe('stock splits', () => {
  const vgt = () =>
    input({
      activities: [
        act({ type: 'BUY', date: '2026-01-05', quantity: 10, unitPrice: 800 }),
        act({ type: 'SELL', date: '2026-05-01', quantity: 40, unitPrice: 110 })
      ],
      splits: { 'YAHOO:AAA': [{ date: '2026-04-21', ratio: 8 }] },
      prices: {
        'YAHOO:AAA': flat([
          ['2026-01-05', 800],
          ['2026-04-20', 820],
          ['2026-04-21', 103],
          ['2026-05-01', 110]
        ])
      },
      endDate: '2026-05-01'
    });

  it('an 8-for-1 split changes the share count, not the value or cost', () => {
    const r = calculate(vgt());
    expect(day(r, '2026-04-20').value).toBeCloseTo(8200, 9);
    expect(day(r, '2026-04-21').value).toBeCloseTo(80 * 103, 9);
    expect(day(r, '2026-04-21').twr).toBeCloseTo(8240 / 8000, 9);
    expect(day(r, '2026-04-21').cost).toBeCloseTo(8000, 9);
    expect(r.realized[0].costBase).toBeCloseTo(4000, 9);
    expect(r.realized[0].gainBase).toBeCloseTo(400, 9);
    expect(r.holdings[0].quantity).toBeCloseTo(40, 9);
    expect(r.holdings[0].avgCostAsset).toBeCloseTo(100, 9);
  });

  it('scales a pre-split close when no price exists yet for the split day', () => {
    const i = vgt();
    i.prices['YAHOO:AAA'] = flat([['2026-01-05', 800], ['2026-04-17', 800]]);
    i.activities = i.activities.filter((a) => a.type === 'BUY');
    i.endDate = '2026-04-22';
    const r = calculate(i);
    expect(day(r, '2026-04-22').value).toBeCloseTo(8000, 9);
  });

  it('ignores splits from before the first buy (already in the trade price)', () => {
    const i = vgt();
    i.splits['YAHOO:AAA'] = [{ date: '2020-01-01', ratio: 4 }];
    i.activities = i.activities.filter((a) => a.type === 'BUY');
    const r = calculate(i);
    expect(r.holdings[0].quantity).toBe(10);
  });

  it('a 1-for-10 reverse split', () => {
    const r = calculate(
      input({
        activities: [act({ type: 'BUY', date: '2024-01-02', quantity: 100, unitPrice: 2 })],
        splits: { 'YAHOO:AAA': [{ date: '2024-02-01', ratio: 0.1 }] },
        prices: { 'YAHOO:AAA': flat([['2024-01-02', 2], ['2024-02-01', 21]]) },
        endDate: '2024-02-01'
      })
    );
    expect(r.holdings[0].quantity).toBeCloseTo(10, 12);
    expect(r.holdings[0].valueBase).toBeCloseTo(210, 9);
    expect(r.holdings[0].avgCostAsset).toBeCloseTo(20, 9);
  });
});

// ---- currencies ---------------------------------------------------------------------------

describe('currencies', () => {
  const fx = { EURUSD: flat([['2024-01-02', 1.1], ['2024-06-03', 1.2]]) };
  const prices = { 'YAHOO:EUR1': flat([['2024-01-02', 100]]) };

  it('currency moves show up in base-currency gains, not in local gains', () => {
    const r = calculate(
      input({
        activities: [act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100, currency: 'EUR', assetKey: 'YAHOO:EUR1' })],
        prices,
        fx,
        endDate: '2024-06-03'
      })
    );
    const h = r.holdings[0];
    expect(h.costBase).toBeCloseTo(1100, 9);
    expect(h.valueBase).toBeCloseTo(1200, 9);
    expect(h.unrealizedBase).toBeCloseTo(100, 9);
    expect(h.unrealizedAsset).toBeCloseTo(0, 9);
  });

  it('a sell realizes the currency gain', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100, currency: 'EUR', assetKey: 'YAHOO:EUR1' }),
          act({ type: 'SELL', date: '2024-06-03', quantity: 10, unitPrice: 100, currency: 'EUR', assetKey: 'YAHOO:EUR1' })
        ],
        prices,
        fx,
        endDate: '2024-06-03'
      })
    );
    expect(r.realized[0].gainBase).toBeCloseTo(100, 9);
    expect(r.realized[0].gainAsset).toBeCloseTo(0, 9);
  });

  it("uses the broker's own exchange rate when the activity has one", () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100, currency: 'EUR', assetKey: 'YAHOO:EUR1', fxRate: 1.15 })
        ],
        prices,
        fx,
        endDate: '2024-01-02'
      })
    );
    expect(r.holdings[0].costBase).toBeCloseTo(1150, 9);
  });

  it('crosses through USD when there is no direct pair', () => {
    const r = calculate(
      input({
        baseCurrency: 'GBP',
        activities: [act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100, currency: 'EUR', assetKey: 'YAHOO:EUR1' })],
        prices,
        fx: { EURUSD: flat([['2024-01-02', 1.1]]), GBPUSD: flat([['2024-01-02', 1.25]]) },
        endDate: '2024-01-02'
      })
    );
    expect(r.holdings[0].costBase).toBeCloseTo((1000 * 1.1) / 1.25, 9);
    expect(r.warnings.filter((w) => w.code === 'NO_FX')).toHaveLength(0);
  });
});

// ---- returns ------------------------------------------------------------------------------

describe('time-weighted return', () => {
  it('is not distorted by adding money', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-01', quantity: 100, unitPrice: 10 }),
          act({ type: 'BUY', date: '2024-01-03', quantity: 100, unitPrice: 11 })
        ],
        prices: { 'YAHOO:AAA': flat([['2024-01-01', 10], ['2024-01-02', 11], ['2024-01-03', 12.1]]) },
        endDate: '2024-01-03'
      })
    );
    expect(day(r, '2024-01-03').twr - 1).toBeCloseTo(0.21, 12);
  });

  it('stays continuous through a full sell and a later re-buy', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-01', quantity: 10, unitPrice: 100 }),
          act({ type: 'SELL', date: '2024-01-02', quantity: 10, unitPrice: 110 }),
          act({ type: 'BUY', date: '2024-01-04', quantity: 10, unitPrice: 200 })
        ],
        prices: { 'YAHOO:AAA': flat([['2024-01-01', 100], ['2024-01-02', 110], ['2024-01-04', 220]]) },
        endDate: '2024-01-04'
      })
    );
    expect(day(r, '2024-01-04').twr - 1).toBeCloseTo(0.21, 12);
  });

  it('counts the first day from the trade price, not the previous close', () => {
    const r = calculate(
      input({
        activities: [act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 95, fee: 5 })],
        prices: { 'YAHOO:AAA': flat([['2024-01-01', 90], ['2024-01-02', 100]]) },
        endDate: '2024-01-02'
      })
    );
    expect(day(r, '2024-01-02').twr - 1).toBeCloseTo(1000 / 955 - 1, 12);
  });

  it('a dividend paid after most of the position was sold is measured against what earned it', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-01', quantity: 1000, unitPrice: 10 }),
          act({ type: 'SELL', date: '2024-01-02', quantity: 999.999, unitPrice: 10 }),
          act({ type: 'DIVIDEND', date: '2024-01-03', quantity: 10, unitPrice: 10 }),
          act({ type: 'BUY', date: '2024-01-03', quantity: 10, unitPrice: 10 })
        ],
        endDate: '2024-01-04'
      })
    );
    expect(r.holdings[0].twr).toBeCloseTo(0.01, 6);
    expect(day(r, '2024-01-04').twr - 1).toBeCloseTo(0.01, 6);
  });

  it('counts a dividend paid after a full sale', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-01', quantity: 100, unitPrice: 10 }),
          act({ type: 'SELL', date: '2024-01-02', quantity: 100, unitPrice: 10 }),
          act({ type: 'DIVIDEND', date: '2024-01-05', quantity: 1, unitPrice: 20 })
        ],
        endDate: '2024-01-06'
      })
    );
    expect(r.closedHoldings[0].twr).toBeCloseTo(0.02, 9);
    expect(r.closedHoldings[0].totalReturnBase).toBeCloseTo(20, 9);
  });

  it('shows an amount per share only when the quantity is the shares held', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-01', quantity: 100, unitPrice: 10 }),
          act({ type: 'DIVIDEND', date: '2024-01-02', quantity: 100, unitPrice: 0.2 }),
          act({ type: 'DIVIDEND', date: '2024-01-03', quantity: 1, unitPrice: 20 })
        ],
        endDate: '2024-01-03'
      })
    );
    expect(r.income.map((e) => e.perShare)).toEqual([0.2, null]);
    expect(r.income.map((e) => e.netBase)).toEqual([20, 20]);
  });

  it('includes dividends in total return but not in price return', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-01', quantity: 10, unitPrice: 100 }),
          act({ type: 'DIVIDEND', date: '2024-01-02', quantity: 10, unitPrice: 1, fee: 1.5 })
        ],
        prices: { 'YAHOO:AAA': flat([['2024-01-01', 100]]) },
        endDate: '2024-01-02'
      })
    );
    const d = day(r, '2024-01-02');
    expect(d.twr - 1).toBeCloseTo(0.0085, 12);
    expect(d.twrPrice - 1).toBeCloseTo(0, 12);
    expect(r.holdings[0].incomeBase).toBeCloseTo(8.5, 12);
    expect(r.income[0].perShare).toBe(1);
  });
});

describe('period summary', () => {
  it('net gain equals unrealized + realized + income over the whole history', () => {
    const acts = [
      act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100, fee: 1 }),
      act({ type: 'BUY', date: '2024-02-01', quantity: 10, unitPrice: 120, fee: 1 }),
      act({ type: 'DIVIDEND', date: '2024-02-15', quantity: 20, unitPrice: 0.5 }),
      act({ type: 'SELL', date: '2024-03-01', quantity: 15, unitPrice: 130, fee: 2 })
    ];
    const r = calculate(
      input({ activities: acts, prices: { 'YAHOO:AAA': flat([['2024-01-02', 100], ['2024-03-01', 130], ['2024-06-28', 140]]) }, endDate: '2024-06-30' })
    );
    const s = summarize(r.days, rangeBaseline('MAX', '2024-06-30', r.startDate), '2024-06-30');
    const h = r.holdings[0];
    expect(s.netGain).toBeCloseTo(h.unrealizedBase + h.realizedBase + h.incomeBase, 9);
    expect(s.startValue).toBe(0);
    expect(s.mwr).not.toBeNull();
    // Under a year, the yearly rate is not shown (it would turn a few months into an absurd yearly figure).
    expect(s.mwrAnnualized).toBeNull();
  });

  it('YTD starts at the close of 31 December', () => {
    expect(rangeBaseline('YTD', '2025-03-10', '2020-01-01')).toBe('2024-12-31');
    expect(rangeBaseline('MTD', '2025-03-10', '2020-01-01')).toBe('2025-02-28');
    expect(rangeBaseline('WTD', '2025-03-12', '2020-01-01')).toBe('2025-03-09'); // Wednesday -> Sunday before
    expect(rangeBaseline('MAX', '2025-03-10', '2020-01-01')).toBe('2019-12-31');
    expect(rangeBaseline('5Y', '2025-03-10', '2023-01-01')).toBe('2022-12-31');
    // Without a first date the range is not clamped (this once collapsed every range to yesterday).
    expect(rangeBaseline('YTD', '2025-03-10', null)).toBe('2024-12-31');
    expect(rangeBaseline('1Y', '2025-03-10', null)).toBe('2024-03-10');
  });

  it('per-holding snapshots let a range be split by holding', () => {
    const r = calculate(
      input({
        activities: [act({ type: 'BUY', date: '2024-06-03', quantity: 10, unitPrice: 100 })],
        prices: { 'YAHOO:AAA': flat([['2024-06-03', 100], ['2024-12-31', 120], ['2025-03-10', 150]]) },
        endDate: '2025-03-10',
        checkpoints: [rangeBaseline('YTD', '2025-03-10', null)]
      })
    );
    const snap = r.holdings[0].snapshots['2024-12-31'];
    expect(snap.value).toBe(1200);
    // YTD contribution = 1500 - 1200, no flows in the period
    expect(r.holdings[0].valueBase - snap.value - (r.holdings[0].cumInflow - snap.cumInflow)).toBe(300);
  });

  it('monthly returns chain to the total', () => {
    const r = calculate(
      input({
        activities: [act({ type: 'BUY', date: '2024-01-15', quantity: 1, unitPrice: 100 })],
        prices: { 'YAHOO:AAA': flat([['2024-01-15', 100], ['2024-01-31', 110], ['2024-02-29', 99], ['2024-03-29', 120]]) },
        endDate: '2024-03-31'
      })
    );
    const m = monthlyReturns(r.days)['2024'];
    expect(m[0]).toBeCloseTo(0.1, 12);
    expect(m[1]).toBeCloseTo(-0.1, 12);
    const total = (1 + m[0]!) * (1 + m[1]!) * (1 + m[2]!) - 1;
    expect(total).toBeCloseTo(0.2, 12);
  });
});

describe('xirr', () => {
  it('matches a one-year 10% gain', () => {
    expect(xirr([{ date: '2021-01-01', amount: -1000 }, { date: '2022-01-01', amount: 1100 }])).toBeCloseTo(0.1, 9);
  });
  it('handles several flows', () => {
    // Known answer computed independently: ~0.3734
    const r = xirr([
      { date: '2008-01-01', amount: -10000 },
      { date: '2008-03-01', amount: 2750 },
      { date: '2008-10-30', amount: 4250 },
      { date: '2009-02-15', amount: 3250 },
      { date: '2009-04-01', amount: 2750 }
    ]);
    expect(r).toBeCloseTo(0.373362535, 6);
  });
  it('returns null without both signs', () => {
    expect(xirr([{ date: '2021-01-01', amount: 100 }, { date: '2022-01-01', amount: 100 }])).toBeNull();
  });
});

// ---- prices -------------------------------------------------------------------------------

describe('prices', () => {
  it('values at the last trade price when there is no market data, and warns', () => {
    const r = calculate(input({ activities: [act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 50 })], endDate: '2024-01-10' }));
    expect(r.holdings[0].valueBase).toBe(500);
    expect(r.holdings[0].priceSource).toBe('TRADE');
    expect(r.warnings.some((w) => w.code === 'NO_PRICE')).toBe(true);
  });

  it('uses the trade price until the first market price arrives', () => {
    const r = calculate(
      input({
        activities: [act({ type: 'BUY', date: '2024-01-01', quantity: 10, unitPrice: 50 })],
        prices: { 'YAHOO:AAA': flat([['2023-12-29', 40], ['2024-01-10', 55]]) },
        endDate: '2024-01-10'
      })
    );
    expect(day(r, '2024-01-05').value).toBe(500);
    expect(day(r, '2024-01-10').value).toBe(550);
  });

  it('uses a live quote for today, and day change from the previous close', () => {
    const r = calculate(
      input({
        activities: [act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 50 })],
        prices: { 'YAHOO:AAA': flat([['2024-01-02', 50], ['2024-01-09', 60]]) },
        live: { 'YAHOO:AAA': { price: 63, previousClose: 60 } },
        endDate: '2024-01-10'
      })
    );
    expect(r.holdings[0].valueBase).toBe(630);
    expect(r.holdings[0].priceSource).toBe('LIVE');
    expect(r.holdings[0].dayChangeBase).toBeCloseTo(30, 9);
    expect(r.holdings[0].dayChangePct).toBeCloseTo(0.05, 9);
  });

  it('measures a day with a trade from the previous close, even without price history', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-02', quantity: 200, unitPrice: 150 }),
          act({ type: 'BUY', date: '2024-01-10', quantity: 25, unitPrice: 120 })
        ],
        prices: {},
        live: { 'YAHOO:AAA': { price: 110, previousClose: 115 } },
        endDate: '2024-01-10'
      })
    );
    expect(r.holdings[0].dayChangeBase).toBeCloseTo(200 * (110 - 115) + 25 * (110 - 120), 6);
  });

  it('flags a price that has not updated in over a week', () => {
    const r = calculate(
      input({
        activities: [act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 50 })],
        prices: { 'YAHOO:AAA': flat([['2024-01-02', 50]]) },
        endDate: '2024-02-10'
      })
    );
    expect(r.warnings.some((w) => w.code === 'STALE_PRICE')).toBe(true);
  });
});

// ---- cash ---------------------------------------------------------------------------------

describe('cash', () => {
  it('ledger mode follows deposits, trades, dividends and fees', () => {
    const r = calculate(
      input({
        cashMode: 'LEDGER',
        activities: [
          act({ type: 'DEPOSIT', date: '2024-01-01', quantity: 1, unitPrice: 10000, assetKey: null }),
          act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100, fee: 5 }),
          act({ type: 'SELL', date: '2024-01-03', quantity: 5, unitPrice: 110, fee: 5 }),
          act({ type: 'DIVIDEND', date: '2024-01-04', quantity: 5, unitPrice: 2 }),
          act({ type: 'FEE', date: '2024-01-05', fee: 3, assetKey: null }),
          act({ type: 'WITHDRAWAL', date: '2024-01-06', quantity: 1, unitPrice: 500, assetKey: null })
        ],
        prices: { 'YAHOO:AAA': flat([['2024-01-02', 100]]) },
        endDate: '2024-01-06'
      })
    );
    expect(r.cash[0].balance).toBeCloseTo(10000 - 1005 + 545 + 10 - 3 - 500, 9);
    expect(day(r, '2024-01-06').netWorth).toBeCloseTo(r.cash[0].balance + 5 * 100, 9);
  });

  it('a recorded balance resets the ledger, and later flows continue from it', () => {
    const i = input({
      cashMode: 'LEDGER',
      activities: [
        act({ type: 'DEPOSIT', date: '2024-01-01', quantity: 1, unitPrice: 1000, assetKey: null }),
        act({ type: 'DEPOSIT', date: '2024-01-05', quantity: 1, unitPrice: 100, assetKey: null })
      ],
      endDate: '2024-01-06'
    });
    i.accounts[0].balances = [{ date: '2024-01-03', value: 900 }];
    const r = calculate(i);
    expect(day(r, '2024-01-02').cash).toBe(1000);
    expect(day(r, '2024-01-03').cash).toBe(900);
    expect(r.cash[0].balance).toBe(1000);
  });

  it('balances mode uses only recorded balances (Ghostfolio behaviour)', () => {
    const i = input({
      activities: [act({ type: 'BUY', date: '2024-01-02', quantity: 10, unitPrice: 100 })],
      endDate: '2024-01-06'
    });
    i.accounts[0].balances = [{ date: '2024-01-01', value: 5000 }];
    const r = calculate(i);
    expect(r.cash[0].balance).toBe(5000);
  });

  it('liabilities reduce net worth and do not touch investment returns', () => {
    const r = calculate(
      input({
        activities: [
          act({ type: 'BUY', date: '2024-01-01', quantity: 10, unitPrice: 100 }),
          act({ type: 'LIABILITY', date: '2024-01-01', quantity: 1, unitPrice: 300, assetKey: 'MANUAL:loan' })
        ],
        prices: { 'YAHOO:AAA': flat([['2024-01-01', 100], ['2024-01-02', 110]]) },
        endDate: '2024-01-02'
      })
    );
    const d = day(r, '2024-01-02');
    expect(d.liabilities).toBe(300);
    expect(d.netWorth).toBe(1100 - 300);
    expect(d.twr - 1).toBeCloseTo(0.1, 12);
  });
});

describe('newestFirst', () => {
  it('puts the latest date first, the last entered first within a day, and leaves the input alone', () => {
    const list = [{ id: 1, date: '2025-06-26' }, { id: 2, date: '2025-07-29' }, { id: 3, date: '2024-01-05' }, { id: 4, date: '2025-07-29' }];
    expect(newestFirst(list).map((x) => x.id)).toEqual([4, 2, 1, 3]);
    expect(list.map((x) => x.id)).toEqual([1, 2, 3, 4]);
  });
});

describe('wash sales', () => {
  const trades = [
    act({ type: 'BUY', date: '2024-03-01', quantity: 10, unitPrice: 100 }),
    act({ type: 'SELL', date: '2024-03-05', quantity: 10, unitPrice: 80 }),
    act({ type: 'BUY', date: '2024-03-06', quantity: 10, unitPrice: 82 }),
    act({ type: 'BUY', date: '2024-03-07', quantity: 10, unitPrice: 84 })
  ];
  const wash = { id: 'w', accountId: 'acc', assetKey: 'YAHOO:AAA', date: '2024-03-08', amount: 200 };
  const prices = { 'YAHOO:AAA': flat([['2024-03-01', 100], ['2024-03-08', 90]]) };

  it('raises the average cost and takes the loss back, leaving total return and invested money alone', () => {
    const plain = calculate(input({ activities: trades, prices })).holdings[0];
    const r = calculate(input({ activities: trades, prices, washSales: [wash] }));
    const h = r.holdings[0];
    expect(plain).toMatchObject({ costBase: 1660, realizedBase: -200 });
    expect(h).toMatchObject({ costBase: 1860, avgCostAsset: 93, realizedBase: 0 });
    expect(h.totalReturnBase).toBeCloseTo(plain.totalReturnBase);
    expect(h.totalInvestedBase).toBe(plain.totalInvestedBase);
    expect(h.twr).toBeCloseTo(plain.twr);
    expect(h.lots.map((l) => l.costBase)).toEqual([920, 940]);
    expect(r.washSales).toEqual([{ accountId: 'acc', assetKey: 'YAHOO:AAA', date: '2024-03-08', amountBase: 200 }]);
  });
  it('carries the higher cost into a later sale', () => {
    const sold = [...trades, act({ type: 'SELL', date: '2024-04-01', quantity: 20, unitPrice: 90 })];
    const r = calculate(input({ activities: sold, prices, washSales: [wash] }));
    expect(r.realized.at(-1)!.gainBase).toBeCloseTo(1800 - 1860);
    expect(r.closedHoldings[0].realizedBase).toBeCloseTo(-200 + 140);
  });
  it('warns when no shares were held that day', () => {
    const r = calculate(input({ activities: trades, prices, washSales: [{ ...wash, date: '2024-02-01' }, { ...wash, date: '2024-03-05' }] }));
    expect(r.holdings[0].costBase).toBe(1660);
    expect(r.warnings.filter((w) => w.code === 'UNUSED_WASH_SALE').length).toBeGreaterThan(0);
  });
});
