import { getState } from './store';
import { DEFAULT_SETTINGS } from '../../shared/settings';

const cache = new Map<string, Intl.NumberFormat>();
function nf(key: string, make: () => Intl.NumberFormat) {
  let f = cache.get(key);
  if (!f) {
    f = make();
    cache.set(key, f);
  }
  return f;
}
const settings = () => getState().user?.settings ?? DEFAULT_SETTINGS;
const locale = () => settings().locale || 'en-US';
export const baseCurrency = () => settings().baseCurrency;
export const isPrivate = () => settings().privacy;

const MASK = '•••••';

export function money(v: number | null | undefined, currency = baseCurrency(), opts: { digits?: number; compact?: boolean; sign?: boolean; force?: boolean } = {}): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (isPrivate() && !opts.force) return MASK;
  const digits = opts.digits ?? (Math.abs(v) >= 100_000 && opts.compact !== false ? 0 : 2);
  const f = nf(`m|${locale()}|${currency}|${digits}|${opts.compact}|${opts.sign}`, () => {
    try {
      return new Intl.NumberFormat(locale(), {
        style: 'currency',
        currency,
        minimumFractionDigits: opts.compact ? 0 : digits,
        maximumFractionDigits: opts.compact ? 1 : digits,
        notation: opts.compact ? 'compact' : 'standard',
        signDisplay: opts.sign ? 'exceptZero' : 'auto'
      });
    } catch {
      return new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
    }
  });
  return f.format(v).replace('-', '−');
}

/** Splits a money amount for the hero: currency symbol, whole part, cents. */
export function moneyParts(v: number, currency = baseCurrency()) {
  if (isPrivate()) return { cur: '', whole: MASK, cents: '' };
  const parts = new Intl.NumberFormat(locale(), { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).formatToParts(v);
  let cur = '';
  let whole = '';
  let cents = '';
  for (const p of parts) {
    if (p.type === 'currency') cur += p.value;
    else if (p.type === 'minusSign') whole = '−' + whole;
    else if (p.type === 'integer' || p.type === 'group') whole += p.value;
    else if (p.type === 'decimal' || p.type === 'fraction') cents += p.value;
  }
  return { cur, whole, cents };
}

export function pct(v: number | null | undefined, digits = 2, sign = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const f = nf(`p|${locale()}|${digits}|${sign}`, () =>
    new Intl.NumberFormat(locale(), { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: sign ? 'exceptZero' : 'auto' })
  );
  return f.format(v).replace('-', '−');
}

export function number(v: number | null | undefined, maxDigits = 4, minDigits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return nf(`n|${locale()}|${maxDigits}|${minDigits}`, () => new Intl.NumberFormat(locale(), { maximumFractionDigits: maxDigits, minimumFractionDigits: minDigits }))
    .format(v)
    .replace('-', '−');
}

/** Quantity: hidden in privacy mode, up to 8 decimals for crypto (Ghostfolio #7545). */
export function qty(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (isPrivate()) return MASK;
  return number(v, Math.abs(v) < 1 ? 8 : Math.abs(v) < 100 ? 6 : 4);
}

export function price(v: number | null | undefined, currency?: string): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const digits = Math.abs(v) < 1 ? 4 : 2;
  if (!currency) return number(v, digits, digits);
  return money(v, currency, { digits, force: true, compact: false });
}

export function date(iso: string | null | undefined, style: 'short' | 'medium' | 'month' = 'medium'): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso);
  if (Number.isNaN(d.getTime())) return iso;
  const opts: Intl.DateTimeFormatOptions =
    style === 'short'
      ? { month: 'short', day: 'numeric' }
      : style === 'month'
        ? { month: 'short', year: 'numeric' }
        : { month: 'short', day: 'numeric', year: 'numeric' };
  return d.toLocaleDateString(locale(), { ...opts, timeZone: iso.length === 10 ? 'UTC' : undefined });
}

export function ago(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return date(new Date(ms).toISOString().slice(0, 10));
}

export const signClass = (v: number | null | undefined) => (!v || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'down');

export const TYPE_LABEL: Record<string, string> = {
  BUY: 'Buy',
  SELL: 'Sell',
  DIVIDEND: 'Dividend',
  INTEREST: 'Interest',
  FEE: 'Fee',
  LIABILITY: 'Liability',
  DEPOSIT: 'Deposit',
  WITHDRAWAL: 'Withdrawal'
};
