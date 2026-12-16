import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { comparablePayout, expectedDividends, monthWeeks } from '../shared/calendar';

const quarterly = [
  { date: '2026-03-12', amount: 1 },
  { date: '2026-06-11', amount: 1.1 },
  { date: '2026-09-10', amount: 1.2 },
  { date: '2026-12-10', amount: 1.3 }
];

describe('expected dividends', () => {
  it('repeats last year on the same weekday', () => {
    expect(expectedDividends(quarterly, quarterly.map((p) => p.date), '2026-12-16')).toEqual([
      { date: '2027-03-11', amount: 1 },
      { date: '2027-06-10', amount: 1.1 },
      { date: '2027-09-09', amount: 1.2 },
      { date: '2027-12-09', amount: 1.3 }
    ]);
  });
  it('gives way to an announced date, even when it moved by two weeks', () => {
    const known = [...quarterly.map((p) => p.date), '2027-03-25'];
    expect(expectedDividends(quarterly, known, '2026-12-16').map((e) => e.date)).toEqual(['2027-06-10', '2027-09-09', '2027-12-09']);
  });
  it('keeps every month of a monthly payer', () => {
    const monthly = Array.from({ length: 12 }, (_, i) => ({ date: `2026-${String(i + 1).padStart(2, '0')}-15`, amount: 0.25 }));
    expect(expectedDividends(monthly, monthly.map((p) => p.date), '2026-12-16')).toHaveLength(12);
  });
  it('expects nothing once a payout was skipped, or when there never was one', () => {
    expect(expectedDividends(quarterly.slice(0, 2), [], '2026-11-16')).toHaveLength(2);
    expect(expectedDividends(quarterly.slice(0, 2), [], '2026-12-16')).toEqual([]);
    expect(expectedDividends(quarterly.slice(0, 3), [], '2027-06-15')).toEqual([]);
    expect(expectedDividends([], [], '2026-12-16')).toEqual([]);
  });
  it('compares an announced date with the same season a year earlier', () => {
    expect(comparablePayout(quarterly, '2027-03-18')).toBe(1);
    expect(comparablePayout(quarterly, '2026-12-10')).toBe(1.3);
    expect(comparablePayout(quarterly.slice(2), '2027-03-18')).toBe(1.3);
    expect(comparablePayout([], '2027-03-18')).toBeNull();
  });
});

describe('month grid', () => {
  it('starts weeks on the chosen day and covers the whole month', () => {
    const sunday = monthWeeks('2026-12', 7);
    expect([sunday[0][0], sunday.at(-1)![6], sunday.length]).toEqual(['2026-11-29', '2027-01-02', 5]);
    const monday = monthWeeks('2026-12', 1);
    expect([monday[0][0], monday.at(-1)![6]]).toEqual(['2026-11-30', '2027-01-03']);
    expect(monthWeeks('2027-02', 1)).toHaveLength(4);
  });
});

describe('Yahoo calendar dates', () => {
  let calendarEvents: typeof import('../server/market/yahoo').calendarEvents;
  beforeAll(async () => {
    process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'tl-'));
    ({ calendarEvents } = await import('../server/market/yahoo'));
  });
  const at = (d: string) => ({ raw: Date.parse(`${d}T21:00:00Z`) / 1000 });

  it('reads two earnings dates as one unconfirmed range', () => {
    expect(calendarEvents('NVDA', { earnings: { earningsDate: [at('2027-02-24'), at('2027-03-01')] } })).toEqual([
      { symbol: 'NVDA', dataSource: 'YAHOO', kind: 'EARNINGS', date: '2027-02-24', endDate: '2027-03-01', estimated: true, detail: null }
    ]);
  });
  it('trusts a single date unless Yahoo calls it an estimate', () => {
    expect(calendarEvents('A', { earnings: { earningsDate: [at('2027-02-24')] } })[0]).toMatchObject({ endDate: null, estimated: false });
    expect(calendarEvents('A', { earnings: { earningsDate: [at('2027-02-24')], isEarningsDateEstimate: true } })[0].estimated).toBe(true);
  });
  it('copes with funds, which have none', () => {
    expect(calendarEvents('VTI', {})).toEqual([]);
  });
});
