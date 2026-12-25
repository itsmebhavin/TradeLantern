// Data health: finds the data problems that make portfolio numbers wrong, with one-click fixes.

import { addDays, fromDate } from '../shared/engine/dates';
import { all, get } from './db';
import type { AuthUser } from './auth';
import { backupError } from './backup';
import { compute } from './portfolio';

export interface HealthItem {
  id: string;
  kind:
    | 'ENGINE'
    | 'SYNC_ERROR'
    | 'SPLIT_ALREADY_ADJUSTED'
    | 'MISSING_DIVIDEND'
    | 'POSSIBLE_DUPLICATE'
    | 'UNCLASSIFIED'
    | 'NEW_SPLIT'
    | 'DIVIDEND_PRICE_AS_AMOUNT'
    | 'BACKUP_FAILED';
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  assetKey?: string;
  activityIds?: string[];
  fix?: { action: string; label: string; payload: unknown };
}

/** Dividends are paid up to about a month after the ex-date; younger ones may simply not have arrived. */
const PAYMENT_LAG_DAYS = 35;
/** How near the day's closing price a dividend's amount must be to look like a share price typed as the amount. */
const PRICE_AS_AMOUNT_TOLERANCE = 0.05;

function priceOn(ds: string, sym: string, date: string): number | null {
  const r = get<{ close: number }>(
    'SELECT close FROM prices WHERE data_source = ? AND symbol = ? AND date <= ? AND date >= ? ORDER BY date DESC LIMIT 1',
    ds,
    sym,
    date,
    addDays(date, -6)
  );
  return r?.close ?? null;
}

