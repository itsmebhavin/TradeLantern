import { useState } from 'react';
import { Link } from 'wouter';
import { api, useApi } from '../lib/api';
import { date, money } from '../lib/format';
import { dataChanged, toast, useSettings } from '../lib/store';
import { PageHead } from '../components/Layout';
import { Drawer, ErrorNote, Field, Icon, Loading, Notice } from '../components/ui';
import type { Account, Summary } from '../lib/types';
import { COST_BASIS_METHODS } from '../../shared/engine/types';
import { CURRENCIES } from '../../shared/settings';
import { ASSET_CLASS_LABELS, ASSET_SUB_CLASS_LABELS } from '../../shared/geo';

export default function Accounts() {
  const { data, error, loading, reload } = useApi<{ accounts: Account[]; platforms: { id: string; name: string }[] }>('/accounts');
  const summary = useApi<Summary>('/portfolio/summary?range=MAX');
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [manual, setManual] = useState(false);
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={6} />;
  const valueOf = (id: string) => summary.data?.accounts.find((a) => a.id === id);
  return (
    <div className="page">
      <PageHead
        title="Accounts"
        intro="Each account keeps its own lots, so a sell only uses shares from the account it was made in, with that account’s cost-basis method."
        tools={
          <>
            <button className="btn" onClick={() => setManual(true)}>
              Add manual asset
            </button>
            <button className="btn primary" onClick={() => setEditing('new')}>
              <Icon name="plus" size={16} /> Add account
            </button>
          </>
        }
      />
      <div className="table-wrap">
        <table className="ledger">
          <thead>
            <tr>
              <th>Account</th>
              <th>Cost basis</th>
              <th>Cash</th>
              <th className="r">Holdings</th>
              <th className="r">Cash balance</th>
              <th className="r">Total</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.accounts.map((a) => {
              const v = valueOf(a.id);
              return (
                <tr key={a.id}>
                  <td>
                    <b>{a.name}</b>
                    <span className="sub">
                      {[a.platformName, a.currency, `${a.activityCount} activities`, a.isExcluded ? 'excluded from totals' : null].filter(Boolean).join(', ')}
                    </span>
                  </td>
                  <td>{COST_BASIS_METHODS.find((m) => m.id === a.costBasisMethod)?.label}</td>
                  <td className="muted">{a.cashMode === 'LEDGER' ? 'Follows activities' : 'Recorded balances'}</td>
                  <td className="r">{v ? money(v.holdingsValue) : '—'}</td>
                  <td className="r">{v ? money(v.cash) : '—'}</td>
                  <td className="r">
                    <b>{v ? money(v.value) : '—'}</b>
                  </td>
                  <td className="r">
                    <div className="row" style={{ justifyContent: 'flex-end', gap: '0.25rem' }}>
                      <Link className="btn ghost sm" href={`/activities?account=${a.id}`}>
                        Activities
                      </Link>
                      <button className="btn ghost sm" onClick={() => setEditing(a)} aria-label={`Edit ${a.name}`}>
                        <Icon name="edit" size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!data.accounts.length && <p className="muted">No accounts yet. Add one, or import from Ghostfolio and your accounts come with it.</p>}
      {editing && <AccountForm account={editing === 'new' ? null : editing} platforms={data.platforms} onClose={() => setEditing(null)} />}
      {manual && <ManualAssetForm onClose={() => setManual(false)} />}
    </div>
  );
}

function AccountForm({ account, platforms, onClose }: { account: Account | null; platforms: { id: string; name: string }[]; onClose: () => void }) {
  const settings = useSettings();
  const [name, setName] = useState(account?.name ?? '');
  const [currency, setCurrency] = useState(account?.currency ?? settings.baseCurrency);
  const [platformName, setPlatformName] = useState(account?.platformName ?? '');
  const [method, setMethod] = useState(account?.costBasisMethod ?? settings.defaultCostBasisMethod);
  const [cashMode, setCashMode] = useState(account?.cashMode ?? 'BALANCES');
  const [excluded, setExcluded] = useState(account?.isExcluded ?? false);
  const [comment, setComment] = useState(account?.comment ?? '');
  const [balDate, setBalDate] = useState(new Date().toISOString().slice(0, 10));
  const [balValue, setBalValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setError(null);
    const body = { name, currency, platformName: platformName || null, costBasisMethod: method, cashMode, isExcluded: excluded, comment: comment || null };
    try {
      if (account) await api(`/accounts/${account.id}`, { method: 'PUT', body });
      else await api('/accounts', { body });
      toast(account ? 'Account saved' : 'Account added');
      dataChanged();
      onClose();
    } catch (e: any) {
      setError(e.message);
    }
  };
  const remove = async () => {
    if (!account) return;
    if (!confirm(`Delete ${account.name} and its ${account.activityCount} activities? This cannot be undone.`)) return;
    await api(`/accounts/${account.id}`, { method: 'DELETE' });
    toast('Account deleted');
    dataChanged();
    onClose();
  };
  const addBalance = async () => {
    if (!account) return;
    try {
      await api(`/accounts/${account.id}/balances`, { body: { date: balDate, value: Number(balValue) } });
      setBalValue('');
      toast('Balance recorded');
      dataChanged();
    } catch (e: any) {
      setError(e.message);
    }
  };
  const removeBalance = async (id: string) => {
    if (!account) return;
    await api(`/accounts/${account.id}/balances/${id}`, { method: 'DELETE' });
    dataChanged();
  };
  const changedMethod = account && account.costBasisMethod !== method;

  return (
    <Drawer
      title={account ? `Edit ${account.name}` : 'Add account'}
      onClose={onClose}
      footer={
        <>
          {account ? (
            <button className="btn danger" onClick={remove}>
              Delete account
            </button>
          ) : (
            <span />
          )}
          <div className="row">
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" onClick={save}>
              {account ? 'Save changes' : 'Add account'}
            </button>
          </div>
        </>
      }
    >
      {error && <Notice kind="error">{error}</Notice>}
      <div className="form-grid">
        <Field label="Name" className="span-2">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Fidelity brokerage" />
        </Field>
        <Field label="Currency">
          <select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Platform">
          <input className="input" list="platforms" value={platformName} onChange={(e) => setPlatformName(e.target.value)} placeholder="e.g. Fidelity" />
          <datalist id="platforms">
            {platforms.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
        </Field>
        <div className="field span-2">
          <span>Cost basis for sells</span>
          <div className="stack" style={{ gap: '0.4rem' }}>
            {COST_BASIS_METHODS.map((m) => (
              <label key={m.id} className="check" style={{ alignItems: 'flex-start' }}>
                <input type="radio" name="method" checked={method === m.id} onChange={() => setMethod(m.id)} style={{ marginTop: 4 }} />
                <span>
                  <b>{m.label}</b> <span className="muted small">{m.help}</span>
                </span>
              </label>
            ))}
          </div>
          {changedMethod && <span className="hint">Changing this recalculates every past sell in this account.</span>}
        </div>
        <div className="field span-2">
          <span>Cash balance</span>
          <label className="check">
            <input type="radio" checked={cashMode === 'BALANCES'} onChange={() => setCashMode('BALANCES')} />
            Use the balances I record (as Ghostfolio does)
          </label>
          <label className="check">
            <input type="radio" checked={cashMode === 'LEDGER'} onChange={() => setCashMode('LEDGER')} />
            Follow deposits, trades, dividends and fees from my last recorded balance
          </label>
        </div>
        <label className="check span-2">
          <input type="checkbox" checked={excluded} onChange={(e) => setExcluded(e.target.checked)} />
          Leave this account out of totals and performance
        </label>
        <Field label="Note" className="span-2">
          <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
      {account && (
        <section className="section">
          <h3>Recorded cash balances</h3>
          <div className="row">
            <input className="input" type="date" style={{ width: 'auto' }} value={balDate} onChange={(e) => setBalDate(e.target.value)} aria-label="Balance date" />
            <input className="input num" style={{ width: 140 }} inputMode="decimal" placeholder={`Amount in ${account.currency}`} value={balValue} onChange={(e) => setBalValue(e.target.value)} aria-label="Balance" />
            <button className="btn" onClick={addBalance} disabled={!balValue}>
              Record balance
            </button>
          </div>
          {account.balances.length > 0 && (
            <table className="ledger small">
              <tbody>
                {account.balances.map((b) => (
                  <tr key={b.id}>
                    <td>{date(b.date)}</td>
                    <td className="r">{money(b.value, account.currency)}</td>
                    <td className="r">
                      <button className="btn ghost sm" onClick={() => removeBalance(b.id)} aria-label="Delete balance">
                        <Icon name="trash" size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </Drawer>
  );
}

function ManualAssetForm({ onClose }: { onClose: () => void }) {
  const settings = useSettings();
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState(settings.baseCurrency);
  const [assetClass, setAssetClass] = useState('REAL_ESTATE');
  const [sub, setSub] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await api('/market/manual-asset', { body: { name, currency, assetClass: assetClass || null, assetSubClass: sub || null } });
      toast(`${name} added. Record buys or a liability for it from Activities.`);
      onClose();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <Drawer
      title="Add manual asset"
      onClose={onClose}
      footer={
        <>
          <span />
          <button className="btn primary" onClick={save} disabled={!name}>
            Add asset
          </button>
        </>
      }
    >
      <p className="muted">For things without a ticker: a home, a private company, a collectible, or a loan. You set its value yourself on its page.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="form-grid">
        <Field label="Name" className="span-2">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Car loan" />
        </Field>
        <Field label="Currency">
          <select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Asset class">
          <select className="select" value={assetClass} onChange={(e) => setAssetClass(e.target.value)}>
            <option value="">None (a liability)</option>
            {Object.entries(ASSET_CLASS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kind" className="span-2">
          <select className="select" value={sub} onChange={(e) => setSub(e.target.value)}>
            <option value="">—</option>
            {Object.entries(ASSET_SUB_CLASS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Drawer>
  );
}
