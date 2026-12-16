// Turns the database into engine input, caches engine results, and derives every portfolio view.

import {
  addDays,
  benchmarkSeries,
  calculate,
  diffDays,
  maxDrawdown,
  monthlyReturns,
  rangeBaseline,
  rangeEnd,
  RANGES,
  summarize,
  todayIn,
  volatility,
  yearlyReturns,
  type CostBasisMethod,
  type CashMode,
  type EngineActivity,
  type EngineAsset,
  type EngineInput,
  type EngineResult,
  type Holding,
  type LiveQuote,
  type PricePoint,
  type Split
} from '../shared/engine';
import { marketOf, regionOf, ASSET_CLASS_LABELS, ASSET_SUB_CLASS_LABELS } from '../shared/geo';
import type { UserSettings } from '../shared/settings';
import { all, get, type Row } from './db';
import type { AuthUser } from './auth';
import { cachedQuote } from './market';
import { getPriceVersion } from './prices';

export interface Filters {
  accounts?: string[];
  tags?: string[];
  assetClasses?: string[];
  symbols?: string[];
}

export interface AssetInfo extends EngineAsset {
  sector: string | null;
  industry: string | null;
  country: string | null;
  sectors: { name: string; weight: number }[];
  countries: { name: string; weight: number }[];
  topHoldings: { symbol: string | null; name: string; weight: number }[];
  exchange: string | null;
  url: string | null;
}

export function assetFromRow(r: Row): AssetInfo {
  const o = safeJson(r.overrides, {}) as Record<string, any>;
  const key = `${r.data_source}:${r.symbol}`;
  return {
    key,
    dataSource: r.data_source,
    symbol: r.symbol,
    name: o.name ?? r.name ?? r.symbol,
    currency: r.currency,
    assetClass: o.assetClass ?? r.asset_class ?? null,
    assetSubClass: o.assetSubClass ?? r.asset_sub_class ?? null,
    sector: r.sector ?? null,
    industry: r.industry ?? null,
    country: o.country ?? r.country ?? null,
    sectors: o.sectors ?? safeJson(r.sectors, []),
    countries: o.countries ?? safeJson(r.countries, []),
    topHoldings: safeJson(r.top_holdings, []),
    exchange: r.exchange ?? null,
    url: r.url ?? null
  };
}

export function safeJson<T>(s: string | null | undefined, def: T): T {
  if (!s) return def;
  try {
    return JSON.parse(s) as T;
  } catch {
    return def;
  }
}

export function activityRowToEngine(r: Row): EngineActivity {
  // Order within a day: explicit time first, then the order activities were entered.
  const [h, m] = (r.time ?? '').split(':').map(Number);
  const minutes = Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : 0;
  return {
    id: r.id,
    accountId: r.account_id,
    type: r.type,
    assetKey: r.symbol ? `${r.data_source}:${r.symbol}` : null,
    date: r.date,
    order: minutes * 1e9 + Number(r.seq),
    timed: !!r.time,
    quantity: r.quantity,
    unitPrice: r.unit_price,
    fee: r.fee,
    currency: r.currency,
    fxRate: r.fx_rate,
    lotSelection: safeJson(r.lot_selection, null)
  };
}

// ---- engine input ------------------------------------------------------------------------------

export interface Context {
  input: EngineInput;
  accounts: Row[];
  assets: Record<string, AssetInfo>;
  settings: UserSettings;
  end: string;
}

