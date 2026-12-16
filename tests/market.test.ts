import { describe, expect, it } from 'vitest';
import { applyTrade, heldKeys, mergeQuote, tradingDay, type Quote } from '../shared/market';

const t = (key: string, type: string, quantity: number, date = '2024-01-02', user_id = 'u') => ({ user_id, key, type, date, quantity });

describe('tickers still held', () => {
  it('drops sold ones, counting splits and ignoring dust', () => {
    const held = heldKeys(
      [t('A', 'BUY', 1), t('B', 'BUY', 5), t('B', 'SELL', 4.9995), t('C', 'BUY', 1), t('C', 'SELL', 3, '2024-06-01'), t('D', 'BUY', 1), t('D', 'SELL', 4, '2024-06-01')],
      [{ key: 'C', date: '2024-03-01', ratio: 4 }, { key: 'D', date: '2024-03-01', ratio: 4 }]
    );
    expect([...held].sort()).toEqual(['A', 'C']);
  });
  it('keeps a ticker one person sold and another still holds', () => {
    expect([...heldKeys([t('A', 'BUY', 1), t('A', 'SELL', 1), t('A', 'BUY', 2, '2024-01-02', 'v')], [])]).toEqual(['A']);
  });
});

describe('prices outside regular hours', () => {
  const et = (s: string) => Date.parse(`${s}:00-05:00`);
  const close: Quote = { dataSource: 'YAHOO', symbol: 'VOO', price: 633, previousClose: 641, change: -8, changePct: -8 / 641, currency: 'USD', time: et('2026-12-15T16:00'), source: 'FINNHUB' };

  it('keeps a pre-market price when the next check still returns the last close', () => {
    const traded = applyTrade(close, 'VOO', { price: 640, time: et('2026-12-16T08:30') });
    expect(traded).toMatchObject({ price: 640, previousClose: 633, change: 7, source: 'STREAM' });
    expect(mergeQuote(traded, close, et('2026-12-16T08:35'))).toMatchObject({ price: 640, previousClose: 633, change: 7, source: 'STREAM' });
  });
  it('measures after-hours trades from the day before', () => {
    const traded = applyTrade(close, 'VOO', { price: 640, time: et('2026-12-15T17:00') });
    expect(mergeQuote(traded, close, et('2026-12-15T23:00'))).toMatchObject({ price: 640, previousClose: 641 });
  });
  it('takes the regular price again once it is the newer one', () => {
    const traded = applyTrade(close, 'VOO', { price: 640, time: et('2026-12-16T08:30') });
    const open = { ...close, price: 638, previousClose: 633, time: et('2026-12-16T09:31') };
    expect(mergeQuote(traded, open, et('2026-12-16T09:31'))).toMatchObject({ price: 638, previousClose: 633, source: 'FINNHUB' });
  });
  it('ignores a trade older than the price it has', () => {
    expect(applyTrade(close, 'VOO', { price: 600, time: et('2026-12-15T15:59') })).toBe(close);
  });
  it('starts a trading day at 4 am Eastern and skips weekends', () => {
    expect(tradingDay(et('2026-12-16T03:59'))).toBe(tradingDay(close.time));
    expect(tradingDay(et('2026-12-16T04:00'))).toBe(tradingDay(close.time) + 1);
    expect(tradingDay(et('2026-12-20T12:00'))).toBe(tradingDay(et('2026-12-18T12:00')));
    expect(tradingDay(et('2026-12-21T04:00'))).toBe(tradingDay(et('2026-12-18T12:00')) + 3);
  });
});
