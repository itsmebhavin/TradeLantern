import { useState } from 'react';
import { Link } from 'wouter';
import { monthWeeks, type CalendarData, type CalendarEvent } from '../../shared/calendar';
import { addDays, addMonths, todayIn } from '../../shared/engine/dates';
import { qs, useApi } from '../lib/api';
import { date, money, price } from '../lib/format';
import { useSettings } from '../lib/store';
import { PageHead } from '../components/Layout';
import { Chips, Empty, ErrorNote, Loading, Notice } from '../components/ui';

type Group = 'earnings' | 'dividends' | 'splits';
type Scope = 'all' | 'held' | 'watched';

const GROUP: Record<CalendarEvent['kind'], Group> = { EARNINGS: 'earnings', EX_DIVIDEND: 'dividends', DIVIDEND_PAY: 'dividends', SPLIT: 'splits' };
const GROUPS: { id: Group; label: string }[] = [
  { id: 'earnings', label: 'Earnings' },
  { id: 'dividends', label: 'Dividends' },
  { id: 'splits', label: 'Splits' }
];
const LABEL: Record<CalendarEvent['kind'], string> = { EARNINGS: 'Earnings', EX_DIVIDEND: 'Ex-dividend', DIVIDEND_PAY: 'Dividend paid', SPLIT: 'Split' };
/** Events that fit in a day before the rest are counted. */
const PER_DAY = 3;
/** Months to look back and ahead: as far as dividends can be estimated. */
const REACH = 12;

const assetHref = (e: CalendarEvent) => `/asset/${e.dataSource}/${encodeURIComponent(e.symbol)}`;