export function buildContext(user: AuthUser, filters: Filters = {}, trackAsset: string | null = null): Context {
  const settings = user.settings;
  const end = todayIn(settings.timeZone);
  let accounts = all('SELECT * FROM accounts WHERE user_id = ? ORDER BY name', user.id);
  if (filters.accounts?.length) accounts = accounts.filter((a) => filters.accounts!.includes(a.id));
  else accounts = accounts.filter((a) => !a.is_excluded);
  const accountIds = new Set(accounts.map((a) => a.id));

  let rows = all('SELECT * FROM activities WHERE user_id = ? AND is_draft = 0', user.id).filter((r) => accountIds.has(r.account_id));
  if (filters.tags?.length) {
    const tagged = new Set(
      all<{ activity_id: string }>(
        `SELECT activity_id FROM activity_tags WHERE tag_id IN (${filters.tags.map(() => '?').join(',')})`,
        ...filters.tags
      ).map((r) => r.activity_id)
    );
    rows = rows.filter((r) => tagged.has(r.id));
  }

  const keys = new Set<string>();
  for (const r of rows) if (r.symbol) keys.add(`${r.data_source}:${r.symbol}`);
  const assets: Record<string, AssetInfo> = {};
  for (const k of keys) {
    const i = k.indexOf(':');
    const a = get('SELECT * FROM assets WHERE data_source = ? AND symbol = ?', k.slice(0, i), k.slice(i + 1));
    if (a) assets[k] = assetFromRow(a);
  }
  if (filters.assetClasses?.length) {
    rows = rows.filter((r) => {
      if (!r.symbol) return false;
      return filters.assetClasses!.includes(assets[`${r.data_source}:${r.symbol}`]?.assetClass ?? 'UNKNOWN');
    });
  }
  if (filters.symbols?.length) rows = rows.filter((r) => r.symbol && filters.symbols!.includes(`${r.data_source}:${r.symbol}`));
  const cashIncluded = !filters.assetClasses?.length && !filters.symbols?.length && !filters.tags?.length;

  const activities = rows.map(activityRowToEngine);
  const first = activities.reduce((m, a) => (a.date < m ? a.date : m), end);
  const from = addDays(first, -15);

  const prices: Record<string, PricePoint[]> = {};
  const splits: Record<string, Split[]> = {};
  const live: Record<string, LiveQuote> = {};
  for (const k of keys) {
    const i = k.indexOf(':');
    const ds = k.slice(0, i);
    const sym = k.slice(i + 1);
    prices[k] = all<PricePoint>('SELECT date, close FROM prices WHERE data_source = ? AND symbol = ? AND date >= ? ORDER BY date', ds, sym, from);
    splits[k] = all<Split>('SELECT date, ratio FROM splits WHERE data_source = ? AND symbol = ? ORDER BY date', ds, sym);
    const q = cachedQuote(k);
    if (q && q.price > 0 && Date.now() - q.time < 4 * 86_400_000) live[k] = { price: q.price, previousClose: q.previousClose, time: q.time };
  }

  const fx: Record<string, PricePoint[]> = {};
  for (const r of all<{ symbol: string }>("SELECT DISTINCT symbol FROM prices WHERE data_source = 'FX'")) {
    fx[r.symbol] = all<PricePoint>("SELECT date, close FROM prices WHERE data_source = 'FX' AND symbol = ? AND date >= ? ORDER BY date", r.symbol, from);
  }

  // Adjustments need every lot of a holding, which a tag filter hides.
  const washSales = filters.tags?.length
    ? []
    : all('SELECT * FROM wash_sales WHERE user_id = ?', user.id)
        .map((w) => ({ id: w.id, accountId: w.account_id, assetKey: `${w.data_source}:${w.symbol}`, date: w.date, amount: w.amount }))
        .filter((w) => accountIds.has(w.accountId) && rows.some((r) => `${r.data_source}:${r.symbol}` === w.assetKey));

  const balances = (id: string) =>
    cashIncluded ? all<{ date: string; value: number }>('SELECT date, value FROM account_balances WHERE account_id = ? ORDER BY date', id) : [];

  const input: EngineInput = {
    baseCurrency: settings.baseCurrency,
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      currency: a.currency,
      costBasisMethod: a.cost_basis_method as CostBasisMethod,
      cashMode: (cashIncluded ? a.cash_mode : 'BALANCES') as CashMode,
      balances: balances(a.id)
    })),
    assets,
    washSales,
    activities: cashIncluded ? activities : activities.filter((a) => a.type !== 'DEPOSIT' && a.type !== 'WITHDRAWAL'),
    splits,
    prices,
    fx,
    live,
    endDate: end,
    checkpoints: RANGES.filter((r) => r.id !== 'MAX').map((r) => rangeBaseline(r.id, end, null)),
    trackAsset
  };
  return { input, accounts, assets, settings, end };
}

// ---- cached compute ----------------------------------------------------------------------------

const cache = new Map<string, { at: number; ctx: Context; result: EngineResult }>();

export function compute(user: AuthUser, filters: Filters = {}, trackAsset: string | null = null) {
  // Live prices move constantly; results are reused for 10 seconds.
  const bucket = Math.floor(Date.now() / 10_000);
  const key = JSON.stringify([user.id, user.dataVersion, getPriceVersion(), bucket, filters, trackAsset, user.settings.baseCurrency, user.settings.timeZone]);
  const hit = cache.get(key);
  if (hit) return hit;
  const ctx = buildContext(user, filters, trackAsset);
  const result = calculate(ctx.input);
  const entry = { at: Date.now(), ctx, result };
  cache.set(key, entry);
  if (cache.size > 30) cache.delete(cache.keys().next().value!);
  return entry;
}

// ---- views -------------------------------------------------------------------------------------