export function health(user: AuthUser): HealthItem[] {
  const items: HealthItem[] = [];
  const dismissed = new Set(all<{ key: string }>('SELECT key FROM dismissed WHERE user_id = ?', user.id).map((r) => r.key));
  const { result } = compute(user, {});

  const failedBackup = user.isAdmin && backupError();
  if (failedBackup) items.push({ id: `backup:${failedBackup}`, kind: 'BACKUP_FAILED', severity: 'error', title: 'The last backup failed', detail: `${failedBackup}. See Settings → Backups.` });

  for (const w of result.warnings) {
    items.push({
      id: `engine:${w.code}:${w.assetKey ?? ''}:${w.activityId ?? ''}:${w.code === 'NO_FX' ? w.message : ''}`,
      kind: 'ENGINE',
      severity: w.code === 'OVERSELL' || w.code === 'NO_FX' ? 'error' : 'warning',
      title:
        {
          OVERSELL: 'Sell is larger than the position',
          NO_PRICE: 'No market price',
          STALE_PRICE: 'Old price',
          NO_FX: 'Missing exchange rate',
          UNKNOWN_ACCOUNT: 'Unknown account',
          UNKNOWN_ASSET: 'Unknown symbol',
          BAD_LOT_SELECTION: 'Lot choice no longer valid',
          UNUSED_WASH_SALE: 'Wash-sale adjustment not used'
        }[w.code] ?? w.code,
      detail: w.message,
      assetKey: w.assetKey,
      activityIds: w.activityId ? [w.activityId] : undefined
    });
  }

  const symbols = all<{ data_source: string; symbol: string }>(
    `SELECT DISTINCT data_source, symbol FROM activities WHERE user_id = ? AND symbol IS NOT NULL AND data_source != 'MANUAL'`,
    user.id
  );
  for (const s of symbols) {
    const sync = get<{ error: string | null; last_date: string | null }>(
      'SELECT error, last_date FROM price_sync WHERE data_source = ? AND symbol = ?',
      s.data_source,
      s.symbol
    );
    if (sync?.error) {
      items.push({
        id: `sync:${s.data_source}:${s.symbol}`,
        kind: 'SYNC_ERROR',
        severity: 'warning',
        title: `Prices for ${s.symbol} could not be loaded`,
        detail: `${sync.error}. If the symbol is wrong (Yahoo uses suffixes like VWRL.L or SAP.DE), rename it.`,
        assetKey: `${s.data_source}:${s.symbol}`,
        fix: { action: 'renameSymbol', label: 'Change symbol', payload: { dataSource: s.data_source, symbol: s.symbol } }
      });
    }

    // Splits: trades recorded before a split should be at the as-traded price. If they look
    // already divided by the split ratio (a common manual workaround), they would be split twice.
    const splits = all<{ date: string; ratio: number; source: string }>(
      'SELECT date, ratio, source FROM splits WHERE data_source = ? AND symbol = ? ORDER BY date',
      s.data_source,
      s.symbol
    );
    for (const sp of splits) {
      const before = all<{ id: string; date: string; unit_price: number; quantity: number; type: string }>(
        `SELECT id, date, unit_price, quantity, type FROM activities
         WHERE user_id = ? AND data_source = ? AND symbol = ? AND type IN ('BUY','SELL') AND date < ?`,
        user.id,
        s.data_source,
        s.symbol,
        sp.date
      );
      if (!before.length) continue;
      const suspects = before.filter((a) => {
        const later = splits.filter((x) => x.date > a.date).reduce((f, x) => f * x.ratio, 1);
        const px = priceOn(s.data_source, s.symbol, a.date);
        if (!px || !a.unit_price) return false;
        const asTraded = Math.abs(a.unit_price / px - 1);
        const adjusted = Math.abs((a.unit_price * later) / px - 1);
        return adjusted < 0.2 && asTraded > 0.4;
      });
      if (suspects.length) {
        const key = `split:${s.data_source}:${s.symbol}:${sp.date}`;
        if (dismissed.has(key)) continue;
        items.push({
          id: key,
          kind: 'SPLIT_ALREADY_ADJUSTED',
          severity: 'error',
          title: `${s.symbol}: ${suspects.length} trade${suspects.length === 1 ? '' : 's'} already adjusted for the ${fmtRatio(sp.ratio)} split on ${sp.date}`,
          detail:
            'These trades use post-split prices, but TradeLantern applies splits itself, so they would be counted twice. ' +
            'Restore them to the price and quantity you actually traded at.',
          assetKey: `${s.data_source}:${s.symbol}`,
          activityIds: suspects.map((x) => x.id),
          fix: { action: 'unadjustSplit', label: 'Restore as-traded values', payload: { dataSource: s.data_source, symbol: s.symbol, date: sp.date } }
        });
      }
      if (sp.source === 'AUTO') {
        const key = `newsplit:${s.data_source}:${s.symbol}:${sp.date}`;
        if (!dismissed.has(key) && sp.date > addDays(new Date().toISOString().slice(0, 10), -120)) {
          items.push({
            id: key,
            kind: 'NEW_SPLIT',
            severity: 'info',
            title: `${s.symbol} split ${fmtRatio(sp.ratio)} on ${sp.date}`,
            detail: 'Applied automatically to your lots. Nothing to do unless this is wrong.',
            assetKey: `${s.data_source}:${s.symbol}`
          });
        }
      }
    }
  }

  // Dividends paid while you held the stock but not recorded.
  for (const h of result.holdings.concat(result.closedHoldings)) {
    const i = h.assetKey.indexOf(':');
    const ds = h.assetKey.slice(0, i);
    const sym = h.assetKey.slice(i + 1);
    if (ds === 'MANUAL' || !h.firstBuyDate) continue;
    const divs = all<{ date: string; amount: number }>(
      'SELECT date, amount FROM corporate_dividends WHERE data_source = ? AND symbol = ? AND date > ? AND date <= ? ORDER BY date DESC LIMIT 40',
      ds,
      sym,
      h.firstBuyDate,
      addDays(fromDate(new Date()), -PAYMENT_LAG_DAYS)
    );
    if (!divs.length) continue;
    const recorded = all<{ date: string }>(
      "SELECT date FROM activities WHERE user_id = ? AND data_source = ? AND symbol = ? AND type = 'DIVIDEND'",
      user.id,
      ds,
      sym
    ).map((r) => r.date);
    const missing: { date: string; unitPrice: number; quantity: number }[] = [];
    for (const d of divs) {
      const lo = addDays(d.date, -7);
      const hi = addDays(d.date, 60);
      if (recorded.some((r) => r >= lo && r <= hi)) continue;
      const qty = sharesHeld(user.id, ds, sym, addDays(d.date, -1));
      if (qty <= 1e-9) continue;
      missing.push({ date: d.date, unitPrice: d.amount, quantity: qty });
    }
    if (!missing.length) continue;
    const key = `div:${ds}:${sym}:${missing[0].date}`;
    if (dismissed.has(key)) continue;
    const total = missing.reduce((t, m) => t + m.quantity * m.unitPrice, 0);
    const dates = missing.map((m) => m.date);
    items.push({
      id: key,
      kind: 'MISSING_DIVIDEND',
      severity: 'info',
      title: `${sym}: ${missing.length} dividend${missing.length === 1 ? '' : 's'} paid while you held it ${missing.length === 1 ? 'is' : 'are'} not recorded`,
      detail:
        `About ${total.toFixed(2)} ${h.asset.currency} before tax, ex-dates ${dates.length > 3 ? `${dates[dates.length - 1]} to ${dates[0]}` : dates.join(', ')}. ` +
        'Adding them makes total return and income right. Withholding tax can be edited on each one afterwards.',
      assetKey: h.assetKey,
      fix: {
        action: 'addDividends',
        label: `Add ${missing.length === 1 ? 'it' : `all ${missing.length}`}`,
        payload: { dataSource: ds, symbol: sym, currency: h.asset.currency, payments: missing.map(({ date, unitPrice }) => ({ date, unitPrice })) }
      }
    });
  }

  // A dividend with shares whose amount is the share price: the price was typed where the total belongs.
  for (const d of priceAsAmountDividends(user.id)) {
    const key = `divprice:${d.id}`;
    if (dismissed.has(key)) continue;
    items.push({
      id: key,
      kind: 'DIVIDEND_PRICE_AS_AMOUNT',
      severity: 'warning',
      title: `${d.symbol} dividend on ${d.date}: the amount looks like the share price`,
      detail:
        `It is saved as ${d.amount.toFixed(2)} ${d.currency} for ${+d.quantity.toFixed(8)} shares, which makes ${d.unitPrice.toFixed(4)} a share, ` +
        `but ${d.symbol} closed near ${d.market.toFixed(2)}. If ${d.amount.toFixed(2)} was the price, the dividend was ${(d.amount * d.quantity).toFixed(2)}.` +
        (d.buyId ? ' The fix corrects its reinvestment buy too.' : ''),
      assetKey: `${d.dataSource}:${d.symbol}`,
      activityIds: d.buyId ? [d.id, d.buyId] : [d.id],
      fix: { action: 'dividendPriceAsAmount', label: `Make it ${(d.amount * d.quantity).toFixed(2)}`, payload: { id: d.id } }
    });
  }

  // Exact duplicates in the same account (often a double import). Can be legitimate.
  const dups = all<{ ids: string; n: number; symbol: string; date: string; type: string }>(
    `SELECT GROUP_CONCAT(id) AS ids, COUNT(*) AS n, symbol, date, type FROM activities WHERE user_id = ?
     GROUP BY account_id, type, date, data_source, symbol, ROUND(quantity, 8), ROUND(unit_price, 8), ROUND(fee, 8)
     HAVING n > 1`,
    user.id
  );
  for (const d of dups) {
    const key = `dup:${d.ids}`;
    if (dismissed.has(key)) continue;
    items.push({
      id: key,
      kind: 'POSSIBLE_DUPLICATE',
      severity: 'warning',
      title: `${d.n} identical ${d.type.toLowerCase()} activities${d.symbol ? ` for ${d.symbol}` : ''} on ${d.date}`,
      detail: 'Same account, date, quantity, price and fee. Fine if you really traded twice; otherwise delete the extra.',
      activityIds: d.ids.split(',')
    });
  }

  for (const a of all<{ data_source: string; symbol: string; name: string }>(
    `SELECT DISTINCT a.data_source, a.symbol, a.name FROM assets a JOIN activities x ON x.data_source = a.data_source AND x.symbol = a.symbol
     WHERE x.user_id = ? AND x.type IN ('BUY','SELL') AND a.asset_class IS NULL AND (a.overrides IS NULL OR a.overrides NOT LIKE '%assetClass%')`,
    user.id
  )) {
    const key = `class:${a.data_source}:${a.symbol}`;
    if (dismissed.has(key)) continue;
    items.push({
      id: key,
      kind: 'UNCLASSIFIED',
      severity: 'info',
      title: `${a.symbol} has no asset class`,
      detail: 'It shows as Unclassified in allocation. Set its class, sectors and countries on its page.',
      assetKey: `${a.data_source}:${a.symbol}`
    });
  }

  const order = { error: 0, warning: 1, info: 2 };
  return items.filter((i) => !dismissed.has(i.id)).sort((a, b) => order[a.severity] - order[b.severity]);
}

