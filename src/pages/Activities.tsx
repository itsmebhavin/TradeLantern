import { useEffect, useState } from 'react';
import { Link, useSearch } from 'wouter';
import { api, qs, useApi } from '../lib/api';
import { date, money, number, qty, TYPE_LABEL } from '../lib/format';
import { dataChanged, toast } from '../lib/store';
import { PageHead } from '../components/Layout';
import { Empty, ErrorNote, Icon, Loading } from '../components/ui';
import { ActivityForm } from '../components/ActivityForm';
import type { Account, Activity } from '../lib/types';

const PAGE = 100;

/** A dividend saved without shares is stored as 1 share at the full amount, so that one shows no shares or price. */
const showsShares = (a: Activity) => a.type === 'BUY' || a.type === 'SELL' || (a.type === 'DIVIDEND' && a.quantity > 0 && a.quantity !== 1);

export default function Activities() {
  const search = new URLSearchParams(useSearch());
  const [account, setAccount] = useState(search.get('account') ?? '');
  const [type, setType] = useState('');
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<Activity | null | 'new'>(search.get('new') ? 'new' : null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const symbol = search.get('symbol') ?? '';
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 250);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => setOffset(0), [account, type, debounced]);

  const filter = { account, type, q: debounced, symbol };
  const list = useApi<{ total: number; items: Activity[] }>(`/activities${qs({ ...filter, limit: PAGE, offset })}`);
  const accounts = useApi<{ accounts: Account[] }>('/accounts');

  const remove = async (ids: string[]) => {
    if (!confirm(`Delete ${ids.length} activit${ids.length === 1 ? 'y' : 'ies'}? This cannot be undone.`)) return;
    try {
      const r = await api<{ deleted: number }>('/activities/delete', { body: { ids } });
      toast(`Deleted ${r.deleted}`);
      setSelected(new Set());
      dataChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const items = list.data?.items ?? [];
  const allSelected = items.length > 0 && items.every((i) => selected.has(i.id));

  return (
    <div className="page">
      <PageHead
        title="Activities"
        intro="Every buy, sell, dividend, fee and cash movement. Everything else in TradeLantern is calculated from these."
        tools={
          <>
            <a className="btn" href={`/api/activities/export.csv${qs(filter)}`}>
              <Icon name="download" size={16} /> Export CSV
            </a>
            <button className="btn primary" onClick={() => setEditing('new')} disabled={!accounts.data?.accounts.length}>
              <Icon name="plus" size={16} /> Add activity
            </button>
          </>
        }
      />
      {accounts.data && !accounts.data.accounts.length && (
        <Empty title="Add an account first" action={<Link className="btn primary" href="/accounts">Add an account</Link>}>
          Activities belong to an account, such as a brokerage, an IRA or an exchange.
        </Empty>
      )}
      <div className="spread">
        <div className="row">
          <input className="input" style={{ width: 220 }} placeholder="Search symbol or note" aria-label="Search activities" value={text} onChange={(e) => setText(e.target.value)} />
          <select className="select" style={{ width: 'auto' }} aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">All accounts</option>
            {accounts.data?.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select className="select" style={{ width: 'auto' }} aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            {Object.entries(TYPE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {symbol && (
            <Link href="/activities" className="badge">
              {symbol.split(':')[1]} ✕
            </Link>
          )}
        </div>
        {selected.size > 0 && (
          <button className="btn danger" onClick={() => remove([...selected])}>
            <Icon name="trash" size={16} /> Delete {selected.size}
          </button>
        )}
      </div>
      {list.error && <ErrorNote error={list.error} retry={list.reload} />}
      {list.loading ? (
        <Loading rows={8} />
      ) : (
        <div className="table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th style={{ width: 28 }}>
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((i) => i.id)))}
                  />
                </th>
                <th>Date</th>
                <th>Type</th>
                <th>Holding</th>
                <th className="r">Quantity</th>
                <th className="r">Price</th>
                <th className="r">Fee</th>
                <th className="r">Value</th>
                <th>Account</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label="Select"
                      checked={selected.has(a.id)}
                      onChange={() => {
                        const s = new Set(selected);
                        s.has(a.id) ? s.delete(a.id) : s.add(a.id);
                        setSelected(s);
                      }}
                    />
                  </td>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>
                    {date(a.date)}
                    {a.time && <span className="sub">{a.time}</span>}
                  </td>
                  <td>
                    <span className={`badge ${a.type === 'BUY' ? 'up' : a.type === 'SELL' ? 'down' : ''}`}>{TYPE_LABEL[a.type]}</span>
                  </td>
                  <td style={{ maxWidth: 220 }}>
                    {a.symbol ? (
                      <Link className="sym" href={`/asset/${a.dataSource}/${encodeURIComponent(a.symbol)}`}>
                        {a.dataSource === 'MANUAL' ? (a.assetName ?? 'Manual asset') : a.symbol}
                      </Link>
                    ) : (
                      <span className="muted">Cash</span>
                    )}
                    {a.comment && <span className="sub" title={a.comment}>{a.comment}</span>}
                  </td>
                  <td className="r">{showsShares(a) ? qty(a.quantity) : ''}</td>
                  <td className="r">{showsShares(a) ? number(a.unitPrice, 4, 2) : ''}</td>
                  <td className="r">{a.fee ? number(a.fee, 2, 2) : ''}</td>
                  <td className="r">
                    <b>{money(a.type === 'FEE' ? a.fee + a.value : a.value, a.currency)}</b>
                    {a.fxRate && <span className="sub">at {number(a.fxRate, 6)}</span>}
                  </td>
                  <td className="muted small">{a.accountName}</td>
                  <td className="r">
                    <button className="btn ghost sm" aria-label="Edit" onClick={() => setEditing(a)}>
                      <Icon name="edit" size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!items.length && <p className="muted" style={{ padding: '1rem 0' }}>No activities match.</p>}
        </div>
      )}
      {list.data && list.data.total > PAGE && (
        <div className="row">
          <button className="btn" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            Newer
          </button>
          <span className="muted small">
            {offset + 1}–{Math.min(offset + PAGE, list.data.total)} of {list.data.total}
          </span>
          <button className="btn" disabled={offset + PAGE >= list.data.total} onClick={() => setOffset(offset + PAGE)}>
            Older
          </button>
        </div>
      )}
      {editing && <ActivityForm initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