function slimHolding(h: Holding, range: string, end: string, first: string | null) {
  const { snapshots, lots, ...rest } = h;
  const baseline = rangeBaseline(range, end, first);
  const s = snapshots[baseline];
  // Contribution over the range: value change net of money moved in or out, plus income.
  const start = s ?? { value: 0, cumInflow: 0, cumOutflow: 0, cumIncome: 0, cumRealized: 0, cost: 0, quantity: 0 };
  const contribution =
    range === 'MAX'
      ? h.totalReturnBase
      : h.valueBase - start.value - (h.cumInflow - start.cumInflow) + (h.cumOutflow - start.cumOutflow) + (h.cumIncome - start.cumIncome);
  return {
    ...rest,
    lotCount: lots.length,
    fxToBase: h.valueAsset > 0 ? h.valueBase / h.valueAsset : null,
    contribution
  };
}

export function summary(user: AuthUser, filters: Filters, range: string) {
  const { ctx, result } = compute(user, filters);
  const end = rangeEnd(range, ctx.end);
  const baseline = rangeBaseline(range, ctx.end, result.startDate);
  const period = summarize(result.days, baseline, end);
  const inRange = result.days.filter((d) => d.date > baseline && d.date <= end);
  const last = result.days[result.days.length - 1];
  const accName = new Map(ctx.accounts.map((a) => [a.id, a.name]));
  const holdings = result.holdings.map((h) => slimHolding(h, range, ctx.end, result.startDate));
  const holdingsValue = last?.value ?? 0;
  const cost = last?.cost ?? 0;
  const dayChange = result.holdings.reduce((s, h) => s + h.dayChangeBase, 0);
  const all = summarize(result.days, rangeBaseline('MAX', ctx.end, result.startDate), ctx.end);
  return {
    baseCurrency: result.baseCurrency,
    asOf: ctx.end,
    startDate: result.startDate,
    totals: {
      netWorth: last?.netWorth ?? 0,
      holdingsValue,
      cash: last?.cash ?? 0,
      liabilities: last?.liabilities ?? 0,
      costBasis: cost,
      unrealized: holdingsValue - cost,
      unrealizedPct: cost > 0 ? holdingsValue / cost - 1 : 0,
      dayChange,
      dayChangePct: holdingsValue - dayChange > 0 ? dayChange / (holdingsValue - dayChange) : 0,
      realized: result.realized.reduce((s, r) => s + r.gainBase, 0) + result.washSales.reduce((s, w) => s + w.amountBase, 0),
      income: result.income.reduce((s, r) => s + r.netBase, 0),
      fees: result.days.reduce((s, d) => s + d.fees, 0),
      netGain: all.netGain,
      twr: all.twr,
      mwrAnnualized: all.mwrAnnualized
    },
    period: {
      ...period,
      maxDrawdown: maxDrawdown(inRange.length ? [result.days[Math.max(0, result.days.length - inRange.length - 1)], ...inRange] : []),
      volatility: volatility(inRange)
    },
    holdings,
    closedHoldings: result.closedHoldings.map((h) => slimHolding(h, range, ctx.end, result.startDate)),
    cash: result.cash.map((c) => ({ ...c, name: accName.get(c.accountId) ?? '?' })),
    liabilities: result.liabilities,
    accounts: ctx.accounts.map((a) => {
      const hv = result.holdings.reduce((s, h) => s + (h.accounts.find((x) => x.accountId === a.id)?.valueBase ?? 0), 0);
      const cash = result.cash.find((c) => c.accountId === a.id)?.balanceBase ?? 0;
      return { id: a.id, name: a.name, holdingsValue: hv, cash, value: hv + cash };
    }),
    warnings: result.warnings
  };
}

export function chart(user: AuthUser, filters: Filters, range: string, benchmarks: string[]) {
  const { ctx, result } = compute(user, filters);
  const end = rangeEnd(range, ctx.end);
  const baseline = rangeBaseline(range, ctx.end, result.startDate);
  let days = result.days.filter((d) => d.date >= baseline && d.date <= end);
  const b = days[0];
  const bTwr = b?.twr ?? 1;
  const bPrice = b?.twrPrice ?? 1;
  // Downsample long ranges, always keeping the last day.
  const maxPoints = 900;
  if (days.length > maxPoints) {
    const step = Math.ceil(days.length / maxPoints);
    days = days.filter((_, i) => i % step === 0 || i === days.length - 1);
  }
  const dates = days.map((d) => d.date);
  let cumDeposits = 0;
  const bench = benchmarks.map((sym) => ({
    symbol: sym,
    values: benchmarkSeries(benchmarkIndex('YAHOO', sym, addDays(baseline, -10)), dates, dates[0] ?? baseline)
  }));
  return {
    baseCurrency: result.baseCurrency,
    baseline,
    dates,
    value: days.map((d) => d.value),
    netWorth: days.map((d) => d.netWorth),
    cost: days.map((d) => d.cost),
    cash: days.map((d) => d.cash),
    twr: days.map((d) => d.twr / bTwr - 1),
    twrPrice: days.map((d) => d.twrPrice / bPrice - 1),
    deposits: days.map((d) => (cumDeposits += d.deposits)),
    benchmarks: bench.map((x) => ({ symbol: x.symbol, values: x.values.map((v) => (v === null ? null : v - 1)) }))
  };
}