function fmtRatio(r: number) {
  return r >= 1 ? `${+r.toFixed(4)}-for-1` : `1-for-${+(1 / r).toFixed(4)}`;
}

/** Shares held across all accounts at the close of `date`, in that day's units. */
export function sharesHeld(userId: string, ds: string, sym: string, date: string): number {
  const acts = all<{ type: string; date: string; quantity: number }>(
    "SELECT type, date, quantity FROM activities WHERE user_id = ? AND data_source = ? AND symbol = ? AND type IN ('BUY','SELL') AND date <= ? AND is_draft = 0 ORDER BY date",
    userId,
    ds,
    sym,
    date
  );
  const splits = all<{ date: string; ratio: number }>('SELECT date, ratio FROM splits WHERE data_source = ? AND symbol = ? AND date <= ?', ds, sym, date);
  let q = 0;
  for (const a of acts) {
    // Bring each trade into `date`'s units.
    const f = splits.filter((s) => s.date > a.date).reduce((x, s) => x * s.ratio, 1);
    q += (a.type === 'BUY' ? 1 : -1) * a.quantity * f;
  }
  return Math.max(0, q);
}

/**
 * Dividends saved with shares whose amount is close to that day's closing price, and closer to it than the price per
 * share they work out to. The share price went into the amount field; the real dividend is shares × that amount.
 */
