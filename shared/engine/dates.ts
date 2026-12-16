// Calendar-date helpers. Dates are 'YYYY-MM-DD' strings, treated as UTC days.

const DAY = 86_400_000;

export function toDate(iso: string): Date {
  return new Date(iso + 'T00:00:00Z');
}

export function fromDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  return fromDate(new Date(toDate(iso).getTime() + n * DAY));
}

export function diffDays(a: string, b: string): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY);
}

export function addYears(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  // 29 Feb + 1 year -> 28 Feb (clamped), matching how a "year" is counted for holding periods.
  const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate();
  return `${y + n}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** A US-style "long term" holding is one sold more than one year after it was bought. */
export function isLongTerm(boughtOn: string, soldOn: string): boolean {
  return soldOn > addYears(boughtOn, 1);
}

export function todayIn(timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return fromDate(new Date());
  }
}

/** Converts a timestamp to the calendar date it falls on in a time zone. */
export function dateInZone(timestamp: string | number | Date, timeZone?: string): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${String(timestamp)}`);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  } catch {
    return fromDate(d);
  }
}

function zoneOffsetMs(utc: number, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(new Date(utc))
      .map((x) => [x.type, Number(x.value)])
  );
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - utc;
}

/**
 * Local date and time as a UTC timestamp. Ghostfolio shows dates in the browser's zone but calculates
 * by UTC day, so a date without a time becomes local midnight west of Greenwich and UTC midnight east
 * of it: the same day both ways.
 */
export function toTimestamp(date: string, time: string | null, timeZone: string): string {
  const wall = Date.parse(`${date}T${time || '00:00'}:00.000Z`);
  let offset = zoneOffsetMs(wall, timeZone);
  offset = zoneOffsetMs(wall - offset, timeZone);
  if (!time && offset > 0) return new Date(wall).toISOString();
  return new Date(wall - offset).toISOString();
}

export function isIsoDate(s: unknown): boolean {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = toDate(s);
  // Round-trip so that 2024-02-31 (which Date rolls over to 2 March) is rejected.
  return !Number.isNaN(d.getTime()) && fromDate(d) === s;
}

/** A copy with the latest date first; entries on the same date are reversed too, so the last one entered leads. */
export function newestFirst<T extends { date: string }>(list: T[]): T[] {
  return [...list].reverse().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