/** 1 for Monday to 7 for Sunday, as the user's region starts its weeks. */
function firstDayOfWeek(locale: string): number {
  try {
    const l = new Intl.Locale(locale) as any;
    return (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 7;
  } catch {
    return 7;
  }
}

export default function Calendar() {
  const settings = useSettings();
  const locale = settings.locale || 'en-US';
  const today = todayIn(settings.timeZone);
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [day, setDay] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('all');
  const [hidden, setHidden] = useState<Group[]>([]);

  const start = addMonths(`${thisMonth}-01`, -REACH);
  const end = addMonths(`${thisMonth}-01`, REACH);
  // A week either side, for the days of other months that the first and last pages show.
  const { data, error, loading, reload } = useApi<CalendarData>(`/market/calendar${qs({ from: addDays(start, -7), to: addDays(end, 38) })}`);

  const weeks = monthWeeks(month, firstDayOfWeek(locale));
  const shown = (data?.events ?? []).filter((e) => (scope === 'all' || e.held === (scope === 'held')) && !hidden.includes(GROUP[e.kind]));
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of shown) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  const listed = day ? (byDay.get(day) ?? []) : shown.filter((e) => e.date.startsWith(month));
  const monthName = new Date(`${month}-01T12:00:00Z`).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });

  const show = (m: string) => {
    setMonth(m);
    setDay(null);
  };
  const step = (n: number) => show(addMonths(`${month}-01`, n).slice(0, 7));
  const toggle = (g: Group) => setHidden(hidden.includes(g) ? hidden.filter((x) => x !== g) : [...hidden, g]);

  return (
    <div className="page">
      <PageHead title="Calendar" intro="Earnings, dividends and splits for what you hold and watch." />
      <div className="spread">
        <div className="row">
          <button className="btn" onClick={() => step(-1)} disabled={`${month}-01` <= start} aria-label="Previous month">
            ‹
          </button>
          <h2 className="cal-month" aria-live="polite">
            {monthName}
          </h2>
          <button className="btn" onClick={() => step(1)} disabled={`${month}-01` >= end} aria-label="Next month">
            ›
          </button>
          {month !== thisMonth && (
            <button className="btn ghost" onClick={() => show(thisMonth)}>
              Today
            </button>
          )}
        </div>
        <div className="row">
          <div className="seg" role="group" aria-label="Kinds of event">
            {GROUPS.map((g) => (
              <button key={g.id} aria-pressed={!hidden.includes(g.id)} onClick={() => toggle(g.id)}>
                <span className={`cal-dot ${g.id}`} aria-hidden="true" /> {g.label}
              </button>
            ))}
          </div>
          <Chips
            label="Symbols"
            value={scope}
            onChange={setScope}
            options={[
              { id: 'all', label: 'All' },
              { id: 'held', label: 'Holdings' },
              { id: 'watched', label: 'Watchlist' }
            ]}
          />
        </div>
      </div>
      {error && <ErrorNote error={error} retry={reload} />}
      {!data && loading && <Loading rows={8} />}
      {data && data.missing.length > 0 && (
        <Notice kind="warn">
          No earnings or announced dividend dates could be loaded for {data.missing.slice(0, 5).join(', ')}
          {data.missing.length > 5 && ` and ${data.missing.length - 5} more`}. The app asks again within an hour.
        </Notice>
      )}
      {data && !data.events.length && (
        <Empty title="No dates yet">Add a trade, or a symbol to your watchlist, and its earnings and dividend dates appear here.</Empty>
      )}
      {data && data.events.length > 0 && (
        <>
          <table className="cal">
            <thead>
              <tr>
                {weeks[0].map((d) => (
                  <th key={d} scope="col">
                    {new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr key={week[0]}>
                  {week.map((d) => (
                    <Day key={d} date={d} events={byDay.get(d) ?? []} outside={!d.startsWith(month)} today={d === today} selected={d === day} onSelect={() => setDay(d === day ? null : d)} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="cal-key small muted">Filled: a holding. Outlined: on your watchlist. Dashed: an estimate.</p>
          <section className="section">
            <div className="section-head">
              <h2>{day ? date(day) : monthName}</h2>
              {day && (
                <button className="btn sm" onClick={() => setDay(null)}>
                  Show the whole month
                </button>
              )}
            </div>
            {listed.length ? <EventList events={listed} /> : <p className="muted">Nothing {day ? 'on this day' : 'this month'} with these filters.</p>}
            <p className="small muted">
              Estimated dividends repeat last year’s dates and amounts. Only each company’s next earnings date is known, and it can move until the company confirms it.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

function Day({ date: d, events, outside, today, selected, onSelect }: { date: string; events: CalendarEvent[]; outside: boolean; today: boolean; selected: boolean; onSelect: () => void }) {
  const more = events.length - PER_DAY;
  const number = Number(d.slice(8));
  return (
    <td className={`${outside ? 'outside' : ''} ${selected ? 'selected' : ''}`} aria-current={today ? 'date' : undefined}>
      {events.length ? (
        <button className="cal-day" onClick={onSelect} aria-pressed={selected} aria-label={`${date(d)}, ${events.length} event${events.length === 1 ? '' : 's'}`}>
          {number}
        </button>
      ) : (
        <span className="cal-day">{number}</span>
      )}
      {events.slice(0, PER_DAY).map((e) => (
        <Link key={`${e.kind}${e.symbol}`} href={assetHref(e)} className={`cal-event ${GROUP[e.kind]} ${e.held ? 'held' : ''} ${e.estimated ? 'estimated' : ''}`} title={`${e.name}: ${LABEL[e.kind]}${e.estimated ? ', estimated' : ''}`}>
          {e.symbol}
        </Link>
      ))}
      {more > 0 && (
        <button className="cal-more" onClick={onSelect} tabIndex={-1}>
          {more} more
        </button>
      )}
    </td>
  );
}

function EventList({ events }: { events: CalendarEvent[] }) {
  return (
    <div className="table-wrap">
      <table className="ledger cal-list">
        <thead>
          <tr>
            <th>Date</th>
            <th>Symbol</th>
            <th>Event</th>
            <th className="r per-share">Per share</th>
            <th className="r">You may get</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={`${e.date}${e.kind}${e.symbol}`}>
              <td className="num">
                {date(e.date, 'short')}
                {e.endDate && ` – ${date(e.endDate, 'short')}`}
              </td>
              <td>
                <Link className="sym" href={assetHref(e)}>
                  {e.symbol}
                </Link>
                <span className="sub">{e.name}</span>
              </td>
              <td>
                <span className={`cal-dot ${GROUP[e.kind]}`} aria-hidden="true" /> {LABEL[e.kind]}
                {e.detail && ` ${e.detail}`} {e.estimated && <span className="badge">Estimated</span>} {!e.held && <span className="badge">Watchlist</span>}
              </td>
              <td className="r per-share">{e.perShare === null ? '' : price(e.perShare, e.currency ?? undefined)}</td>
              <td className="r">{e.expectedBase === null ? '' : money(e.expectedBase)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