/**
 * Total-return index for a benchmark, built from as-traded closes, dividends and splits.
 * Built this way it never mixes adjustment bases, which split- or dividend-adjusted closes
 * fetched at different times would.
 */
export function benchmarkIndex(dataSource: string, symbol: string, from: string): PricePoint[] {
  const px = all<PricePoint>('SELECT date, close FROM prices WHERE data_source = ? AND symbol = ? AND date >= ? ORDER BY date', dataSource, symbol, from);
  const divs = new Map(
    all<{ date: string; amount: number }>('SELECT date, amount FROM corporate_dividends WHERE data_source = ? AND symbol = ? AND date >= ?', dataSource, symbol, from).map(
      (d) => [d.date, d.amount]
    )
  );
  const sp = new Map(all<{ date: string; ratio: number }>('SELECT date, ratio FROM splits WHERE data_source = ? AND symbol = ?', dataSource, symbol).map((s) => [s.date, s.ratio]));
  const out: PricePoint[] = [];
  let idx = 1;
  for (let i = 0; i < px.length; i++) {
    if (i > 0) {
      const ratio = sp.get(px[i].date) ?? 1;
      const div = divs.get(px[i].date) ?? 0;
      idx *= ((px[i].close + div) * ratio) / px[i - 1].close;
    }
    out.push({ date: px[i].date, close: idx });
  }
  return out;
}

// ---- performance page --------------------------------------------------------------------------

export function performance(user: AuthUser, filters: Filters, range: string) {
  const { ctx, result } = compute(user, filters);
  const s = summary(user, filters, range);
  const ranges = RANGES.map((r) => {
    const p = summarize(result.days, rangeBaseline(r.id, ctx.end, result.startDate), ctx.end);
    return { id: r.id, label: r.label, twr: p.twr, mwr: p.mwr, mwrAnnualized: p.mwrAnnualized, netGain: p.netGain, twrAnnualized: p.twrAnnualized };
  });
  const contributions = s.holdings
    .concat(s.closedHoldings)
    .filter((h) => Math.abs(h.contribution) > 0.005)
    .map((h) => ({ assetKey: h.assetKey, symbol: h.asset.symbol, name: h.asset.name, contribution: h.contribution }))
    .sort((a, b) => b.contribution - a.contribution);
  const realizedByYear = new Map<string, { year: string; proceeds: number; cost: number; gain: number; shortTerm: number; longTerm: number; count: number }>();
  for (const r of result.realized) {
    const y = r.date.slice(0, 4);
    const cur = realizedByYear.get(y) ?? { year: y, proceeds: 0, cost: 0, gain: 0, shortTerm: 0, longTerm: 0, count: 0 };
    cur.proceeds += r.proceedsBase;
    cur.cost += r.costBase;
    cur.gain += r.gainBase;
    cur.shortTerm += r.shortTermGainBase;
    cur.longTerm += r.longTermGainBase;
    cur.count++;
    realizedByYear.set(y, cur);
  }
  // Activity-matched benchmark: the same money, on the same days, put into the benchmark instead.
  const baseline = rangeBaseline(range, ctx.end, result.startDate);
  const end = rangeEnd(range, ctx.end);
  const matched = user.settings.benchmarks.slice(0, 2).map((sym) => {
    const idx = benchmarkIndex('YAHOO', sym, addDays(baseline, -10));
    if (idx.length < 2) return { symbol: sym, endValue: null, netGain: null };
    const at = (d: string) => {
      let v: number | null = null;
      for (const p of idx) {
        if (p.date > d) break;
        v = p.close;
      }
      return v ?? idx[0].close;
    };
    let units = 0;
    let inflow = 0;
    let out = 0;
    const startDay = result.days.find((d) => d.date === baseline);
    if (startDay && startDay.value > 0) {
      units = startDay.value / at(baseline);
    }
    for (const d of result.days) {
      if (d.date <= baseline || d.date > end) continue;
      const net = d.inflow - d.outflow - d.income;
      if (net !== 0) units += net / at(d.date);
      inflow += d.inflow;
      out += d.outflow + d.income;
    }
    const endValue = Math.max(0, units) * at(end);
    return { symbol: sym, endValue, netGain: endValue - (startDay?.value ?? 0) - inflow + out };
  });
  return {
    baseCurrency: result.baseCurrency,
    ranges,
    matched,
    monthly: monthlyReturns(result.days),
    yearly: yearlyReturns(result.days),
    contributions,
    realizedByYear: [...realizedByYear.values()].sort((a, b) => (a.year < b.year ? 1 : -1)),
    period: s.period
  };
}

