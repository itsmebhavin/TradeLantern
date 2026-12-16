import { describe, expect, it } from 'vitest';
import {
  detectDateOrder,
  detectDecimal,
  dupKey,
  mapSymbol,
  markDuplicates,
  parseActivitiesCsv,
  parseDate,
  parseGhostfolioJson,
  parseNumber,
  parseType
} from '../server/importer';

describe('numbers (Ghostfolio #7356)', () => {
  it('detects decimal separators per column', () => {
    expect(detectDecimal(['1.234,56', '12,5'])).toBe(',');
    expect(detectDecimal(['1,234.56', '12.5'])).toBe('.');
    expect(detectDecimal(['1,234,567'])).toBe('.');
    expect(detectDecimal(['1.234.567'])).toBe(',');
    expect(detectDecimal(['0,125'])).toBe(',');
    expect(detectDecimal(['1,234'], ';')).toBe(',');
    expect(detectDecimal(['1,234'], ',')).toBe('.');
  });
  it('parses with the detected separator', () => {
    expect(parseNumber('1.234,56', ',')).toBe(1234.56);
    expect(parseNumber('1,234.56', '.')).toBe(1234.56);
    expect(parseNumber('$ 1,000', '.')).toBe(1000);
    expect(parseNumber('(12.50)', '.')).toBe(-12.5);
    expect(parseNumber('', '.')).toBeNull();
  });
});

describe('dates', () => {
  it('reads Ghostfolio timestamps as the calendar day they were stored for', () => {
    expect(parseDate('2024-03-06T00:00:00.000Z', 'YMD', 'America/Chicago')?.date).toBe('2024-03-06');
    expect(parseDate('2024-03-06T00:00:00.000Z', 'YMD', 'Asia/Tokyo')?.date).toBe('2024-03-06');
  });
  it('reads other timestamps in the user time zone', () => {
    // 23:00 UTC is already the next day in Berlin (old Ghostfolio data stored local midnight).
    expect(parseDate('2024-03-05T23:00:00.000Z', 'YMD', 'Europe/Berlin')?.date).toBe('2024-03-06');
  });
  it('handles day/month and month/day orders', () => {
    expect(detectDateOrder(['31/12/2024', '01/02/2024'])).toBe('DMY');
    expect(detectDateOrder(['12/31/2024'])).toBe('MDY');
    expect(detectDateOrder(['31.12.2024'])).toBe('DMY');
    expect(parseDate('01/02/2024', 'DMY', 'UTC')?.date).toBe('2024-02-01');
    expect(parseDate('01/02/2024', 'MDY', 'UTC')?.date).toBe('2024-01-02');
    expect(parseDate('20240315', 'YMD', 'UTC')?.date).toBe('2024-03-15');
    expect(parseDate('2024/03/15', 'MDY', 'UTC')?.date).toBe('2024-03-15');
    expect(parseDate('31/02/2024', 'DMY', 'UTC')).toBeNull();
  });
});

describe('types and symbols', () => {
  it('maps broker wording to activity types', () => {
    expect(parseType('Buy')).toBe('BUY');
    expect(parseType('Kauf')).toBe('BUY');
    expect(parseType('Reinvestment')).toBe('BUY');
    expect(parseType('Verkauf')).toBe('SELL');
    expect(parseType('Qualified Dividend')).toBe('DIVIDEND');
    expect(parseType('Transfer In')).toBe('DEPOSIT');
    expect(parseType('nonsense')).toBeNull();
  });
  it('maps other data sources to Yahoo tickers', () => {
    expect(mapSymbol('COINGECKO', 'bitcoin')).toEqual({ dataSource: 'YAHOO', symbol: 'BTC-USD', mapped: true });
    expect(mapSymbol('EOD_HISTORICAL_DATA', 'AAPL.US').symbol).toBe('AAPL');
    expect(mapSymbol('EOD_HISTORICAL_DATA', 'VWRL.LSE').symbol).toBe('VWRL.L');
    expect(mapSymbol('YAHOO', 'VTI')).toEqual({ dataSource: 'YAHOO', symbol: 'VTI', mapped: false });
  });
});

