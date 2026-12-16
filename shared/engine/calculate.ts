// The portfolio engine. Walks every calendar day from the first activity to `endDate`,
// applying splits, then that day's activities, then valuing what is held at the close.
//
// Design rules:
//  * Lots are tracked per account, so each account can use its own cost-basis method.
//  * Fees are part of cost basis (buys) and come off proceeds (sells), as brokers and tax forms do.
//  * Base-currency cost uses the exchange rate of the trade day (or the broker's own rate when given),
//    so currency gains show up in returns instead of being lost.
//  * Prices are as-traded (not split-adjusted) and splits change lot quantities on the split date,
//    so a split never shows as a fake jump in value or return.
//  * A holding with no market price is valued at its last trade price and flagged — never silently at cost.
//  * Time-weighted return counts buys at the start of the day and sells/dividends at the end,
//    which stays correct on the first day of a position and on the day it is fully sold.

import { addDays } from './dates';
import { applySplit, isZero, matchSell, openQuantity } from './lots';
import type {
  CostBasisMethod,
  DayPoint,
  EngineAccount,
  EngineActivity,
  EngineAsset,
  EngineInput,
  EngineResult,
  EngineWarning,
  Holding,
  HoldingSnapshot,
  IncomeEvent,
  Lot,
  PricePoint,
  RealizedEvent,
  WashSale
} from './types';

const EPS = 1e-9;

export class Series {
  private dates: string[];
  private values: number[];
  constructor(points: PricePoint[] = []) {
    const sorted = points
      .filter((p) => Number.isFinite(p.close) && p.close > 0)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    this.dates = sorted.map((p) => p.date);
    this.values = sorted.map((p) => p.close);
  }
  get length() {
    return this.dates.length;
  }
  get firstDate(): string | null {
    return this.dates[0] ?? null;
  }
  get lastDate(): string | null {
    return this.dates[this.dates.length - 1] ?? null;
  }
  /** Last value on or before `date`. */
  at(date: string): { value: number; date: string } | null {
    let lo = 0;
    let hi = this.dates.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.dates[mid] <= date) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found < 0 ? null : { value: this.values[found], date: this.dates[found] };
  }
  /** Like `at`, but falls back to the first value when `date` is before the series starts. */
  atOrFirst(date: string): { value: number; date: string } | null {
    return this.at(date) ?? (this.dates.length ? { value: this.values[0], date: this.dates[0] } : null);
  }
}

/** A dividend is usually paid within this many days of the date that decided who gets it. */
const PAYOUT_WINDOW_DAYS = 35;

/**
 * One day's growth factor. Income normally counts against the money invested that day. When most of the
 * position was sold just before the payment, it is measured against the position that earned it: otherwise
 * a dividend on a nearly closed position looks like a 100% gain, and one paid after a full sale is lost.
 */
class DayReturn {
  private recent: { date: string; value: number }[] = [];
  factor(date: string, prevValue: number, dayIn: number, value: number, dayOut: number, income: number): number {
    const from = addDays(date, -PAYOUT_WINDOW_DAYS);
    while (this.recent.length && this.recent[0].date < from) this.recent.shift();
    const invested = prevValue + dayIn;
    // Exposure, not turnover: buying and selling the same shares twice in a day does not double it.
    const exposure = Math.max(prevValue, value) || invested;
    if (exposure > EPS) this.recent.push({ date, value: exposure });
    const peak = income ? this.recent.reduce((m, r) => Math.max(m, r.value), 0) : 0;
    if (!income || invested >= peak / 2) return invested > EPS ? (value + dayOut + income) / invested : 1;
    return (invested > EPS ? (value + dayOut) / invested : 1) * (1 + income / peak);
  }
}