// ---- allocation ----------------------------------------------------------------------------------

export interface Bucket {
  key: string;
  label: string;
  value: number;
}

export function allocation(user: AuthUser, filters: Filters) {
  const { ctx, result } = compute(user, filters);
  const add = (m: Map<string, Bucket>, key: string, label: string, value: number) => {
    if (!(value > 0)) return;
    const b = m.get(key) ?? { key, label, value: 0 };
    b.value += value;
    m.set(key, b);
  };
  const dims = {
    assetClass: new Map<string, Bucket>(),
    assetSubClass: new Map<string, Bucket>(),
    sector: new Map<string, Bucket>(),
    country: new Map<string, Bucket>(),
    region: new Map<string, Bucket>(),
    market: new Map<string, Bucket>(),
    currency: new Map<string, Bucket>(),
    account: new Map<string, Bucket>(),
    platform: new Map<string, Bucket>(),
    holding: new Map<string, Bucket>(),
    exposure: new Map<string, Bucket>()
  };
  const accName = new Map(ctx.accounts.map((a) => [a.id, a]));
  const platforms = new Map(all('SELECT id, name FROM platforms WHERE user_id = ?', user.id).map((p) => [p.id, p.name]));

  for (const h of result.holdings) {
    const a = ctx.assets[h.assetKey] ?? (h.asset as AssetInfo);
    const v = h.valueBase;
    add(dims.assetClass, a.assetClass ?? 'UNKNOWN', ASSET_CLASS_LABELS[a.assetClass ?? ''] ?? 'Unclassified', v);
    add(dims.assetSubClass, a.assetSubClass ?? 'UNKNOWN', ASSET_SUB_CLASS_LABELS[a.assetSubClass ?? ''] ?? 'Unclassified', v);
    add(dims.currency, a.currency, a.currency, v);
    add(dims.holding, h.assetKey, a.symbol, v);
    for (const ac of h.accounts) {
      const acc = accName.get(ac.accountId);
      add(dims.account, ac.accountId, acc?.name ?? '?', ac.valueBase);
      const pid = acc?.platform_id;
      add(dims.platform, pid ?? 'none', pid ? (platforms.get(pid) ?? '?') : 'No platform', ac.valueBase);
    }
    const isCrypto = a.assetSubClass === 'CRYPTOCURRENCY';
    // Sectors and countries only apply to securities; crypto and commodities are kept out (Ghostfolio #8141).
    const sectors = isCrypto ? [] : (a.sectors ?? []);
    let sw = 0;
    for (const s of sectors) {
      add(dims.sector, s.name, s.name, v * s.weight);
      sw += s.weight;
    }
    if (sw < 0.999) add(dims.sector, isCrypto ? 'UNKNOWN:Crypto' : 'UNKNOWN', isCrypto ? 'Crypto' : 'Unknown', v * (1 - sw));
    const countries = isCrypto || a.assetClass === 'COMMODITY' ? [] : (a.countries ?? []);
    let cw = 0;
    for (const c of countries) {
      add(dims.country, c.name, c.name, v * c.weight);
      add(dims.region, regionOf(c.name), regionOf(c.name), v * c.weight);
      add(dims.market, marketOf(c.name), marketOf(c.name), v * c.weight);
      cw += c.weight;
    }
    if (cw < 0.999) {
      const label = isCrypto ? 'Crypto' : a.assetClass === 'COMMODITY' ? 'Commodities' : 'Unknown';
      add(dims.country, 'UNKNOWN:' + label, label, v * (1 - cw));
      add(dims.region, 'UNKNOWN:' + label, label, v * (1 - cw));
      add(dims.market, 'UNKNOWN:' + label, label, v * (1 - cw));
    }
    // Look-through exposure: a fund's top holdings count towards those companies.
    if (a.topHoldings?.length) {
      let tw = 0;
      for (const t of a.topHoldings) {
        const k = t.symbol ?? t.name;
        add(dims.exposure, k, t.symbol ?? t.name, v * t.weight);
        tw += t.weight;
      }
      add(dims.exposure, `REST:${h.assetKey}`, `${a.symbol} (rest of fund)`, v * Math.max(0, 1 - tw));
    } else {
      add(dims.exposure, a.symbol, a.symbol, v);
    }
  }
  const cashTotal = result.cash.reduce((s, c) => s + Math.max(0, c.balanceBase), 0);
  for (const c of result.cash) {
    if (c.balanceBase <= 0) continue;
    add(dims.assetClass, 'LIQUIDITY', 'Cash', c.balanceBase);
    add(dims.assetSubClass, 'CASH', 'Cash', c.balanceBase);
    add(dims.currency, c.currency, c.currency, c.balanceBase);
    const acc = accName.get(c.accountId);
    add(dims.account, c.accountId, acc?.name ?? '?', c.balanceBase);
    const pid = acc?.platform_id;
    add(dims.platform, pid ?? 'none', pid ? (platforms.get(pid) ?? '?') : 'No platform', c.balanceBase);
  }
  const holdingsValue = result.holdings.reduce((s, h) => s + h.valueBase, 0);
  const sorted = (m: Map<string, Bucket>) => [...m.values()].sort((a, b) => b.value - a.value);
  return {
    baseCurrency: result.baseCurrency,
    holdingsValue,
    cash: cashTotal,
    total: holdingsValue + cashTotal,
    liabilities: result.liabilities.reduce((s, l) => s + l.valueBase, 0),
    dims: Object.fromEntries(Object.entries(dims).map(([k, m]) => [k, sorted(m)])) as Record<keyof typeof dims, Bucket[]>
  };
}

