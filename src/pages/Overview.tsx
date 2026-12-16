import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { qs, useApi } from '../lib/api';
import { date, money, moneyParts, pct, signClass } from '../lib/format';
import { useSettings, useStore } from '../lib/store';
import { AccountFilter, PageHead } from '../components/Layout';
import { Change, Chips, Empty, ErrorNote, Loading, Notice, Pct, Stat } from '../components/ui';
import { LineChart, Legend, type LineSeries } from '../charts/LineChart';
import { StackBar } from '../charts/Bars';
import { HoldingsTable, LastTradeNotice, useLiveHoldings } from '../components/HoldingsTable';
import type { AllocationData, AssetEvent, ChartData, Summary } from '../lib/types';
import { RANGES } from '../../shared/engine/periods';

type Mode = 'value' | 'return';

export default function Overview() {
  const settings = useSettings();
  const accounts = useStore((s) => s.accountFilter);
  const [range, setRange] = useState('1Y');
  const [mode, setMode] = useState<Mode>('value');
  const summary = useApi<Summary>(`/portfolio/summary${qs({ range, accounts })}`, 60_000);
  const chart = useApi<ChartData>(`/portfolio/chart${qs({ range, accounts })}`, 120_000);
  const alloc = useApi<AllocationData>(`/portfolio/allocation${qs({ accounts })}`);
  const events = useApi<AssetEvent[]>('/market/events');
  const live = useLiveHoldings(summary.data);

  if (summary.error) return <ErrorNote error={summary.error} retry={summary.reload} />;
  if (summary.loading || !summary.data || !live) return <Loading rows={8} />;
  const s = summary.data;
  const cur = s.baseCurrency;

  if (!s.startDate) {
    return (
      <div className="page">
        <PageHead title="Overview" />
        <Empty
          title="Your ledger is empty"
          action={
            <div className="row" style={{ justifyContent: 'center' }}>
              <Link href="/import" className="btn primary">
                Import from Ghostfolio or a CSV
              </Link>
              <Link href="/activities?new=1" className="btn">
                Add a first trade
              </Link>
            </div>
          }
        >
          Bring your history over from Ghostfolio or your broker, or add trades by hand. Prices, splits and dividends are looked up for you.
        </Empty>
      </div>
    );
  }

  const netWorth = live.netWorth;
  const parts = moneyParts(netWorth, cur);
  const p = s.period;
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? range;
  const problems = s.warnings.filter((w) => w.code === 'OVERSELL' || w.code === 'NO_FX' || w.code === 'NO_PRICE');

  return (
    <div className="page">
      <PageHead title="Overview" tools={<AccountFilter />} />

      {problems.length > 0 && (
        <Notice kind="warn" action={<Link href="/health" className="btn sm">Review</Link>}>
          {problems.length === 1 ? problems[0].message : `${problems.length} data problems may make some numbers wrong.`}
        </Notice>
      )}

      <LastTradeNotice rows={live.rows} total={live.holdingsValue} />

      <section className="hero" aria-label="Net worth">
        <span className="hero-label">Net worth</span>
        <div className="hero-figure" aria-label={money(netWorth, cur)}>
          <span className="cur">{parts.cur}</span>
          {parts.whole}
          <span className="cents">{parts.cents}</span>
        </div>
        <div className="hero-sub">
          <span>
            <Change v={live.dayChange} p={live.dayChangePct} currency={cur} /> <span className="muted">today</span>
          </span>
          <span>
            <Change v={p.netGain} p={p.twr} currency={cur} /> <span className="muted">{range === 'MAX' ? 'since you started' : `over ${rangeLabel}`}</span>
          </span>
        </div>
      </section>

      <section className="section" aria-label="Portfolio chart">
        <div className="spread">
          <Chips label="Chart" value={mode} onChange={setMode} options={[{ id: 'value', label: 'Value' }, { id: 'return', label: 'Return' }]} />
          <Chips label="Range" value={range} onChange={setRange} options={RANGES} />
        </div>
        <PortfolioChart data={chart.data} mode={mode} currency={cur} benchmarks={settings.benchmarks} />
      </section>

      <div className="stats" role="list">
        <Stat label="Invested" value={money(live.holdingsValue, cur)} note={`${money(s.totals.costBasis, cur)} cost`} />
        <Stat
          label="Unrealized gain"
          value={<span className={signClass(live.holdingsValue - s.totals.costBasis)}>{money(live.holdingsValue - s.totals.costBasis, cur, { sign: true })}</span>}
          note={pct(s.totals.costBasis > 0 ? live.holdingsValue / s.totals.costBasis - 1 : 0, 2, true)}
        />
        <Stat
          label={`Time-weighted, ${rangeLabel}`}
          value={<Pct v={p.twr} />}
          help="Growth of your investments with deposits and withdrawals taken out. Compare this with a benchmark."
          note={p.twrAnnualized !== null ? `${pct(p.twrAnnualized, 2, true)} a year` : undefined}
        />
        <Stat
          label={`Your return, ${rangeLabel}`}
          value={<Pct v={p.mwr} />}
          help="Money-weighted return (XIRR): what your money actually earned, given when you added and took it out."
          note={p.mwrAnnualized !== null ? `${pct(p.mwrAnnualized, 2, true)} a year` : undefined}
        />
        <Stat label={`Dividends, ${rangeLabel}`} value={money(p.income, cur)} note={`${money(p.fees, cur)} in fees`} />
        <Stat label="Cash" value={money(s.totals.cash, cur)} note={s.totals.liabilities > 0 ? `${money(s.totals.liabilities, cur)} owed` : undefined} />
      </div>

      <div className="grid-2">
        <section className="section">
          <div className="section-head">
            <h2>Holdings</h2>
            <Link href="/holdings">All {s.holdings.length} holdings</Link>
          </div>
          <HoldingsTable rows={live.rows.slice(0, 10)} total={live.holdingsValue} compact />
        </section>
        <aside className="stack" style={{ gap: '2rem' }}>
          <section className="section">
            <div className="section-head">
              <h2>Allocation</h2>
              <Link href="/allocation">Details</Link>
            </div>
            {alloc.data && alloc.data.total > 0 && (
              <StackBar parts={alloc.data.dims.assetClass} total={alloc.data.total} format={(v) => money(v, cur)} />
            )}
          </section>
          <Movers rows={live.rows} currency={cur} />
          <Upcoming events={events.data ?? []} />
        </aside>
      </div>
    </div>
  );
}