interface AssetState {
  key: string;
  asset: EngineAsset;
  byAccount: Map<string, Lot[]>;
  qty: number;
  costBase: number;
  costAsset: number;
  lastTradePrice: number | null;
  firstBuyDate: string | null;
  hadActivity: boolean;
  // lifetime counters (base currency)
  cumIn: number;
  cumOut: number;
  cumInc: number;
  cumRealized: number;
  fees: number;
  standaloneFees: number;
  income: number;
  // daily
  dayIn: number;
  dayOut: number;
  dayInc: number;
  prevValue: number;
  /** Shares held before today's trades, after today's splits. */
  openQty: number;
  value: number;
  valueAsset: number;
  price: number | null;
  priceDate: string | null;
  priceSource: Holding['priceSource'];
  twr: number;
  returns: DayReturn;
  snapshots: Record<string, HoldingSnapshot>;
  splitIdx: number;
}

interface LiabilityState {
  key: string;
  asset: EngineAsset;
  qty: number;
  lastPrice: number;
  value: number;
}

const TYPE_RANK: Record<string, number> = {
  DEPOSIT: 0,
  BUY: 1,
  SELL: 2,
  DIVIDEND: 3,
  INTEREST: 4,
  FEE: 5,
  LIABILITY: 6,
  WITHDRAWAL: 7
};

export function sortActivities(list: EngineActivity[]): EngineActivity[] {
  return [...list].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.order !== b.order) return a.order - b.order;
    return (TYPE_RANK[a.type] ?? 9) - (TYPE_RANK[b.type] ?? 9);
  });
}

function amountOf(a: EngineActivity): number {
  // Quantity × unit price. Some sources record cash events as quantity 0 with the amount in the price.
  return a.quantity > 0 ? a.quantity * a.unitPrice : a.unitPrice;
}