export function priceAsAmountDividends(userId: string) {
  const rows = all<{ id: string; account_id: string; data_source: string; symbol: string; date: string; quantity: number; unit_price: number; currency: string }>(
    `SELECT x.id, x.account_id, x.data_source, x.symbol, x.date, x.quantity, x.unit_price, x.currency FROM activities x
     JOIN assets a ON a.data_source = x.data_source AND a.symbol = x.symbol AND (a.user_id IS NULL OR a.user_id = x.user_id)
     WHERE x.user_id = ? AND x.type = 'DIVIDEND' AND x.data_source != 'MANUAL' AND x.quantity > 0 AND x.quantity != 1 AND x.currency = a.currency`,
    userId
  );
  const found = [];
  for (const r of rows) {
    const market = priceOn(r.data_source, r.symbol, r.date);
    if (!market) continue;
    const amount = r.quantity * r.unit_price;
    const off = (x: number) => Math.abs(x - market) / market;
    if (off(amount) > PRICE_AS_AMOUNT_TOLERANCE || off(amount) >= off(r.unit_price)) continue;
    const buy = get<{ id: string }>(
      `SELECT id FROM activities WHERE user_id = ? AND account_id = ? AND type = 'BUY' AND data_source = ? AND symbol = ? AND date = ? AND ABS(quantity - ?) < 1e-9 LIMIT 1`,
      userId,
      r.account_id,
      r.data_source,
      r.symbol,
      r.date,
      r.quantity
    );
    found.push({ id: r.id, dataSource: r.data_source, symbol: r.symbol, date: r.date, quantity: r.quantity, unitPrice: r.unit_price, amount, currency: r.currency, market, buyId: buy?.id ?? null });
  }
  return found;
}
