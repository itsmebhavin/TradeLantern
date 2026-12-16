import { Link } from 'wouter';
import { qs, useApi } from '../lib/api';
import { date, money, number, pct } from '../lib/format';
import { useStore } from '../lib/store';
import { AccountFilter, PageHead } from '../components/Layout';
import { Empty, ErrorNote, Loading, Stat } from '../components/ui';
import { BarList, Columns } from '../charts/Bars';
import type { AssetEvent } from '../lib/types';

interface DividendData {
  baseCurrency: string;
  events: { activityId: string; assetKey: string | null; symbol: string; date: string; type: string; netBase: number; feeBase: number; perShare: number | null }[];
  byMonth: { month: string; value: number }[];
  byYear: { year: string; value: number }[];
  byHolding: { assetKey: string; symbol: string; value: number }[];
  projected: { assetKey: string; symbol: string; name: string; perShare: number; currency: string; annual: number; yieldOnCost: number; currentYield: number; payments: number }[];
  projectedTotal: number;
  trailing12: number;
}

export default function Income() {
  const accounts = useStore((s) => s.accountFilter);
  const { data, error, loading, reload } = useApi<DividendData>(`/portfolio/dividends${qs({ accounts })}`);
  const events = useApi<AssetEvent[]>('/market/events');
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={8} />;
  const cur = data.baseCurrency;
  const last24 = fillMonths(data.byMonth, 24);
  const thisYear = data.byYear.find((y) => y.year === String(new Date().getFullYear()))?.value ?? 0;
  return (
    <div className="page">
      <PageHead
        title="Income"
        intro="Dividends and interest you recorded, after tax withheld, and what your current holdings are likely to pay over the next year."
        tools={<AccountFilter />}
      />
      <div className="stats">
        <Stat label="Last 12 months" value={money(data.trailing12, cur)} />
        <Stat label="This year" value={money(thisYear, cur)} />
        <Stat label="Next 12 months, estimated" value={money(data.projectedTotal, cur)} note="from the last year of payouts, before tax" help="Each holding’s dividends per share over the past 12 months, times the shares you hold now." />
        <Stat label="All time" value={money(data.byYear.reduce((s, y) => s + y.value, 0), cur)} />
      </div>
      {!data.events.length && (
        <Empty title="No dividends recorded yet" action={<Link className="btn" href="/health">Find missing dividends</Link>}>
          Data health compares the dividends your holdings paid with what you recorded and can add the missing ones.
        </Empty>
      )}
      {data.events.length > 0 && (
        <section className="section">
          <h2>By month</h2>
          <Columns ariaLabel="Income by month, last 24 months" items={last24.map((m) => ({ label: m.label, value: m.value, tip: m.tip }))} format={(v) => money(v, cur)} />
        </section>
      )}
      <div className="grid-2 even">
        <section className="section">
          <h2>Expected over the next year</h2>
          {data.projected.length ? (
            <div className="table-wrap">
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Holding</th>
                    <th className="r">Per share, 12 mo</th>
                    <th className="r">Yield</th>
                    <th className="r">On cost</th>
                    <th className="r">Expected</th>
                  </tr>
                </thead>
                <tbody>
                  {data.projected.map((p) => (
                    <tr key={p.assetKey}>
                      <td>
                        <Link className="sym" href={`/asset/${p.assetKey.split(':')[0]}/${encodeURIComponent(p.symbol)}`}>
                          {p.symbol}
                        </Link>
                        <span className="sub">{p.payments} payment{p.payments === 1 ? '' : 's'} in 12 months</span>
                      </td>
                      <td className="r">
                        {number(p.perShare, 4)} {p.currency}
                      </td>
                      <td className="r">{pct(p.currentYield, 2)}</td>
                      <td className="r">{pct(p.yieldOnCost, 2)}</td>
                      <td className="r">
                        <b>{money(p.annual, cur)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">None of your holdings paid a dividend in the past year.</p>
          )}
        </section>
        <section className="section">
          <h2>Received by holding</h2>
          {data.byHolding.length ? <BarList rows={data.byHolding.map((h) => ({ key: h.assetKey, label: h.symbol, value: h.value }))} format={(v) => money(v, cur)} /> : <p className="muted">Nothing yet.</p>}
          {events.data && events.data.some((e) => e.kind !== 'EARNINGS') && (
            <>
              <h2 style={{ marginTop: '1rem' }}>Upcoming dividend dates</h2>
              <table className="ledger">
                <tbody>
                  {events.data
                    .filter((e) => e.kind !== 'EARNINGS')
                    .map((e, i) => (
                      <tr key={i}>
                        <td>{date(e.date)}</td>
                        <td>
                          <b>{e.symbol}</b>
                        </td>
                        <td className="muted">{e.kind === 'EX_DIVIDEND' ? 'Ex-dividend' : 'Paid'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      </div>
      {data.events.length > 0 && (
        <section className="section">
          <h2>Payments</h2>
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>From</th>
                  <th>Type</th>
                  <th className="r">Per share</th>
                  <th className="r">Withheld</th>
                  <th className="r">Received</th>
                </tr>
              </thead>
              <tbody>
                {data.events.slice(0, 60).map((e) => (
                  <tr key={e.activityId}>
                    <td>{date(e.date)}</td>
                    <td>
                      <b>{e.symbol}</b>
                    </td>
                    <td className="muted">{e.type === 'DIVIDEND' ? 'Dividend' : 'Interest'}</td>
                    <td className="r">{e.perShare ? number(e.perShare, 4) : ''}</td>
                    <td className="r">{e.feeBase ? money(e.feeBase, cur) : ''}</td>
                    <td className="r">
                      <b>{money(e.netBase, cur)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.events.length > 60 && (
            <p className="small muted">
              The latest 60 of {data.events.length}. <Link href="/activities?type=DIVIDEND,INTEREST">See them all in Activities</Link>.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function fillMonths(byMonth: { month: string; value: number }[], n: number) {
  const map = new Map(byMonth.map((m) => [m.month, m.value]));
  const out: { label: string; value: number; tip: string }[] = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    out.push({
      label: d.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }),
      value: map.get(key) ?? 0,
      tip: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    });
  }
  return out;
}