export function calculate(input: EngineInput): EngineResult {
  const base = input.baseCurrency;
  const warnings: EngineWarning[] = [];
  const warned = new Set<string>();
  const warn = (w: EngineWarning) => {
    const k = `${w.code}|${w.assetKey ?? ''}|${w.activityId ?? ''}|${w.code === 'NO_FX' ? w.message : ''}`;
    if (warned.has(k)) return;
    warned.add(k);
    warnings.push(w);
  };

  const accounts = new Map<string, EngineAccount>(input.accounts.map((a) => [a.id, a]));
  const live = input.live ?? {};

  // ---- market data lookups -------------------------------------------------
  const priceSeries = new Map<string, Series>();
  for (const [k, pts] of Object.entries(input.prices)) priceSeries.set(k, new Series(pts));
  const fxSeries = new Map<string, Series>();
  for (const [k, pts] of Object.entries(input.fx)) fxSeries.set(k.toUpperCase(), new Series(pts));

  let fxMemo = new Map<string, number>();
  const directFx = (from: string, to: string, date: string): number | null => {
    const d = fxSeries.get(from + to)?.atOrFirst(date);
    if (d) return d.value;
    const inv = fxSeries.get(to + from)?.atOrFirst(date);
    if (inv) return 1 / inv.value;
    return null;
  };
  const fx = (from: string, to: string, date: string): number => {
    if (!from || !to || from === to) return 1;
    const memoKey = from + to + date;
    const hit = fxMemo.get(memoKey);
    if (hit !== undefined) return hit;
    let r = directFx(from, to, date);
    if (r === null && from !== 'USD' && to !== 'USD') {
      const a = directFx(from, 'USD', date);
      const b = directFx('USD', to, date);
      if (a !== null && b !== null) r = a * b;
    }
    if (r === null) {
      warn({ code: 'NO_FX', message: `No exchange rate for ${from} → ${to}; using 1.`, date });
      r = 1;
    }
    fxMemo.set(memoKey, r);
    return r;
  };

  // ---- activities ------------------------------------------------------------
  const activities = sortActivities(
    input.activities.filter((a) => {
      if (!accounts.has(a.accountId)) {
        warn({ code: 'UNKNOWN_ACCOUNT', message: `Activity on ${a.date} belongs to an unknown account.`, activityId: a.id });
        return false;
      }
      if (a.date > input.endDate) return false;
      return true;
    })
  );

  const assets = new Map<string, AssetState>();
  const liabilities = new Map<string, LiabilityState>();

  const getAsset = (key: string, fallbackCurrency: string): EngineAsset => {
    const known = input.assets[key];
    if (known) return known;
    warn({ code: 'UNKNOWN_ASSET', message: `No profile for ${key}; assuming ${fallbackCurrency}.`, assetKey: key });
    const [dataSource, ...rest] = key.split(':');
    return {
      key,
      dataSource,
      symbol: rest.join(':'),
      name: rest.join(':'),
      currency: fallbackCurrency,
      assetClass: null,
      assetSubClass: null
    };
  };

  const assetState = (key: string, fallbackCurrency: string): AssetState => {
    let s = assets.get(key);
    if (!s) {
      s = {
        key,
        asset: getAsset(key, fallbackCurrency),
        byAccount: new Map(),
        qty: 0,
        costBase: 0,
        costAsset: 0,
        lastTradePrice: null,
        firstBuyDate: null,
        hadActivity: false,
        cumIn: 0,
        cumOut: 0,
        cumInc: 0,
        cumRealized: 0,
        fees: 0,
        standaloneFees: 0,
        income: 0,
        dayIn: 0,
        dayOut: 0,
        dayInc: 0,
        prevValue: 0,
        openQty: 0,
        value: 0,
        valueAsset: 0,
        price: null,
        priceDate: null,
        priceSource: 'NONE',
        twr: 1,
        returns: new DayReturn(),
        snapshots: {},
        splitIdx: 0
      };
      assets.set(key, s);
    }
    return s;
  };

  const recompute = (s: AssetState) => {
    let q = 0;
    let cb = 0;
    let ca = 0;
    for (const lots of s.byAccount.values()) {
      for (const l of lots) {
        q += l.quantity;
        cb += l.costBase;
        ca += l.costAsset;
      }
    }
    s.qty = isZero(q) ? 0 : q;
    s.costBase = s.qty === 0 ? 0 : cb;
    s.costAsset = s.qty === 0 ? 0 : ca;
  };

  const splitCache = new Map<string, { date: string; ratio: number }[]>();
  const splitsFor = (key: string) => {
    let list = splitCache.get(key);
    if (!list) {
      list = (input.splits[key] ?? [])
        .filter((s) => s.ratio > 0 && Number.isFinite(s.ratio) && s.ratio !== 1)
        .sort((a, b) => (a.date < b.date ? -1 : 1));
      splitCache.set(key, list);
    }
    return list;
  };

  // ---- cash ----------------------------------------------------------------------
  const cash = new Map<string, number>();
  const balanceIdx = new Map<string, number>();
  const sortedBalances = new Map<string, { date: string; value: number }[]>();
  for (const a of input.accounts) {
    cash.set(a.id, 0);
    balanceIdx.set(a.id, 0);
    sortedBalances.set(a.id, [...a.balances].sort((x, y) => (x.date < y.date ? -1 : 1)));
  }
  const addCash = (accountId: string, amount: number, currency: string, date: string) => {
    const acc = accounts.get(accountId)!;
    if (acc.cashMode !== 'LEDGER') return;
    cash.set(accountId, (cash.get(accountId) ?? 0) + amount * fx(currency, acc.currency, date));
  };

  // ---- timeline ---------------------------------------------------------------------
  const firstDates = [
    activities[0]?.date,
    ...input.accounts.flatMap((a) => (a.balances.length ? [sortedBalances.get(a.id)![0].date] : []))
  ].filter(Boolean) as string[];
  const startDate = firstDates.length ? firstDates.sort()[0] : null;

  const result: EngineResult = {
    baseCurrency: base,
    startDate,
    endDate: input.endDate,
    days: [],
    holdings: [],
    closedHoldings: [],
    liabilities: [],
    cash: [],
    realized: [],
    washSales: [],
    income: [],
    assetDays: [],
    warnings
  };
  if (!startDate) return result;

  const checkpoints = new Set(input.checkpoints ?? []);
  let actIdx = 0;
  let twr = 1;
  let twrPrice = 1;
  const returns = new DayReturn();
  let prevValue = 0;
  const end = input.endDate;

  for (let t = startDate; t <= end; t = addDays(t, 1)) {
    fxMemo = new Map();
    const isLast = t === end;

    // 1. Splits that take effect today (ex-date), before the day's trades. A split dated on or before
    //    the first buy is already reflected in the trade prices, so it is skipped.
    for (const s of assets.values()) {
      const splits = splitsFor(s.key);
      while (s.splitIdx < splits.length && splits[s.splitIdx].date <= t) {
        const sp = splits[s.splitIdx++];
        if (s.firstBuyDate && sp.date > s.firstBuyDate) {
          for (const lots of s.byAccount.values()) applySplit(lots, sp.ratio);
          if (s.lastTradePrice !== null) s.lastTradePrice /= sp.ratio;
          recompute(s);
        }
      }
    }

    const qtyAtOpen = new Map<string, number>();
    for (const s of assets.values()) {
      qtyAtOpen.set(s.key, s.qty);
      s.openQty = s.qty;
      s.dayIn = 0;
      s.dayOut = 0;
      s.dayInc = 0;
    }
    let dayFees = 0;
    let dayRealized = 0;
    let dayDivInt = 0;
    let dayStandaloneFee = 0;
    let dayDeposits = 0;

    // 2. Activities.
    while (actIdx < activities.length && activities[actIdx].date === t) {
      buysBeforeShortSell(actIdx);
      const a = activities[actIdx++];
      const acc = accounts.get(a.accountId)!;
      const rateBase = a.fxRate && a.fxRate > 0 ? a.fxRate : fx(a.currency, base, t);

      switch (a.type) {
        case 'BUY': {
          if (!a.assetKey || !(a.quantity > 0)) {
            warn({ code: 'UNKNOWN_ASSET', message: `Buy on ${t} has no symbol or quantity; skipped.`, activityId: a.id });
            break;
          }
          const s = assetState(a.assetKey, a.currency);
          // Splits dated before the first buy are already reflected in the trade price.
          if (!s.firstBuyDate) {
            const splits = splitsFor(s.key);
            while (s.splitIdx < splits.length && splits[s.splitIdx].date <= t) s.splitIdx++;
          }
          const rateAsset = a.currency === s.asset.currency ? 1 : fx(a.currency, s.asset.currency, t);
          const cost = a.quantity * a.unitPrice + a.fee;
          const lot: Lot = {
            id: a.id,
            accountId: a.accountId,
            assetKey: s.key,
            date: t,
            quantity: a.quantity,
            originalQuantity: a.quantity,
            costAsset: cost * rateAsset,
            costBase: cost * rateBase
          };
          if (!s.byAccount.has(a.accountId)) s.byAccount.set(a.accountId, []);
          s.byAccount.get(a.accountId)!.push(lot);
          s.qty += a.quantity;
          s.costBase += lot.costBase;
          s.costAsset += lot.costAsset;
          s.lastTradePrice = a.unitPrice * rateAsset;
          s.firstBuyDate ??= t;
          s.hadActivity = true;
          s.dayIn += lot.costBase;
          s.cumIn += lot.costBase;
          s.fees += a.fee * rateBase;
          dayFees += a.fee * rateBase;
          addCash(a.accountId, -cost, a.currency, t);
          break;
        }
        case 'SELL': {
          if (!a.assetKey || !(a.quantity > 0)) {
            warn({ code: 'UNKNOWN_ASSET', message: `Sell on ${t} has no symbol or quantity; skipped.`, activityId: a.id });
            break;
          }
          const s = assetState(a.assetKey, a.currency);
          const rateAsset = a.currency === s.asset.currency ? 1 : fx(a.currency, s.asset.currency, t);
          const proceeds = a.quantity * a.unitPrice - a.fee;
          const proceedsBaseAll = proceeds * rateBase;
          const lots = s.byAccount.get(a.accountId) ?? [];
          const method: CostBasisMethod = acc.costBasisMethod;
          const m = matchSell(lots, a.quantity, method, t, proceedsBaseAll / a.quantity, a.lotSelection);
          if (m.badSelection.length) {
            warn({
              code: 'BAD_LOT_SELECTION',
              message: `Sell on ${t} names lots that are not open; those shares were sold ${method === 'SPECIFIC' ? 'FIFO' : method}.`,
              activityId: a.id,
              assetKey: s.key
            });
          }
          if (m.unmatchedQuantity > 0) {
            warn({
              code: 'OVERSELL',
              message: `Sell of ${a.quantity} ${s.asset.symbol} on ${t} is more than the ${round(m.matchedQuantity)} held in ${acc.name}. Only the shares held were counted.`,
              activityId: a.id,
              assetKey: s.key,
              date: t
            });
          }
          const f = a.quantity > 0 ? m.matchedQuantity / a.quantity : 0;
          const proceedsBase = proceedsBaseAll * f;
          const proceedsAsset = proceeds * rateAsset * f;
          const gainBase = proceedsBase - m.costBase;
          recompute(s);
          s.lastTradePrice = a.unitPrice * rateAsset;
          s.hadActivity = true;
          s.dayOut += proceedsBase;
          s.cumOut += proceedsBase;
          s.cumRealized += gainBase;
          s.fees += a.fee * rateBase * f;
          dayFees += a.fee * rateBase * f;
          dayRealized += gainBase;
          if (m.matchedQuantity > 0) {
            const ev: RealizedEvent = {
              activityId: a.id,
              accountId: a.accountId,
              assetKey: s.key,
              date: t,
              quantity: m.matchedQuantity,
              proceedsAsset,
              proceedsBase,
              costAsset: m.costAsset,
              costBase: m.costBase,
              gainAsset: proceedsAsset - m.costAsset,
              gainBase,
              shortTermGainBase: m.matched.filter((x) => x.term === 'SHORT').reduce((x, y) => x + y.gainBase, 0),
              longTermGainBase: m.matched.filter((x) => x.term === 'LONG').reduce((x, y) => x + y.gainBase, 0),
              method,
              lots: m.matched
            };
            result.realized.push(ev);
          }
          addCash(a.accountId, proceeds * f, a.currency, t);
          break;
        }
        case 'DIVIDEND':
        case 'INTEREST': {
          const gross = amountOf(a);
          const net = gross - a.fee;
          const ev: IncomeEvent = {
            activityId: a.id,
            accountId: a.accountId,
            assetKey: a.assetKey,
            date: t,
            type: a.type,
            grossBase: gross * rateBase,
            feeBase: a.fee * rateBase,
            netBase: net * rateBase,
            netAsset: net,
            perShare: null
          };
          if (a.assetKey) {
            const s = assetState(a.assetKey, a.currency);
            // Often recorded as 1 × the whole payment, or as the shares it bought. It is an amount per
            // share only when the quantity is what was held.
            const held = [s.qty, qtyAtOpen.get(s.key) ?? s.qty];
            if (held.some((q) => q > 0 && Math.abs(a.quantity - q) <= q * 0.02)) ev.perShare = a.unitPrice;
            ev.netAsset = net * (a.currency === s.asset.currency ? 1 : fx(a.currency, s.asset.currency, t));
            s.dayInc += net * rateBase;
            s.cumInc += net * rateBase;
            s.income += net * rateBase;
            s.fees += a.fee * rateBase;
            s.hadActivity = true;
            dayDivInt += net * rateBase;
          }
          dayFees += a.fee * rateBase;
          result.income.push(ev);
          addCash(a.accountId, net, a.currency, t);
          break;
        }
        case 'FEE': {
          const amount = a.fee + (a.quantity > 0 ? a.quantity * a.unitPrice : a.unitPrice);
          if (a.assetKey) {
            const s = assetState(a.assetKey, a.currency);
            s.dayInc -= amount * rateBase;
            s.cumInc -= amount * rateBase;
            s.standaloneFees += amount * rateBase;
            s.fees += amount * rateBase;
            dayStandaloneFee += amount * rateBase;
          }
          dayFees += amount * rateBase;
          addCash(a.accountId, -amount, a.currency, t);
          break;
        }
        case 'LIABILITY': {
          const key = a.assetKey ?? `MANUAL:liability-${a.id}`;
          let l = liabilities.get(key);
          if (!l) {
            const asset = input.assets[key] ?? {
              key,
              dataSource: 'MANUAL',
              symbol: key,
              name: 'Liability',
              currency: a.currency,
              assetClass: null,
              assetSubClass: 'LOAN' as const
            };
            l = { key, asset, qty: 0, lastPrice: 0, value: 0 };
            liabilities.set(key, l);
          }
          const rateAsset = a.currency === l.asset.currency ? 1 : fx(a.currency, l.asset.currency, t);
          l.qty += a.quantity > 0 ? a.quantity : 1;
          l.lastPrice = a.unitPrice * rateAsset;
          break;
        }
        case 'DEPOSIT':
        case 'WITHDRAWAL': {
          const amount = amountOf(a) * (a.type === 'DEPOSIT' ? 1 : -1);
          dayDeposits += amount * rateBase;
          addCash(a.accountId, amount, a.currency, t);
          break;
        }
      }
    }

    for (const w of input.washSales ?? []) if (w.date === t) dayRealized += applyWashSale(w, t);

    // 3. Recorded balances override the running cash total (end-of-day balance).
    for (const acc of input.accounts) {
      const list = sortedBalances.get(acc.id)!;
      let i = balanceIdx.get(acc.id)!;
      while (i < list.length && list[i].date <= t) {
        cash.set(acc.id, list[i].value);
        i++;
      }
      balanceIdx.set(acc.id, i);
    }

    // 4. Value at the close.
    let value = 0;
    let cost = 0;
    let dayIn = 0;
    let dayOut = 0;
    for (const s of assets.values()) {
      dayIn += s.dayIn;
      dayOut += s.dayOut;
      s.prevValue = s.value;
      s.value = 0;
      s.valueAsset = 0;
      if (s.qty > 0) {
        const p = priceOn(s, t, isLast);
        s.valueAsset = s.qty * p;
        s.value = s.valueAsset * fx(s.asset.currency, base, t);
        value += s.value;
        cost += s.costBase;
      }
      s.twr *= s.returns.factor(t, s.prevValue, s.dayIn, s.value, s.dayOut, s.dayInc);
      if (checkpoints.has(t)) {
        s.snapshots[t] = {
          value: s.value,
          cost: s.costBase,
          cumInflow: s.cumIn,
          cumOutflow: s.cumOut,
          cumIncome: s.cumInc,
          cumRealized: s.cumRealized,
          quantity: s.qty
        };
      }
    }

    const income = dayDivInt - dayStandaloneFee;
    const denom = prevValue + dayIn;
    twr *= returns.factor(t, prevValue, dayIn, value, dayOut, income);
    if (denom > EPS) twrPrice *= (value + dayOut - dayStandaloneFee) / denom;
    prevValue = value;

    let cashBase = 0;
    for (const acc of input.accounts) cashBase += (cash.get(acc.id) ?? 0) * fx(acc.currency, base, t);

    let liab = 0;
    for (const l of liabilities.values()) {
      const ps = priceSeries.get(l.key)?.at(t);
      const p = ps ? ps.value : l.lastPrice;
      l.value = l.qty * p * fx(l.asset.currency, base, t);
      liab += l.value;
    }

    const point: DayPoint = {
      date: t,
      value,
      cost,
      inflow: dayIn,
      outflow: dayOut,
      income,
      fees: dayFees,
      realized: dayRealized,
      cash: cashBase,
      liabilities: liab,
      netWorth: value + cashBase - liab,
      deposits: dayDeposits,
      twr,
      twrPrice
    };
    result.days.push(point);

    if (input.trackAsset) {
      const s = assets.get(input.trackAsset);
      if (s) {
        result.assetDays.push({
          date: t,
          quantity: s.qty,
          price: s.qty > 0 ? s.valueAsset / s.qty : s.lastTradePrice,
          valueBase: s.value,
          avgCostAsset: s.qty > 0 ? s.costAsset / s.qty : null
        });
      }
    }
  }

  // ---- results ---------------------------------------------------------------------------
  for (const s of assets.values()) {
    if (!s.hadActivity) continue;
    const accountsOut: Holding['accounts'] = [];
    const openLots: Lot[] = [];
    for (const [accountId, lots] of s.byAccount) {
      const q = openQuantity(lots);
      if (q <= EPS) continue;
      const cb = lots.reduce((x, l) => x + l.costBase, 0);
      accountsOut.push({ accountId, quantity: q, costBase: cb, valueBase: s.qty > 0 ? (s.value * q) / s.qty : 0 });
      for (const l of lots) if (l.quantity > EPS) openLots.push({ ...l });
    }
    const unrealizedBase = s.qty > 0 ? s.value - s.costBase : 0;
    const totalReturnBase = unrealizedBase + s.cumRealized + s.income - s.standaloneFees;

    // Day change: market move since the previous close, plus today's trades at their own prices.
    const q = live[s.key];
    let dayChangeBase = s.value + s.dayOut + s.dayInc - (s.prevValue + s.dayIn);
    let previousClose: number | null = null;
    if (q?.previousClose && q.previousClose > 0 && s.qty > 0) {
      previousClose = q.previousClose;
      // The quote's own close, not the last stored value, which can be an old trade price when history is missing.
      const rate = fx(s.asset.currency, base, end);
      const traded = s.dayIn > 0 || s.dayOut > 0;
      dayChangeBase = traded
        ? s.value + s.dayOut + s.dayInc - (s.openQty * q.previousClose * rate + s.dayIn)
        : s.qty * (s.price! - q.previousClose) * rate;
    }
    const startValue = s.value - dayChangeBase;
    const holding: Holding = {
      assetKey: s.key,
      asset: s.asset,
      quantity: s.qty,
      price: s.price ?? s.lastTradePrice ?? 0,
      priceDate: s.priceDate,
      priceSource: s.priceSource,
      previousClose,
      valueAsset: s.valueAsset,
      valueBase: s.value,
      costAsset: s.costAsset,
      costBase: s.costBase,
      avgCostAsset: s.qty > 0 ? s.costAsset / s.qty : 0,
      unrealizedAsset: s.qty > 0 ? s.valueAsset - s.costAsset : 0,
      unrealizedBase,
      realizedBase: s.cumRealized,
      incomeBase: s.income,
      feesBase: s.fees,
      totalInvestedBase: s.cumIn,
      totalReturnBase,
      totalReturnPct: s.cumIn > EPS ? totalReturnBase / s.cumIn : 0,
      twr: s.twr - 1,
      dayChangeBase: s.qty > 0 ? dayChangeBase : 0,
      dayChangePct: s.qty > 0 && startValue > EPS ? dayChangeBase / startValue : 0,
      firstBuyDate: s.firstBuyDate,
      accounts: accountsOut,
      lots: openLots,
      isClosed: s.qty <= 0,
      cumInflow: s.cumIn,
      cumOutflow: s.cumOut,
      cumIncome: s.cumInc,
      snapshots: s.snapshots
    };
    if (holding.isClosed) result.closedHoldings.push(holding);
    else result.holdings.push(holding);

    if (s.qty > 0 && s.priceSource === 'TRADE') {
      warn({
        code: 'NO_PRICE',
        message: `No market price for ${s.asset.symbol}; valued at your last trade price (${round(s.price ?? 0)} ${s.asset.currency}).`,
        assetKey: s.key
      });
    } else if (
      s.qty > 0 &&
      s.priceSource === 'MARKET' &&
      s.priceDate &&
      s.asset.dataSource !== 'MANUAL' &&
      s.priceDate < addDays(end, -7)
    ) {
      warn({
        code: 'STALE_PRICE',
        message: `Latest price for ${s.asset.symbol} is from ${s.priceDate}.`,
        assetKey: s.key,
        date: s.priceDate
      });
    }
  }
  result.holdings.sort((a, b) => b.valueBase - a.valueBase);
  result.closedHoldings.sort((a, b) => b.realizedBase - a.realizedBase);
  result.liabilities = [...liabilities.values()].map((l) => ({ assetKey: l.key, name: l.asset.name, valueBase: l.value }));
  result.cash = input.accounts.map((a) => {
    const bal = cash.get(a.id) ?? 0;
    return { accountId: a.id, currency: a.currency, balance: bal, balanceBase: bal * fx(a.currency, base, end) };
  });
  return result;

  // Moves a disallowed loss out of the realized result and into the cost of the open lots, spread by shares.
  function applyWashSale(w: WashSale, t: string): number {
    const s = assets.get(w.assetKey);
    const lots = s?.byAccount.get(w.accountId) ?? [];
    const held = openQuantity(lots);
    if (!s || held <= EPS) {
      warn({
        code: 'UNUSED_WASH_SALE',
        message: `The wash-sale adjustment of ${w.amount} on ${w.date} was not used: no ${s?.asset.symbol ?? w.assetKey} shares were held that day.`,
        assetKey: w.assetKey,
        date: w.date
      });
      return 0;
    }
    const amountBase = w.amount * fx(s.asset.currency, base, t);
    for (const l of lots) {
      l.costAsset += (w.amount * l.quantity) / held;
      l.costBase += (amountBase * l.quantity) / held;
    }
    recompute(s);
    s.cumRealized += amountBase;
    result.washSales.push({ accountId: w.accountId, assetKey: w.assetKey, date: t, amountBase });
    return amountBase;
  }

  // When a sell is larger than the position and the order within the day is not recorded, a buy of the
  // same asset in the same account that day must have come first: move it ahead of the sell.
  function buysBeforeShortSell(at: number) {
    const sell = activities[at];
    if (sell.type !== 'SELL' || !sell.assetKey) return;
    let held = openQuantity(assets.get(sell.assetKey)?.byAccount.get(sell.accountId) ?? []);
    let insertAt = at;
    for (let j = at + 1; j < activities.length && activities[j].date === sell.date; j++) {
      if (held + EPS >= sell.quantity) return;
      const b = activities[j];
      if (b.type !== 'BUY' || b.assetKey !== sell.assetKey || b.accountId !== sell.accountId) continue;
      if (sell.timed && b.timed) continue; // both times are known: the order is real
      activities.splice(j, 1);
      activities.splice(insertAt++, 0, b);
      held += b.quantity;
    }
  }

  // Price used to value `s` at the close of `t`, in the asset currency, as traded on `t`.
  function priceOn(s: AssetState, t: string, isLast: boolean): number {
    const q = live[s.key];
    if (isLast && q && q.price > 0) {
      s.price = q.price;
      s.priceDate = t;
      s.priceSource = 'LIVE';
      return q.price;
    }
    const m = priceSeries.get(s.key)?.at(t);
    if (m && s.firstBuyDate) {
      // A market close from before a split we have since applied must be scaled to today's units.
      let p = m.value;
      if (m.date < t) {
        for (const sp of splitsFor(s.key)) if (sp.date > m.date && sp.date <= t) p /= sp.ratio;
      }
      // Ignore market data from before the first trade: the trade price is better information.
      if (m.date >= s.firstBuyDate || s.lastTradePrice === null) {
        s.price = p;
        s.priceDate = m.date;
        s.priceSource = 'MARKET';
        return p;
      }
    }
    if (s.lastTradePrice !== null) {
      s.price = s.lastTradePrice;
      s.priceDate = null;
      s.priceSource = 'TRADE';
      return s.lastTradePrice;
    }
    s.price = 0;
    s.priceSource = 'NONE';
    return 0;
  }
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