describe('Ghostfolio JSON', () => {
  const data = {
    accounts: [{ id: 'a1', name: 'Broker', currency: 'USD', balances: [{ date: '2024-01-01T00:00:00.000Z', value: 100 }] }],
    assetProfiles: [{ dataSource: 'MANUAL', symbol: 'loan-1', name: 'Mortgage', currency: 'USD', marketData: [{ date: '2024-06-01T00:00:00.000Z', marketPrice: 90000 }] }],
    platforms: [],
    tags: [{ id: 't1', name: 'Core' }],
    activities: [
      { id: 'x1', accountId: 'a1', type: 'BUY', dataSource: 'YAHOO', symbol: 'VWRL.L', date: '2024-01-02T00:00:00.000Z', quantity: 10, unitPrice: 9000, fee: 300, currency: 'GBp', tags: ['t1'] },
      { id: 'x2', accountId: 'a1', type: 'FEE', dataSource: 'MANUAL', symbol: 'placeholder', date: '2024-01-03T00:00:00.000Z', quantity: 0, unitPrice: 0, fee: 25, currency: 'USD' },
      { id: 'x3', accountId: 'a1', type: 'LIABILITY', dataSource: 'MANUAL', symbol: 'loan-1', date: '2024-01-04T00:00:00.000Z', quantity: 1, unitPrice: 100000, fee: 0, currency: 'USD' },
      { id: 'x4', accountId: null, type: 'ITEM', dataSource: 'MANUAL', symbol: 'watch', date: '2024-01-05T00:00:00.000Z', quantity: 1, unitPrice: 5000, fee: 0, currency: 'USD' }
    ],
    user: { settings: { currency: 'EUR' } }
  };
  const plan = parseGhostfolioJson(data, { timeZone: 'UTC' });

  it('converts prices quoted in pence to pounds', () => {
    const r = plan.rows[0];
    expect(r.currency).toBe('GBP');
    expect(r.unitPrice).toBe(90);
    expect(r.fee).toBe(3);
    expect(r.tagRefs).toEqual(['t1']);
  });
  it("drops Ghostfolio's placeholder symbol from fees", () => {
    expect(plan.rows[1].symbol).toBeNull();
    expect(plan.rows[1].fee).toBe(25);
  });
  it('keeps liabilities and their valuations as a manual asset', () => {
    expect(plan.rows[2].dataSource).toBe('MANUAL');
    const loan = plan.manualAssets.find((m) => m.symbol === 'loan-1')!;
    expect(loan.name).toBe('Mortgage');
    expect(loan.prices).toEqual([{ date: '2024-06-01', close: 90000 }]);
  });
  it('turns ITEM into a buy and gives activities without an account a home', () => {
    expect(plan.rows[3].type).toBe('BUY');
    expect(plan.rows[3].accountRef).toBe('__none__');
    expect(plan.accounts.some((a) => a.ref === '__none__')).toBe(true);
    expect(plan.baseCurrency).toBe('EUR');
    expect(plan.accounts[0].balances).toEqual([{ date: '2024-01-01', value: 100 }]);
  });
});

describe('CSV', () => {
  it('reads a European export with German headers', () => {
    const csv = 'Datum;Typ;Symbol;Anzahl;Kurs;Gebühr;Währung\n02.01.2024;Kauf;SAP.DE;10;1.234,50;4,90;EUR\n';
    const p = parseActivitiesCsv(csv, { timeZone: 'Europe/Berlin', defaultCurrency: 'EUR' });
    expect(p.rows[0]).toMatchObject({ type: 'BUY', symbol: 'SAP.DE', date: '2024-01-02', quantity: 10, unitPrice: 1234.5, fee: 4.9, currency: 'EUR', status: 'new' });
  });
  it('reads quoted fields with commas', () => {
    const csv = 'Date,Type,Symbol,Quantity,Price,Fee,Currency,Comment\n2024-01-02,BUY,AAPL,"1,000",190.5,0,USD,"bought, finally"\n';
    const p = parseActivitiesCsv(csv, { timeZone: 'UTC', defaultCurrency: 'USD' });
    expect(p.rows[0].quantity).toBe(1000);
    expect(p.rows[0].comment).toBe('bought, finally');
  });
  it('flags rows it cannot read instead of guessing', () => {
    const csv = 'Date,Type,Symbol,Quantity,Price,Currency\nnot a date,BUY,AAPL,1,1,USD\n2024-01-02,BUY,,1,1,USD\n';
    const p = parseActivitiesCsv(csv, { timeZone: 'UTC', defaultCurrency: 'USD' });
    expect(p.rows.map((r) => r.status)).toEqual(['error', 'error']);
  });
});

describe('duplicates (Ghostfolio #7728, #7406)', () => {
  const row = (line: number, accountRef = 'A') => ({
    line,
    accountRef,
    type: 'BUY' as const,
    dataSource: 'YAHOO',
    symbol: 'AAPL',
    date: '2024-01-02',
    time: null,
    quantity: 1,
    unitPrice: 100,
    fee: 0,
    currency: 'USD',
    fxRate: null,
    comment: null,
    tagRefs: [],
    status: 'new' as const,
    include: true
  });
  it('counts rather than matching sets, and only within the same account', () => {
    const plan = { format: 'csv' as const, baseCurrency: null, accounts: [], tags: [], manualAssets: [], warnings: [], rows: [row(1), row(2), row(3, 'B')] };
    const existing = [dupKey('acc-A', { type: 'BUY', date: '2024-01-02', dataSource: 'YAHOO', symbol: 'AAPL', quantity: 1, unitPrice: 100, fee: 0 })];
    markDuplicates(plan, existing, (ref) => (ref === 'A' ? 'acc-A' : 'acc-B'));
    expect(plan.rows.map((r) => r.status)).toEqual(['duplicate', 'new', 'new']);
  });
});

describe('Ghostfolio excluded accounts', () => {
  it('reads both the old isExcluded flag and the newer EXCLUDE_FROM_ANALYSIS tag', () => {
    const plan = parseGhostfolioJson(
      {
        meta: { version: '3.86.0' },
        tags: [{ id: 't1', name: 'EXCLUDE_FROM_ANALYSIS' }, { id: 't2', name: 'Retirement' }],
        accounts: [
          { id: 'a', name: 'Tagged', currency: 'USD', tags: ['t1'] },
          { id: 'b', name: 'Other tag', currency: 'USD', tags: ['t2'] },
          { id: 'c', name: 'Old flag', currency: 'USD', isExcluded: true },
          { id: 'd', name: 'Plain', currency: 'USD' }
        ],
        activities: []
      },
      { timeZone: 'UTC' }
    );
    expect(plan.accounts.map((x) => x.isExcluded)).toEqual([true, false, true, false]);
  });
});