// ---- X-ray --------------------------------------------------------------------------------------

export interface Rule {
  id: string;
  group: string;
  title: string;
  status: 'pass' | 'warn' | 'info';
  detail: string;
}

export function xray(user: AuthUser, filters: Filters): Rule[] {
  const s = summary(user, filters, 'MAX');
  const a = allocation(user, filters);
  const x = user.settings.xray;
  const fmtPct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const rules: Rule[] = [];
  const inv = a.holdingsValue;
  const total = a.total;
  const push = (r: Rule) => {
    if (!x.disabled.includes(r.id)) rules.push(r);
  };
  if (inv <= 0) return [{ id: 'empty', group: 'Portfolio', title: 'No holdings yet', status: 'info', detail: 'Add activities to see checks.' }];

  const top = s.holdings[0];
  if (top) {
    const p = top.valueBase / inv;
    push({
      id: 'holding',
      group: 'Concentration',
      title: 'Largest holding',
      status: p > x.maxHoldingPct ? 'warn' : 'pass',
      detail: `${top.asset.symbol} is ${fmtPct(p)} of your investments (limit ${fmtPct(x.maxHoldingPct)}).`
    });
  }
  const top5 = s.holdings.slice(0, 5).reduce((t, h) => t + h.valueBase, 0) / inv;
  push({
    id: 'top5',
    group: 'Concentration',
    title: 'Top five holdings',
    status: top5 > x.maxTop5Pct && s.holdings.length > 5 ? 'warn' : 'pass',
    detail: `Your five largest holdings are ${fmtPct(top5)} of your investments (limit ${fmtPct(x.maxTop5Pct)}).`
  });
  const knownSector = a.dims.sector.filter((b) => !b.key.startsWith('UNKNOWN'));
  if (knownSector.length) {
    const p = knownSector[0].value / inv;
    push({
      id: 'sector',
      group: 'Concentration',
      title: 'Largest sector',
      status: p > x.maxSectorPct ? 'warn' : 'pass',
      detail: `${knownSector[0].label} is ${fmtPct(p)} of your investments, counting the sectors inside funds (limit ${fmtPct(x.maxSectorPct)}).`
    });
  }
  const knownCountry = a.dims.country.filter((b) => !b.key.startsWith('UNKNOWN'));
  const knownCountryTotal = knownCountry.reduce((t, b) => t + b.value, 0);
  if (knownCountry.length && knownCountryTotal > 0) {
    const p = knownCountry[0].value / knownCountryTotal;
    push({
      id: 'country',
      group: 'Concentration',
      title: 'Largest country',
      status: p > x.maxCountryPct ? 'warn' : 'pass',
      detail: `${knownCountry[0].label} is ${fmtPct(p)} of the investments whose country is known (limit ${fmtPct(x.maxCountryPct)}).`
    });
  }
  const em = a.dims.market.find((b) => b.key === 'Emerging');
  if (knownCountryTotal > 0) {
    push({
      id: 'emerging',
      group: 'Markets',
      title: 'Emerging markets',
      status: 'info',
      detail: `${fmtPct((em?.value ?? 0) / knownCountryTotal)} of investments with a known country are in emerging markets.`
    });
  }
  if (a.dims.account.length > 1) {
    const p = a.dims.account[0].value / total;
    push({
      id: 'account',
      group: 'Accounts',
      title: 'Largest account',
      status: p > x.maxAccountPct ? 'warn' : 'pass',
      detail: `${a.dims.account[0].label} holds ${fmtPct(p)} of your money (limit ${fmtPct(x.maxAccountPct)}).`
    });
  }
  const topCcy = a.dims.currency[0];
  if (topCcy) {
    const p = topCcy.value / total;
    push({
      id: 'currency',
      group: 'Currencies',
      title: 'Largest currency',
      status: p > x.maxCurrencyPct && topCcy.key !== s.baseCurrency ? 'warn' : 'info',
      detail: `${fmtPct(p)} of your money is in ${topCcy.label}${topCcy.key === s.baseCurrency ? ' (your base currency)' : ''}.`
    });
  }
  const invested = s.holdings.reduce((t, h) => t + h.totalInvestedBase, 0) + s.closedHoldings.reduce((t, h) => t + h.totalInvestedBase, 0);
  if (invested > 0) {
    const fr = s.totals.fees / invested;
    push({
      id: 'fees',
      group: 'Costs',
      title: 'Trading fees',
      status: fr > x.maxFeeRatioPct ? 'warn' : 'pass',
      detail: `Fees are ${fmtPct(fr)} of everything you have bought (limit ${fmtPct(x.maxFeeRatioPct)}).`
    });
  }
  if (total > 0) {
    const cp = a.cash / total;
    push({
      id: 'cash',
      group: 'Cash',
      title: 'Cash share',
      status: cp > x.maxCashPct ? 'warn' : 'pass',
      detail: `${fmtPct(cp)} of your money is cash (limit ${fmtPct(x.maxCashPct)}).`
    });
  }
  if (user.settings.monthlyExpenses > 0) {
    const need = user.settings.monthlyExpenses * user.settings.emergencyFundMonths;
    push({
      id: 'emergency',
      group: 'Cash',
      title: 'Emergency fund',
      status: a.cash >= need ? 'pass' : 'warn',
      detail: `Cash covers ${(a.cash / user.settings.monthlyExpenses).toFixed(1)} months of expenses (goal ${user.settings.emergencyFundMonths}).`
    });
  }
  if (a.liabilities > 0) {
    const lr = a.liabilities / (total || 1);
    push({
      id: 'debt',
      group: 'Liabilities',
      title: 'Debt to assets',
      status: lr > 0.5 ? 'warn' : 'pass',
      detail: `Liabilities are ${fmtPct(lr)} of your assets.`
    });
  }
  push({
    id: 'count',
    group: 'Concentration',
    title: 'Number of holdings',
    status: s.holdings.length < 5 && !s.holdings.some((h) => ['ETF', 'MUTUALFUND'].includes(h.asset.assetSubClass ?? '')) ? 'warn' : 'pass',
    detail: `You hold ${s.holdings.length} position${s.holdings.length === 1 ? '' : 's'}.`
  });
  const targets = Object.entries(user.settings.targets);
  if (targets.length && total > 0) {
    const worst = targets
      .map(([k, t]) => ({ k, drift: (a.dims.assetClass.find((b) => b.key === k)?.value ?? 0) / total - t }))
      .sort((x, y) => Math.abs(y.drift) - Math.abs(x.drift))[0];
    push({
      id: 'drift',
      group: 'Targets',
      title: 'Allocation drift',
      status: Math.abs(worst.drift) > x.maxDriftPct ? 'warn' : 'pass',
      detail: `${ASSET_CLASS_LABELS[worst.k] ?? worst.k} is ${(Math.abs(worst.drift) * 100).toFixed(1)} points ${worst.drift > 0 ? 'above' : 'below'} its target (limit ${(x.maxDriftPct * 100).toFixed(0)}).`
    });
  }
  const dataIssues = s.warnings.filter((w) => ['OVERSELL', 'NO_PRICE', 'STALE_PRICE', 'NO_FX'].includes(w.code)).length;
  push({
    id: 'data',
    group: 'Data quality',
    title: 'Data problems',
    status: dataIssues ? 'warn' : 'pass',
    detail: dataIssues ? `${dataIssues} problem${dataIssues === 1 ? '' : 's'} may make numbers wrong. See Data health.` : 'No problems found.'
  });
  return rules;
}

