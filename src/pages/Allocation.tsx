import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api, qs, useApi } from '../lib/api';
import { money, pct } from '../lib/format';
import { dataChanged, setState, toast, useSettings, useStore } from '../lib/store';
import { AccountFilter, PageHead } from '../components/Layout';
import { Chips, ErrorNote, Icon, Loading, Tabs } from '../components/ui';
import { BarList, StackBar } from '../charts/Bars';
import type { AllocationData, Bucket } from '../lib/types';
import { ASSET_CLASS_LABELS } from '../../shared/geo';

const DIMS = [
  { id: 'assetClass', label: 'Asset class' },
  { id: 'assetSubClass', label: 'Kind' },
  { id: 'sector', label: 'Sector' },
  { id: 'region', label: 'Region' },
  { id: 'country', label: 'Country' },
  { id: 'market', label: 'Developed / emerging' },
  { id: 'currency', label: 'Currency' },
  { id: 'account', label: 'Account' },
  { id: 'platform', label: 'Platform' },
  { id: 'exposure', label: 'Look-through' }
] as const;

const NOTES: Record<string, string> = {
  sector: 'Funds count by the sectors they hold. Crypto and cash are shown apart.',
  region: 'Funds without a country breakdown show as Unknown; set one on the fund’s page.',
  country: 'Funds without a country breakdown show as Unknown; set one on the fund’s page.',
  exposure: 'Your real exposure to each company: direct shares plus what your funds hold in their top holdings.',
  currency: 'The currency each holding is priced in, and the currency of each cash balance.'
};

interface Rule {
  id: string;
  group: string;
  title: string;
  status: 'pass' | 'warn' | 'info';
  detail: string;
}

