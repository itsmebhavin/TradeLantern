import { describe, expect, it } from 'vitest';
import { parseEvents, parseQuotes } from '../server/market/cnbc';

const reply = (...q: object[]) => ({ FormattedQuoteResult: { FormattedQuote: q } });
const voo = { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', last: '633.02', last_time: '2026-12-15', change: '-8.00', currencyCode: 'USD', yrhiprice: '718.47', yrloprice: '578.46' };

describe('CNBC quotes', () => {
  it('reads the close and the pre-market trade separately', () => {
    const q = parseQuotes(reply({ ...voo, ExtendedMktQuote: { last: '637.02', last_time: '2026-12-16T09:01:13.174-0500' } })).get('VOO')!;
    expect(q.regular).toMatchObject({ price: 633.02, previousClose: 641.02, high52: 718.47, source: 'CNBC' });
    expect(new Date(q.regular.time).toISOString()).toBe('2026-12-15T21:00:00.000Z');
    expect(q.extended).toEqual({ price: 637.02, time: Date.parse('2026-12-16T14:01:13.174Z') });
  });
  it('handles no change, thousands separators and no trade outside regular hours', () => {
    const q = parseQuotes(reply({ ...voo, last: '1,633.02', change: 'UNCH', ExtendedMktQuote: null })).get('VOO')!;
    expect(q.regular).toMatchObject({ price: 1633.02, previousClose: 1633.02, change: 0 });
    expect(q.extended).toBeNull();
  });
  it('skips unknown tickers and prices that are not in dollars', () => {
    expect(parseQuotes(reply({ symbol: 'ZZZZQ', code: 1 }, { ...voo, currencyCode: 'CAD' })).size).toBe(0);
    expect(parseQuotes(null).size).toBe(0);
  });
});

describe('CNBC dates', () => {
  it('reads the next earnings date, whether it is an estimate, and the ex-dividend date', () => {
    const found = parseEvents(
      reply(
        { symbol: 'AAPL', EventData: { next_earnings_date: '01/27/2027(est)', div_ex_date: '11/12/2026' } },
        { symbol: 'WMT', EventData: { next_earnings_date: '02/18/2027' } },
        { symbol: 'VXX', EventData: { is_halted: 'N' } },
        { symbol: 'ZZZZQ', code: 1 }
      )
    );
    expect(found.get('AAPL')).toMatchObject([
      { kind: 'EARNINGS', date: '2027-01-27', estimated: true },
      { kind: 'EX_DIVIDEND', date: '2026-11-12', estimated: false }
    ]);
    expect(found.get('WMT')).toMatchObject([{ kind: 'EARNINGS', date: '2027-02-18', estimated: false }]);
    expect(found.get('VXX')).toEqual([]);
    expect(found.has('ZZZZQ')).toBe(false);
  });
});