// ---- dividends -----------------------------------------------------------------------------------

export function dividends(user: AuthUser, filters: Filters) {
  const { ctx, result } = compute(user, filters);
  const byMonth = new Map<string, number>();
  const byYear = new Map<string, number>();
  const byHolding = new Map<string, number>();
  for (const e of result.income) {
    byMonth.set(e.date.slice(0, 7), (byMonth.get(e.date.slice(0, 7)) ?? 0) + e.netBase);
    byYear.set(e.date.slice(0, 4), (byYear.get(e.date.slice(0, 4)) ?? 0) + e.netBase);
    const k = e.assetKey ?? 'CASH';
    byHolding.set(k, (byHolding.get(k) ?? 0) + e.netBase);
  }
  // Forward 12 months: trailing-12-month dividends per share × shares held now.
  const yearAgo = addDays(ctx.end, -365);
  const projected = result.holdings
    .map((h) => {
      const i = h.assetKey.indexOf(':');
      const ds = h.assetKey.slice(0, i);
      const sym = h.assetKey.slice(i + 1);
      const divs = all<{ date: string; amount: number }>(
        'SELECT date, amount FROM corporate_dividends WHERE data_source = ? AND symbol = ? AND date > ?',
        ds,
        sym,
        yearAgo
      );
      const sp = all<{ date: string; ratio: number }>('SELECT date, ratio FROM splits WHERE data_source = ? AND symbol = ? AND date > ?', ds, sym, yearAgo);
      const perShare = divs.reduce((s, d) => s + d.amount / sp.filter((x) => x.date > d.date).reduce((f, x) => f * x.ratio, 1), 0);
      const fx = h.valueAsset > 0 ? h.valueBase / h.valueAsset : 1;
      const annual = perShare * h.quantity * fx;
      return {
        assetKey: h.assetKey,
        symbol: h.asset.symbol,
        name: h.asset.name,
        perShare,
        currency: h.asset.currency,
        annual,
        yieldOnCost: h.costBase > 0 ? annual / h.costBase : 0,
        currentYield: h.valueBase > 0 ? annual / h.valueBase : 0,
        payments: divs.length
      };
    })
    .filter((p) => p.annual > 0)
    .sort((a, b) => b.annual - a.annual);
  const names = new Map(result.holdings.concat(result.closedHoldings).map((h) => [h.assetKey, h.asset.symbol]));
  return {
    baseCurrency: result.baseCurrency,
    events: [...result.income].reverse().slice(0, 500).map((e) => ({ ...e, symbol: e.assetKey ? (names.get(e.assetKey) ?? e.assetKey) : 'Cash interest' })),
    byMonth: [...byMonth].map(([month, value]) => ({ month, value })).sort((a, b) => (a.month < b.month ? -1 : 1)),
    byYear: [...byYear].map(([year, value]) => ({ year, value })).sort((a, b) => (a.year < b.year ? -1 : 1)),
    byHolding: [...byHolding]
      .map(([k, value]) => ({ assetKey: k, symbol: k === 'CASH' ? 'Cash interest' : (names.get(k) ?? k), value }))
      .sort((a, b) => b.value - a.value),
    projected,
    projectedTotal: projected.reduce((s, p) => s + p.annual, 0),
    trailing12: result.income.filter((e) => e.date > yearAgo).reduce((s, e) => s + e.netBase, 0)
  };
}

