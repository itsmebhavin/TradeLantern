import { useState } from 'react';
import { qs, useApi } from '../lib/api';
import { money } from '../lib/format';
import { useStore } from '../lib/store';
import { AccountFilter, PageHead } from '../components/Layout';
import { Chips, ErrorNote, Loading, Stat } from '../components/ui';
import { HoldingsTable, LastTradeNotice, useLiveHoldings } from '../components/HoldingsTable';
import type { Summary } from '../lib/types';
import { ASSET_CLASS_LABELS } from '../../shared/geo';

export default function Holdings() {
  const accounts = useStore((s) => s.accountFilter);
  const [view, setView] = useState<'open' | 'closed'>('open');
  const [cls, setCls] = useState('');
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useApi<Summary>(`/portfolio/summary${qs({ range: 'MAX', accounts })}`, 60_000);
  const live = useLiveHoldings(data);
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (loading || !data || !live) return <Loading rows={10} />;
  const classes = [...new Set(data.holdings.map((h) => h.asset.assetClass ?? ''))];
  const match = (h: (typeof live.rows)[number]) =>
    (!cls || (h.asset.assetClass ?? '') === cls) &&
    (!q || `${h.asset.symbol} ${h.asset.name}`.toLowerCase().includes(q.toLowerCase()));
  const rows = (view === 'open' ? live.rows : data.closedHoldings).filter(match);
  const t = data.totals;
  return (
    <div className="page">
      <PageHead
        title="Holdings"
        intro="Each holding across all its accounts. Cost basis includes buy fees; total return adds realized gains and dividends."
        tools={<AccountFilter />}
      />
      <LastTradeNotice rows={live.rows} total={live.holdingsValue} />
      <div className="stats">
        <Stat label="Market value" value={money(live.holdingsValue)} />
        <Stat label="Cost basis" value={money(t.costBasis)} />
        <Stat label="Unrealized" value={money(live.holdingsValue - t.costBasis, undefined, { sign: true })} />
        <Stat label="Realized, all time" value={money(t.realized, undefined, { sign: true })} />
        <Stat label="Dividends and interest" value={money(t.income)} />
        <Stat label="Fees paid" value={money(t.fees)} />
      </div>
      <div className="spread">
        <Chips label="Positions" value={view} onChange={setView} options={[{ id: 'open', label: `Open (${data.holdings.length})` }, { id: 'closed', label: `Closed (${data.closedHoldings.length})` }]} />
        <div className="row">
          <input className="input" style={{ width: 200 }} placeholder="Filter by name" aria-label="Filter holdings" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="select" style={{ width: 'auto' }} aria-label="Asset class" value={cls} onChange={(e) => setCls(e.target.value)}>
            <option value="">All classes</option>
            {classes.map((c) => (
              <option key={c} value={c}>
                {ASSET_CLASS_LABELS[c] ?? 'Unclassified'}
              </option>
            ))}
          </select>
        </div>
      </div>
      <HoldingsTable rows={rows} total={live.holdingsValue} closed={view === 'closed'} />
    </div>
  );
}
