import type { Context } from 'hono';
import type { Filters } from '../portfolio';

export function filtersFrom(c: Context): Filters {
  const list = (k: string) =>
    (c.req.query(k) ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  const f: Filters = {};
  if (list('accounts').length) f.accounts = list('accounts');
  if (list('tags').length) f.tags = list('tags');
  if (list('classes').length) f.assetClasses = list('classes');
  if (list('symbols').length) f.symbols = list('symbols');
  return f;
}

export function bad(c: Context, message: string, status: 400 | 403 | 404 | 409 | 422 = 400) {
  return c.json({ error: message }, status);
}

export function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n') + '\n';
}

/** Request body as JSON; an unreadable body is treated as empty. */
export const jsonBody = (c: Context): Promise<any> => c.req.json().catch(() => ({}));
