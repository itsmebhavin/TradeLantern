// Export to Ghostfolio's JSON format. Ghostfolio checks an import strictly and refuses the whole file
// over one bad field, so this follows its import rules (checked against 3.86). Pure; see tests/exporter.test.ts.

import { toTimestamp } from '../shared/engine/dates';
import { VERSION } from '../shared/version';

export interface ExportInput {
  accounts: any[];
  balances: (accountId: string) => { date: string; value: number }[];
  platforms: { id: string; name: string; url: string | null }[];
  tags: { id: string; name: string }[];
  activities: any[];
  washSales: any[];
  tagsOf: (activityId: string) => string[];
  manualAssets: any[];
  prices: (symbol: string) => { date: string; close: number }[];
  splits: (dataSource: string, symbol: string) => { date: string; ratio: number }[];
  baseCurrency: string;
  timeZone: string;
  now?: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ghostfolio only takes a UUID or a GF_ name as the symbol of a manual asset. */
const manualSymbol = (s: string) => (UUID.test(s) || s.startsWith('GF_') ? s : `GF_${s}`);

const validUrl = (u: string | null) => {
  try {
    return !!u && /^https?:$/.test(new URL(u).protocol);
  } catch {
    return false;
  }
};

const PLACEHOLDER: Record<string, string> = { INTEREST: 'Interest', FEE: 'Fee', LIABILITY: 'Liability' };
const round = (n: number) => Number(n.toPrecision(14));

/** One trade, dividend, fee or interest entry the way Ghostfolio expects it. */
function toActivity(a: any, x: ExportInput) {
  let { type, quantity, unit_price: unitPrice } = a;
  let dataSource: string | undefined = a.data_source ?? undefined;
  let symbol: string | null = a.symbol;
  if (!symbol) {
    // Account-level interest and fees: without a data source, Ghostfolio names the entry after the symbol.
    if (!PLACEHOLDER[type]) type = 'INTEREST';
    dataSource = undefined;
    symbol = (a.comment ?? '').trim().slice(0, 200) || PLACEHOLDER[type];
  } else if (dataSource === 'MANUAL') symbol = manualSymbol(symbol);
  else {
    // Ghostfolio writes crypto as BTCUSD, not BTC-USD.
    symbol = symbol.replace(/-USD$/, 'USD');
    if (['BUY', 'SELL', 'DIVIDEND'].includes(type)) {
      // Trades are stored as traded; Ghostfolio expects today's shares.
      const ratio = x.splits(a.data_source, a.symbol).reduce((f, s) => (s.date > a.date ? f * s.ratio : f), 1);
      if (ratio !== 1) {
        quantity = round(quantity * ratio);
        unitPrice = round(unitPrice / ratio);
      }
    }
  }
  // A payout recorded without shares would be worth nothing in Ghostfolio, which multiplies the two.
  if (quantity === 0 && unitPrice > 0 && (type === 'DIVIDEND' || type === 'INTEREST')) quantity = 1;
  return {
    accountId: a.account_id,
    comment: a.comment,
    fee: a.fee,
    id: a.id,
    quantity,
    type,
    unitPrice,
    currency: a.currency,
    dataSource,
    date: toTimestamp(a.date, a.time, x.timeZone),
    symbol,
    tags: x.tagsOf(a.id)
  };
}

export function toGhostfolio(x: ExportInput) {
  const now = (x.now ?? new Date()).toISOString();
  const platforms = x.platforms.filter((p) => validUrl(p.url));
  const platformIds = new Set(platforms.map((p) => p.id));
  const isCash = (t: string) => t === 'DEPOSIT' || t === 'WITHDRAWAL';
  const trades = x.activities.filter((a) => !isCash(a.type));
  const usedManual = new Set(trades.filter((a) => a.data_source === 'MANUAL').map((a) => a.symbol));
  const usedTags = new Set(trades.flatMap((a) => x.tagsOf(a.id)));

  const activities = trades.map((a) => toActivity(a, x));

  return {
    meta: { date: now, version: `tradelantern-${VERSION}` },
    accounts: x.accounts.map((a) => ({
      balances: x.balances(a.id).map((b) => ({ date: `${b.date}T00:00:00.000Z`, value: b.value })),
      comment: a.comment,
      currency: a.currency,
      id: a.id,
      isExcluded: !!a.is_excluded,
      name: a.name,
      platformId: platformIds.has(a.platform_id) ? a.platform_id : null
    })),
    assetProfiles: x.manualAssets
      .filter((m) => usedManual.has(m.symbol))
      .map((m) => ({
        assetClass: m.asset_class,
        assetSubClass: m.asset_sub_class,
        comment: m.comment,
        countries: [],
        currency: m.currency,
        dataSource: 'MANUAL',
        name: m.name ?? m.symbol,
        sectors: [],
        symbol: manualSymbol(m.symbol),
        marketData: x.prices(m.symbol).map((p) => ({ date: `${p.date}T00:00:00.000Z`, marketPrice: p.close }))
      })),
    platforms: platforms.filter((p) => x.accounts.some((a) => a.platform_id === p.id)),
    tags: x.tags.filter((t) => usedTags.has(t.id)),
    activities,
    tradelantern: {
      // Ignored by Ghostfolio. Keeps a re-import into TradeLantern lossless.
      originals: trades.map((a) => ({
        id: a.id,
        type: a.type,
        dataSource: a.data_source,
        symbol: a.symbol,
        date: a.date,
        time: a.time,
        quantity: a.quantity,
        unitPrice: a.unit_price
      })),
      manualNames: x.manualAssets.filter((m) => usedManual.has(m.symbol)).map((m) => ({ symbol: m.symbol, exported: manualSymbol(m.symbol) })),
      platformNames: x.accounts.map((a) => ({ id: a.id, platform: x.platforms.find((p) => p.id === a.platform_id)?.name ?? null })),
      cashActivities: x.activities
        .filter((a) => isCash(a.type))
        .map((a) => ({
          id: a.id,
          accountId: a.account_id,
          type: a.type,
          date: a.date,
          amount: a.unit_price,
          currency: a.currency,
          comment: a.comment
        })),
      accountSettings: x.accounts.map((a) => ({ id: a.id, costBasisMethod: a.cost_basis_method, cashMode: a.cash_mode })),
      lotSelections: x.activities.filter((a) => a.lot_selection).map((a) => ({ id: a.id, lotSelection: JSON.parse(a.lot_selection) })),
      washSales: x.washSales.map((w) => ({ accountId: w.account_id, dataSource: w.data_source, symbol: w.symbol, date: w.date, amount: w.amount })),
      fxRates: x.activities.filter((a) => a.fx_rate).map((a) => ({ id: a.id, fxRate: a.fx_rate }))
    },
    user: { settings: { currency: x.baseCurrency, performanceCalculationType: 'ROAI' } }
  };
}
