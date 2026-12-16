import { useState } from 'react';
import { Link } from 'wouter';
import { api, useApi } from '../lib/api';
import { dataChanged, toast } from '../lib/store';
import { PageHead } from '../components/Layout';
import { Empty, ErrorNote, Icon, Loading } from '../components/ui';

interface Item {
  id: string;
  kind: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  assetKey?: string;
  activityIds?: string[];
  fix?: { action: string; label: string; payload: any };
}

export default function Health() {
  const { data, error, loading, reload } = useApi<Item[]>('/portfolio/health');
  const [busy, setBusy] = useState<string | null>(null);
  const sync = async () => {
    setBusy('sync');
    try {
      const r = await api<{ synced: number; failed: { symbol: string }[] }>('/market/sync', { method: 'POST' });
      toast(`Updated ${r.synced} price histories${r.failed.length ? `, ${r.failed.length} failed` : ''}`);
      dataChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(null);
    }
  };
  const fix = async (item: Item) => {
    let payload = item.fix!.payload;
    if (item.fix!.action === 'renameSymbol') {
      const next = prompt(`New Yahoo symbol for ${payload.symbol}`, payload.symbol);
      if (!next) return;
      payload = { ...payload, newSymbol: next };
    }
    setBusy(item.id);
    try {
      await api('/portfolio/health/fix', { body: { action: item.fix!.action, payload } });
      toast('Fixed');
      dataChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(null);
    }
  };
  const dismiss = async (item: Item) => {
    await api('/portfolio/health/dismiss', { body: { id: item.id } });
    reload();
    dataChanged();
  };

  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <div className="page">
      <PageHead
        title="Data health"
        intro="Problems in your data that would make numbers wrong, found by checking your trades against market prices, splits and dividends."
        tools={
          <button className="btn" onClick={sync} disabled={busy === 'sync'}>
            <Icon name="refresh" size={16} /> {busy === 'sync' ? 'Updating…' : 'Update prices now'}
          </button>
        }
      />
      {loading || !data ? (
        <Loading rows={6} />
      ) : !data.length ? (
        <Empty title="Nothing to fix">Your trades, prices, splits and dividends line up.</Empty>
      ) : (
        <div className="rule-list">
          {data.map((i) => (
            <div className="rule-item" key={i.id}>
              <span className={i.severity === 'error' ? 'down' : i.severity === 'warning' ? '' : 'faint'} style={{ color: i.severity === 'warning' ? 'var(--warn)' : undefined }} aria-label={i.severity}>
                <Icon name={i.severity === 'info' ? 'info' : 'warn'} />
              </span>
              <div className="spread" style={{ alignItems: 'flex-start' }}>
                <div style={{ maxWidth: '72ch' }}>
                  <b>{i.title}</b>
                  <p className="muted">{i.detail}</p>
                  {i.assetKey && (
                    <p className="small">
                      <Link href={`/asset/${i.assetKey.split(':')[0]}/${encodeURIComponent(i.assetKey.split(':').slice(1).join(':'))}`}>Open holding</Link>
                      {i.activityIds?.length ? (
                        <>
                          {' · '}
                          <Link href={`/activities?symbol=${encodeURIComponent(i.assetKey)}`}>See activities</Link>
                        </>
                      ) : null}
                    </p>
                  )}
                </div>
                <div className="row">
                  {i.fix && (
                    <button className="btn primary sm" disabled={busy === i.id} onClick={() => fix(i)}>
                      {i.fix.label}
                    </button>
                  )}
                  {i.kind !== 'ENGINE' && i.kind !== 'SYNC_ERROR' && (
                    <button className="btn ghost sm" onClick={() => dismiss(i)}>
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