// ---- tax report ------------------------------------------------------------------------------------

export function realizedReport(user: AuthUser, filters: Filters, year: string | null) {
  const { ctx, result } = compute(user, filters);
  const names = new Map(result.holdings.concat(result.closedHoldings).map((h) => [h.assetKey, h.asset]));
  const accName = new Map(ctx.accounts.map((a) => [a.id, a.name]));
  const rows = result.realized
    .filter((r) => !year || r.date.startsWith(year))
    .flatMap((r) =>
      r.lots.map((l) => ({
        activityId: r.activityId,
        account: accName.get(r.accountId) ?? '?',
        symbol: names.get(r.assetKey)?.symbol ?? r.assetKey,
        name: names.get(r.assetKey)?.name ?? '',
        acquired: l.lotDate,
        sold: r.date,
        quantity: l.quantity,
        proceeds: l.proceedsBase,
        cost: l.costBase,
        gain: l.gainBase,
        term: l.term,
        method: r.method,
        days: diffDays(l.lotDate, r.date)
      }))
    )
    .sort((a, b) => (a.sold < b.sold ? 1 : a.sold > b.sold ? -1 : a.symbol.localeCompare(b.symbol) || b.acquired.localeCompare(a.acquired)));
  const washSales = result.washSales.filter((w) => !year || w.date.startsWith(year)).reduce((s, w) => s + w.amountBase, 0);
  const years = [...new Set([...result.realized, ...result.washSales].map((r) => r.date.slice(0, 4)))].sort().reverse();
  return {
    baseCurrency: result.baseCurrency,
    years,
    rows,
    totals: {
      proceeds: rows.reduce((s, r) => s + r.proceeds, 0),
      cost: rows.reduce((s, r) => s + r.cost, 0),
      washSales,
      gain: rows.reduce((s, r) => s + r.gain, 0) + washSales,
      shortTerm: rows.filter((r) => r.term === 'SHORT').reduce((s, r) => s + r.gain, 0),
      longTerm: rows.filter((r) => r.term === 'LONG').reduce((s, r) => s + r.gain, 0)
    }
  };
}