export function PortfolioChart({ data, mode, currency, benchmarks, height = 300 }: { data: ChartData | null; mode: Mode; currency: string; benchmarks: string[]; height?: number }) {
  const series = useMemo<LineSeries[]>(() => {
    if (!data) return [];
    if (mode === 'value') {
      return [
        { id: 'nw', label: 'Net worth', values: data.netWorth, color: 'var(--series-1)', area: true },
        // Net worth with holdings at what they cost: the gap to the line above is unrealized gain.
        { id: 'cost', label: 'Net worth at cost', values: data.cost.map((c, i) => data.netWorth[i] - data.value[i] + c), color: 'var(--series-neutral)', dashed: true }
      ];
    }
    return [
      { id: 'twr', label: 'Your portfolio', values: data.twr, color: 'var(--series-1)' },
      ...data.benchmarks.map((b, i) => ({ id: b.symbol, label: b.symbol, values: b.values, color: i === 0 ? 'var(--series-2)' : 'var(--series-3)' }))
    ];
  }, [data, mode]);
  if (!data) return <div style={{ height }} className="skeleton" />;
  if (data.dates.length < 2) return <p className="muted">Not enough history for this range yet.</p>;
  return (
    <div className="stack" style={{ gap: '0.5rem' }}>
      <LineChart
        dates={data.dates}
        series={series}
        height={height}
        zeroLine={mode === 'return'}
        yFormat={(v) => (mode === 'value' ? money(v, currency, { compact: true }) : pct(v, 0))}
        tipFormat={(v) => (mode === 'value' ? money(v, currency) : pct(v, 2, true))}
        ariaLabel={mode === 'value' ? 'Net worth over time' : 'Return over time compared with benchmarks'}
      />
      <Legend items={series.map((s) => ({ label: s.label, color: s.color, dashed: s.dashed }))} />
      {mode === 'return' && !benchmarks.length && <p className="small faint">Add a benchmark such as SPY in Settings to compare.</p>}
    </div>
  );
}

function Movers({ rows, currency }: { rows: { asset: { symbol: string; dataSource: string; name: string }; dayChangePct: number; dayChangeBase: number }[]; currency: string }) {
  const sorted = [...rows].filter((r) => r.dayChangePct).sort((a, b) => b.dayChangePct - a.dayChangePct);
  if (!sorted.length) return null;
  const picks = sorted.length > 6 ? [...sorted.slice(0, 3), ...sorted.slice(-3)] : sorted;
  return (
    <section className="section">
      <h2>Today’s movers</h2>
      <table className="ledger">
        <tbody>
          {picks.map((r) => (
            <tr key={r.asset.symbol}>
              <td>
                <Link className="sym" href={`/asset/${r.asset.dataSource}/${encodeURIComponent(r.asset.symbol)}`}>
                  {r.asset.symbol}
                </Link>
              </td>
              <td className="r">
                <span className={signClass(r.dayChangeBase)}>{money(r.dayChangeBase, currency, { sign: true })}</span>
              </td>
              <td className="r" style={{ width: '5.5rem' }}>
                <Pct v={r.dayChangePct} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Upcoming({ events }: { events: AssetEvent[] }) {
  if (!events.length) return null;
  const label = { EARNINGS: 'Earnings', EX_DIVIDEND: 'Ex-dividend', DIVIDEND_PAY: 'Dividend paid', SPLIT: 'Split' } as const;
  return (
    <section className="section">
      <div className="section-head">
        <h2>Coming up</h2>
        <Link href="/calendar">Calendar</Link>
      </div>
      <table className="ledger">
        <tbody>
          {events.slice(0, 8).map((e, i) => (
            <tr key={i}>
              <td className="num" style={{ width: '6.5rem' }}>
                {date(e.date, 'short')}
              </td>
              <td>
                <Link className="sym" href={`/asset/${e.dataSource}/${encodeURIComponent(e.symbol)}`}>
                  {e.symbol}
                </Link>
              </td>
              <td className="muted">{label[e.kind]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
