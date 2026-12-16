import { useState } from 'react';
import { qs, useApi } from '../lib/api';
import { date, money, pct } from '../lib/format';
import { useSettings, useStore } from '../lib/store';
import { AccountFilter, PageHead } from '../components/Layout';
import { Chips, ErrorNote, Loading, Pct, Stat } from '../components/ui';
import { BarList, Columns, ReturnsHeatmap } from '../charts/Bars';
import { PortfolioChart } from './Overview';
import type { ChartData } from '../lib/types';
import { RANGES } from '../../shared/engine/periods';

interface PerfData {
  baseCurrency: string;
  ranges: { id: string; label: string; twr: number; mwr: number | null; mwrAnnualized: number | null; netGain: number; twrAnnualized: number | null }[];
  matched: { symbol: string; endValue: number | null; netGain: number | null }[];
  monthly: Record<string, (number | null)[]>;
  yearly: { year: string; twr: number; netGain: number }[];
  contributions: { assetKey: string; symbol: string; name: string; contribution: number }[];
  realizedByYear: { year: string; proceeds: number; cost: number; gain: number; shortTerm: number; longTerm: number; count: number }[];
  period: {
    twr: number;
    twrPrice: number;
    mwr: number | null;
    simpleReturn: number | null;
    netGain: number;
    inflow: number;
    outflow: number;
    income: number;
    fees: number;
    realized: number;
    startValue: number;
    endValue: number;
    maxDrawdown: { drawdown: number; peak: string | null; trough: string | null };
    volatility: number | null;
  };
}

export default function Performance() {
  const settings = useSettings();
  const accounts = useStore((s) => s.accountFilter);
  const [range, setRange] = useState('YTD');
  const perf = useApi<PerfData>(`/portfolio/performance${qs({ range, accounts })}`);
  const chart = useApi<ChartData>(`/portfolio/chart${qs({ range, accounts })}`);
  if (perf.error) return <ErrorNote error={perf.error} retry={perf.reload} />;
  if (perf.loading || !perf.data) return <Loading rows={8} />;
  const d = perf.data;
  const p = d.period;
  const cur = d.baseCurrency;
  const label = RANGES.find((r) => r.id === range)?.label ?? range;
  return (
    <div className="page">
      <PageHead
        title="Performance"
        intro="Time-weighted return measures the investments, so you can compare with an index. Your return (money-weighted) measures what your money earned, given when you added it."
        tools={<AccountFilter />}
      />
      <section className="section">
        <div className="spread">
          <h2>Return compared with {settings.benchmarks.join(' and ') || 'no benchmark'}</h2>
          <Chips label="Range" value={range} onChange={setRange} options={RANGES} />
        </div>
        <PortfolioChart data={chart.data} mode="return" currency={cur} benchmarks={settings.benchmarks} height={300} />
      </section>

      <div className="stats">
        <Stat label={`Time-weighted, ${label}`} value={<Pct v={p.twr} />} note={`${pct(p.twrPrice, 2, true)} from prices alone`} />
        <Stat label="Your return" value={<Pct v={p.mwr} />} help="Money-weighted return (XIRR) over the range." />
        <Stat label="Gain" value={<span className={p.netGain >= 0 ? 'up' : 'down'}>{money(p.netGain, cur, { sign: true })}</span>} note={`incl. ${money(p.income, cur)} income`} />
        <Stat label="Bought / sold" value={money(p.inflow, cur)} note={`${money(p.outflow, cur)} sold`} />
        <Stat
          label="Worst drop"
          value={<Pct v={p.maxDrawdown.drawdown} />}
          note={p.maxDrawdown.peak ? `${date(p.maxDrawdown.peak, 'short')} to ${date(p.maxDrawdown.trough, 'short')}` : undefined}
          help="Largest fall from a high, by time-weighted value."
        />
        <Stat label="Volatility" value={p.volatility === null ? '—' : pct(p.volatility, 1)} note="a year, from daily moves" />
      </div>
      {d.matched.filter((m) => m.netGain !== null).map((m) => {
        const diff = p.netGain - (m.netGain ?? 0);
        return (
          <p key={m.symbol} className="muted" style={{ marginTop: '-1rem' }}>
            The same money, put into <b>{m.symbol}</b> on the same days, would have gained <b>{money(m.netGain, cur, { sign: true })}</b> over {label}.
            You did <b className={diff >= 0 ? 'up' : 'down'}>{money(Math.abs(diff), cur)} {diff >= 0 ? 'better' : 'worse'}</b>.
          </p>
        );
      })}

      <section className="section">
        <h2>Returns by period</h2>
        <div className="table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Period</th>
                <th className="r">Time-weighted</th>
                <th className="r">Per year</th>
                <th className="r">Your return</th>
                <th className="r">Your return per year</th>
                <th className="r">Gain</th>
              </tr>
            </thead>
            <tbody>
              {d.ranges.map((r) => (
                <tr key={r.id}>
                  <td>{r.label}</td>
                  <td className="r">
                    <Pct v={r.twr} />
                  </td>
                  <td className="r">{r.twrAnnualized === null ? '' : <Pct v={r.twrAnnualized} />}</td>
                  <td className="r">
                    <Pct v={r.mwr} />
                  </td>
                  <td className="r">{r.mwrAnnualized === null ? '—' : <Pct v={r.mwrAnnualized} />}</td>
                  <td className="r">
                    <span className={r.netGain >= 0 ? 'up' : 'down'}>{money(r.netGain, cur, { sign: true })}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <h2>Monthly returns</h2>
        <ReturnsHeatmap data={d.monthly} />
      </section>

      <div className="grid-2 even">
        <section className="section">
          <h2>What drove the {label} result</h2>
          <p className="small muted">Each holding’s gain or loss over the range, including dividends and sales.</p>
          <BarList rows={d.contributions.map((c) => ({ key: c.assetKey, label: c.symbol, value: c.contribution, href: `/asset/${c.assetKey.split(':')[0]}/${encodeURIComponent(c.symbol)}` }))} format={(v) => money(v, cur, { sign: true })} />
        </section>
        <section className="section">
          <h2>Calendar years</h2>
          <Columns ariaLabel="Time-weighted return by year" signed labels={d.yearly.length <= 12} height={220} items={d.yearly.map((y) => ({ label: y.year, value: y.twr, tip: `${y.year}: gain ${money(y.netGain, cur, { sign: true })}` }))} format={(v) => pct(v, 1, true)} />
        </section>
      </div>
    </div>
  );
}
