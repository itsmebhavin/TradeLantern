import { useState } from 'react';
import { Link } from 'wouter';
import { qs, useApi } from '../lib/api';
import { date, money, qty } from '../lib/format';
import { useStore } from '../lib/store';
import { AccountFilter, PageHead } from '../components/Layout';
import { ErrorNote, Icon, Loading, Notice, Stat } from '../components/ui';

interface Report {
  baseCurrency: string;
  years: string[];
  rows: { activityId: string; account: string; symbol: string; name: string; acquired: string; sold: string; quantity: number; proceeds: number; cost: number; gain: number; term: 'SHORT' | 'LONG'; method: string; days: number }[];
  totals: { proceeds: number; cost: number; washSales: number; gain: number; shortTerm: number; longTerm: number };
}

export default function Taxes() {
  const accounts = useStore((s) => s.accountFilter);
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const { data, error, loading, reload } = useApi<Report>(`/portfolio/realized${qs({ year, accounts })}`);
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={8} />;
  const years = [...new Set([String(new Date().getFullYear()), ...data.years])].sort().reverse();
  const cur = data.baseCurrency;
  return (
    <div className="page">
      <PageHead
        title="Realized gains"
        intro="Every sale matched to the lots it closed, using each account’s cost-basis method. Gains are in your base currency at the exchange rates of the buy and sell days."
        tools={
          <>
            <AccountFilter />
            <select className="select" style={{ width: 'auto' }} value={year} onChange={(e) => setYear(e.target.value)} aria-label="Tax year">
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
              <option value="">All years</option>
            </select>
            <a className="btn" href={`/api/portfolio/realized.csv${qs({ year, accounts })}`}>
              <Icon name="download" size={16} /> Download CSV
            </a>
          </>
        }
      />
      <div className="stats">
        <Stat label="Proceeds" value={money(data.totals.proceeds, cur)} />
        <Stat label="Cost basis" value={money(data.totals.cost, cur)} />
        {data.totals.washSales > 0 && <Stat label="Wash sales" value={money(data.totals.washSales, cur, { sign: true })} note="losses not allowed yet, added back" />}
        <Stat label="Net gain" value={<span className={data.totals.gain >= 0 ? 'up' : 'down'}>{money(data.totals.gain, cur, { sign: true })}</span>} />
        <Stat label="Short term" value={money(data.totals.shortTerm, cur, { sign: true })} note="held one year or less" />
        <Stat label="Long term" value={money(data.totals.longTerm, cur, { sign: true })} note="held more than one year" />
      </div>
      <Notice>
        A worksheet to check against your broker’s 1099-B or tax statement, not tax advice. Wash sales count only if you enter them on a holding’s page, and they are not split into short and long term. Accounts you have excluded, such as IRAs, are left out unless you pick them.
      </Notice>
      {data.rows.length ? (
        <div className="table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Holding</th>
                <th>Account</th>
                <th className="r">Quantity</th>
                <th>Acquired</th>
                <th>Sold</th>
                <th className="r">Proceeds</th>
                <th className="r">Cost basis</th>
                <th className="r">Gain</th>
                <th>Term</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r, i) => (
                <tr key={`${r.activityId}${i}`}>
                  <td>
                    <b>{r.symbol}</b>
                    <span className="sub">{r.name}</span>
                  </td>
                  <td className="muted small">{r.account}</td>
                  <td className="r">{qty(r.quantity)}</td>
                  <td>{date(r.acquired)}</td>
                  <td>{date(r.sold)}</td>
                  <td className="r">{money(r.proceeds, cur)}</td>
                  <td className="r">{money(r.cost, cur)}</td>
                  <td className="r">
                    <b className={r.gain >= 0 ? 'up' : 'down'}>{money(r.gain, cur, { sign: true })}</b>
                  </td>
                  <td>
                    <span className={`badge ${r.term === 'LONG' ? 'up' : ''}`}>{r.term === 'LONG' ? 'Long' : 'Short'}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">
          No sales in {year || 'any year'}. <Link href="/activities">Record a sell</Link> to see it here.
        </p>
      )}
    </div>
  );
}
