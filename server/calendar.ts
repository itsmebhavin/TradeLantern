// Earnings, dividends and splits for everything a user holds or watches.

import { comparablePayout, expectedDividends, type CalendarData, type CalendarEvent } from '../shared/calendar';
import { addDays, todayIn } from '../shared/engine/dates';
import type { AssetEvent, AssetProfileData } from '../shared/market';
import type { AuthUser } from './auth';
import { all } from './db';
import { fetchCnbcEvents, fetchProfile } from './market';
import { pool } from './market/http';
import { compute } from './portfolio';

interface Tracked {
  symbol: string;
  name: string;
  currency: string | null;
  held: boolean;
  /** Shares held times the exchange rate to the base currency. */
  sharesInBase: number;
}

function tracked(user: AuthUser): Tracked[] {
  const list = new Map<string, Tracked>();
  for (const h of compute(user, {}).result.holdings) {
    if (h.asset.dataSource !== 'YAHOO') continue;
    const fx = h.valueAsset > 0 ? h.valueBase / h.valueAsset : 1;
    list.set(h.asset.symbol, { symbol: h.asset.symbol, name: h.asset.name, currency: h.asset.currency, held: true, sharesInBase: h.quantity * fx });
  }
  const watched = all<{ symbol: string; name: string | null; currency: string | null }>(
    `SELECT w.symbol, a.name, a.currency FROM watchlist w LEFT JOIN assets a ON a.data_source = w.data_source AND a.symbol = w.symbol
     WHERE w.user_id = ? AND w.data_source = 'YAHOO' ORDER BY w.sort`,
    user.id
  );
  for (const w of watched) {
    if (!list.has(w.symbol)) list.set(w.symbol, { symbol: w.symbol, name: w.name ?? w.symbol, currency: w.currency, held: false, sharesInBase: 0 });
  }
  return [...list.values()];
}

/** Events between two dates, earliest first. Expected dividends reach a year ahead; everything else is announced or past. */
export async function calendar(user: AuthUser, from: string, to: string): Promise<CalendarData> {
  const today = todayIn(user.settings.timeZone);
  const events: CalendarEvent[] = [];
  const missing: string[] = [];
  const list = tracked(user);
  const profiles = new Map<string, AssetProfileData | null>();
  await pool(list, 4, async (t) => profiles.set(t.symbol, await fetchProfile('YAHOO', t.symbol).catch(() => null)));
  const hasEarnings = (symbol: string) => profiles.get(symbol)?.events.some((e) => e.kind === 'EARNINGS');
  const fallback = await fetchCnbcEvents(list.map((t) => t.symbol).filter((s) => !hasEarnings(s)));

  for (const t of list) {
    const profile = profiles.get(t.symbol);
    const fromYahoo = profile?.events ?? [];
    const fromCnbc = fallback.get(t.symbol);
    if ((!profile || profile.limited) && !fromCnbc && profile?.assetSubClass !== 'CRYPTOCURRENCY') missing.push(t.symbol);
    const announced = [...fromYahoo, ...(fromCnbc ?? []).filter((c) => !fromYahoo.some((y) => y.kind === c.kind))];
    const splits = all<{ date: string; ratio: number }>("SELECT date, ratio FROM splits WHERE data_source = 'YAHOO' AND symbol = ? ORDER BY date", t.symbol);
    const paid = all<{ date: string; amount: number }>("SELECT date, amount FROM corporate_dividends WHERE data_source = 'YAHOO' AND symbol = ? ORDER BY date", t.symbol);
    // In today's shares, to compare with or multiply by what is held now.
    const adjusted = paid.map((p) => ({ date: p.date, amount: p.amount / splits.filter((s) => s.date > p.date).reduce((f, s) => f * s.ratio, 1) }));

    const add = (e: Omit<AssetEvent, 'symbol' | 'dataSource'>, perShare: number | null = null) =>
      events.push({
        ...e,
        symbol: t.symbol,
        dataSource: 'YAHOO',
        name: t.name,
        held: t.held,
        perShare,
        currency: t.currency,
        expectedBase: t.held && perShare !== null && e.date >= today ? perShare * t.sharesInBase : null
      });

    const exDate = announced.find((e) => e.kind === 'EX_DIVIDEND')?.date;
    for (const e of announced) {
      if (e.kind === 'EARNINGS') add(e);
      else if (e.kind === 'DIVIDEND_PAY') add(e, comparablePayout(adjusted, exDate && exDate <= e.date ? exDate : e.date));
      else if (!paid.some((p) => p.date === e.date)) add(e, comparablePayout(adjusted, e.date));
    }
    for (const p of paid) add({ kind: 'EX_DIVIDEND', date: p.date, detail: null }, p.amount);
    for (const s of splits) add({ kind: 'SPLIT', date: s.date, detail: s.ratio >= 1 ? `${+s.ratio.toFixed(4)}-for-1` : `1-for-${+(1 / s.ratio).toFixed(4)}` });
    const known = [...paid.map((p) => p.date), ...(exDate ? [exDate] : [])];
    for (const p of expectedDividends(adjusted, known, today)) add({ kind: 'EX_DIVIDEND', date: p.date, detail: null, estimated: true }, p.amount);
  }
  return {
    events: events
      .filter((e) => (e.endDate ?? e.date) >= from && e.date <= to)
      .sort((a, b) => a.date.localeCompare(b.date) || Number(b.held) - Number(a.held) || a.symbol.localeCompare(b.symbol)),
    missing: missing.sort()
  };
}

/** What is coming up soon and already announced, for the short lists on Overview and Income. */
export async function upcoming(user: AuthUser): Promise<CalendarEvent[]> {
  const today = todayIn(user.settings.timeZone);
  const { events } = await calendar(user, today, addDays(today, 180));
  return events.filter((e) => e.kind === 'EARNINGS' || (e.kind !== 'SPLIT' && !e.estimated));
}