export default function Allocation() {
  const accounts = useStore((s) => s.accountFilter);
  const [dim, setDim] = useState<(typeof DIMS)[number]['id']>('assetClass');
  const [base, setBase] = useState<'total' | 'invested'>('total');
  const { data, error, loading, reload } = useApi<AllocationData>(`/portfolio/allocation${qs({ accounts })}`);
  const rules = useApi<Rule[]>(`/portfolio/xray${qs({ accounts })}`);
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={8} />;
  const cur = data.baseCurrency;
  let rows = data.dims[dim] ?? [];
  const cashLike = ['assetClass', 'assetSubClass', 'currency', 'account', 'platform'].includes(dim);
  if (base === 'invested' && cashLike) rows = rows.filter((r) => !(r.key === 'LIQUIDITY' || r.key === 'CASH'));
  const total = cashLike ? (base === 'invested' ? data.holdingsValue : data.total) : data.holdingsValue;
  const showBase = cashLike && data.cash > 0;
  return (
    <div className="page">
      <PageHead title="Allocation & X-ray" intro="Where your money sits, and checks for concentration, costs and data problems." tools={<AccountFilter />} />
      <section className="section">
        <Tabs label="Group by" value={dim} onChange={setDim} options={DIMS.map((d) => ({ id: d.id, label: d.label }))} />
        <div className="spread">
          <p className="small muted">
            {NOTES[dim] ?? ''} Percentages are of {cashLike && base === 'total' ? 'investments plus cash' : 'investments'} ({money(total, cur)}){data.liabilities > 0 ? `; ${money(data.liabilities, cur)} of liabilities is not counted` : ''}.
          </p>
          {showBase && <Chips label="Percent of" value={base} onChange={setBase} options={[{ id: 'total', label: 'With cash' }, { id: 'invested', label: 'Investments only' }]} />}
        </div>
        {rows.length > 0 && dim !== 'exposure' && <StackBar parts={rows} total={total} format={(v) => money(v, cur)} />}
        <BarList
          rows={rows.map((r) => ({
            key: r.key,
            label: r.label,
            value: r.value,
            href: dim === 'exposure' ? (r.key.includes(':') || r.key.startsWith('REST') ? undefined : `/asset/YAHOO/${encodeURIComponent(r.key)}`) : undefined
          }))}
          format={(v) => money(v, cur)}
          share={total}
          limit={dim === 'exposure' ? 20 : 15}
        />
      </section>

      {dim === 'assetClass' && <Targets buckets={data.dims.assetClass} total={data.total} currency={cur} />}

      <section className="section">
        <h2>X-ray</h2>
        <p className="small muted">
          Limits are yours to set in <Link href="/settings">Settings</Link>.
        </p>
        {rules.data && (
          <div className="rule-list">
            {rules.data.map((r) => (
              <div className="rule-item" key={r.id}>
                <span className={r.status === 'warn' ? 'down' : r.status === 'pass' ? 'up' : 'faint'} aria-label={r.status === 'warn' ? 'Needs attention' : r.status === 'pass' ? 'Fine' : 'Information'}>
                  <Icon name={r.status === 'warn' ? 'warn' : r.status === 'pass' ? 'check' : 'info'} />
                </span>
                <div>
                  <b>{r.title}</b> <span className="badge">{r.group}</span>
                  <p className="muted">
                    {r.detail}
                    {r.id === 'data' && r.status === 'warn' && (
                      <>
                        {' '}
                        <Link href="/health">Open data health</Link>
                      </>
                    )}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      <p className="small faint">
        Totals: {money(data.holdingsValue, cur)} invested, {money(data.cash, cur)} cash, {pct(data.total ? data.cash / data.total : 0, 1)} of it cash.
      </p>
    </div>
  );
}

/** Target mix per asset class, how far each has drifted, and what would rebalance it. */
function Targets({ buckets, total, currency }: { buckets: Bucket[]; total: number; currency: string }) {
  const settings = useSettings();
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    setDraft(Object.fromEntries(Object.entries(settings.targets).map(([k, v]) => [k, String(+(v * 100).toFixed(2))])));
  }, [settings.targets]);
  const keys = [...new Set([...Object.keys(ASSET_CLASS_LABELS), ...buckets.map((b) => b.key)])].filter((k) => k !== 'UNKNOWN');
  const sum = keys.reduce((s, k) => s + (Number(draft[k]) || 0), 0);
  const save = async () => {
    const targets = Object.fromEntries(keys.filter((k) => Number(draft[k]) > 0).map((k) => [k, Number(draft[k]) / 100]));
    try {
      const r = await api<{ settings: any }>('/settings', { method: 'PUT', body: { targets } });
      setState((s) => ({ user: s.user ? { ...s.user, settings: r.settings } : s.user }));
      toast('Targets saved');
      dataChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const hasTargets = Object.keys(settings.targets).length > 0;
  return (
    <section className="section">
      <div className="spread">
        <h2>Targets and rebalancing</h2>
        <button className="btn" onClick={save} disabled={Math.abs(sum - 100) > 0.01 && sum !== 0}>
          Save targets
        </button>
      </div>
      <p className="small muted">
        Set the mix you want. The last column is what to buy (+) or sell (−) in each class to get back to it, using your current total of {money(total, currency)}.
        {Math.abs(sum - 100) > 0.01 && sum !== 0 && <b> Targets add up to {sum.toFixed(1)}%; make them 100%.</b>}
      </p>
      <div className="table-wrap">
        <table className="ledger">
          <thead>
            <tr>
              <th>Asset class</th>
              <th className="r">Now</th>
              <th className="r" style={{ width: 120 }}>Target %</th>
              <th className="r">Drift</th>
              <th className="r">To rebalance</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => {
              const cur = buckets.find((b) => b.key === k)?.value ?? 0;
              const t = Number(draft[k]) / 100 || 0;
              const nowPct = total ? cur / total : 0;
              const drift = nowPct - t;
              const move = t * total - cur;
              if (!cur && !t && !hasTargets) return null;
              return (
                <tr key={k}>
                  <td>{ASSET_CLASS_LABELS[k] ?? k}</td>
                  <td className="r">{pct(nowPct, 1)}</td>
                  <td className="r">
                    <input
                      className="input num"
                      style={{ minHeight: 0, padding: '0.2rem 0.4rem' }}
                      inputMode="decimal"
                      aria-label={`Target for ${ASSET_CLASS_LABELS[k] ?? k}`}
                      value={draft[k] ?? ''}
                      onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                    />
                  </td>
                  <td className="r">{t || hasTargets ? <span className={Math.abs(drift) > settings.xray.maxDriftPct ? 'down' : ''}>{`${drift >= 0 ? '+' : '−'}${(Math.abs(drift) * 100).toFixed(1)} pts`}</span> : ''}</td>
                  <td className="r">{t || hasTargets ? <b>{money(move, currency, { sign: true })}</b> : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
