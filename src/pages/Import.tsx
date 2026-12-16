import { useState } from 'react';
import { Link } from 'wouter';
import { api, useApi } from '../lib/api';
import { date, number, TYPE_LABEL } from '../lib/format';
import { dataChanged, toast } from '../lib/store';
import { PageHead } from '../components/Layout';
import { Field, Icon, Notice } from '../components/ui';
import type { Account } from '../lib/types';

const STATUS = {
  new: { label: 'New', tone: 'up' },
  duplicate: { label: 'Duplicate', tone: 'warn' },
  possible: { label: 'Possible duplicate', tone: 'warn' },
  error: { label: 'Error', tone: 'down' }
};

interface Plan {
  format: 'ghostfolio-json' | 'csv' | 'robinhood-csv';
  baseCurrency: string | null;
  accounts: { ref: string; name: string; currency: string; existingId: string | null; balances: unknown[]; platform: string | null }[];
  manualAssets: { symbol: string; name: string }[];
  rows: { line: number; accountRef: string | null; type: string; symbol: string | null; dataSource: string | null; date: string; quantity: number; unitPrice: number; fee: number; currency: string; status: keyof typeof STATUS; reason?: string; include: boolean }[];
  warnings: string[];
}

/** Latest first for display, keeping each row's position in the plan. Rows without a readable date lead, so they are noticed. */
const newestRows = <T extends { date: string }>(rows: T[]) =>
  rows.map((r, i) => ({ r, i })).sort((a, b) => (a.r.date === b.r.date ? a.i - b.i : !a.r.date ? -1 : !b.r.date ? 1 : a.r.date < b.r.date ? 1 : -1));

export default function ImportPage() {
  const accounts = useApi<{ accounts: Account[] }>('/accounts');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [fileName, setFileName] = useState('');
  const [defaultAccount, setDefaultAccount] = useState('');
  const [exportAccount, setExportAccount] = useState('');
  const [dateOrder, setDateOrder] = useState('');
  const [content, setContent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ imported: number; createdAccounts: number; skipped: number } | null>(null);

  const preview = async (text = content, order = dateOrder, acc = defaultAccount) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const p = await api<Plan>('/import/preview', {
        body: { content: text, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, defaultAccountId: acc || undefined, dateOrder: order || undefined }
      });
      setPlan(p);
    } catch (e: any) {
      setError(e.message);
      setPlan(null);
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 20_000_000) return setError('The file is larger than 20 MB.');
    const text = await f.text();
    setFileName(f.name);
    setContent(text);
    setDefaultAccount('');
    preview(text, dateOrder, '');
  };

  const commit = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const r = await api<{ imported: number; createdAccounts: number; skipped: number }>('/import/commit', { body: plan });
      setDone(r);
      setPlan(null);
      toast(`Imported ${r.imported} activities`);
      dataChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const counts = plan ? { new: plan.rows.filter((r) => r.include).length, dup: plan.rows.filter((r) => r.status === 'duplicate').length, possible: plan.rows.filter((r) => r.status === 'possible').length, err: plan.rows.filter((r) => r.status === 'error').length } : null;
  const robinhood = plan?.format === 'robinhood-csv' ? plan.accounts[0] : null;
  const accName = (ref: string | null) => {
    const a = plan?.accounts.find((x) => x.ref === ref);
    if (!a) return '—';
    if (a.existingId) return accounts.data?.accounts.find((x) => x.id === a.existingId)?.name ?? a.name;
    return `${a.name} (new)`;
  };

  return (
    <div className="page">
      <PageHead title="Import & export" intro="Bring in your Ghostfolio history or a broker CSV. Nothing is saved until you confirm, and rows already in an account are skipped." />
      {done && (
        <Notice kind="good" action={<Link className="btn sm" href="/health">Check data health</Link>}>
          Imported {done.imported} activities{done.createdAccounts ? ` and created ${done.createdAccounts} accounts` : ''}. Prices, splits and dividends for new symbols are loading in the background.
        </Notice>
      )}
      {error && <Notice kind="error">{error}</Notice>}

      <div className="grid-2 even">
        <section className="section">
          <h2>1. Choose a file</h2>
          <ul className="muted" style={{ margin: 0, paddingLeft: '1.1rem' }}>
            <li>
              <b>Ghostfolio:</b> open your account settings, or the menu on the Activities page, and choose Export Data. The JSON brings accounts, cash balances, tags, manual assets and their values.
            </li>
            <li>
              <b>CSV:</b> any file with columns for date, type, symbol, quantity, price, fee and currency. Ghostfolio, Interactive Brokers and German, French, Spanish and Dutch headers are understood; European number and date formats are detected.
            </li>
            <li>
              <b>Robinhood:</b> Account → Menu → Reports and statements → Reports → Generate new report. Start a week or more before your last import; anything already saved is skipped. Crypto is not in this report.
            </li>
          </ul>
          <label className="btn primary" style={{ alignSelf: 'flex-start', cursor: 'pointer' }}>
            <Icon name="upload" size={16} /> Choose file
            <input type="file" accept=".json,.csv,.txt,text/csv,application/json" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          {fileName && <span className="small muted">{fileName}</span>}
          {plan && plan.format !== 'ghostfolio-json' && (
            <div className="form-grid">
              <Field label={robinhood ? 'Import into' : 'Rows without an account go to'}>
                <select
                  className="select"
                  value={defaultAccount || (robinhood?.existingId ?? '')}
                  onChange={(e) => {
                    setDefaultAccount(e.target.value);
                    preview(content, dateOrder, e.target.value);
                  }}
                >
                  {!robinhood?.existingId && <option value="">A new account called {robinhood ? 'Robinhood' : 'Imported'}</option>}
                  {accounts.data?.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
              {!robinhood && (
                <Field label="Dates are written">
                  <select
                    className="select"
                    value={dateOrder}
                    onChange={(e) => {
                      setDateOrder(e.target.value);
                      preview(content, e.target.value, defaultAccount);
                    }}
                  >
                    <option value="">Detect automatically</option>
                    <option value="MDY">Month/day/year</option>
                    <option value="DMY">Day/month/year</option>
                    <option value="YMD">Year-month-day</option>
                  </select>
                </Field>
              )}
            </div>
          )}
        </section>
        <section className="section">
          <h2>Export</h2>
          <p className="muted">Ghostfolio’s own format, so your data can go back into Ghostfolio. It also works as a backup to re-import here.</p>
          <Field label="Account to export">
            <select value={exportAccount} onChange={(e) => setExportAccount(e.target.value)}>
              <option value="">All accounts</option>
              {(accounts.data?.accounts ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          <p className="muted">
            <b>Replacing an account in Ghostfolio:</b> first use Export Data there as a backup. Then filter by the account, choose Delete Activities on the Activities page, and import this file. If you skip the delete, every trade is counted twice.
          </p>
          <div className="row">
            <a className="btn" href={exportAccount ? `/api/export?account=${encodeURIComponent(exportAccount)}` : '/api/export'}>
              <Icon name="download" size={16} /> Export for Ghostfolio
            </a>
            <a className="btn" href="/api/activities/export.csv">
              <Icon name="download" size={16} /> Activities CSV
            </a>
            <a className="btn" href="/api/portfolio/realized.csv">
              <Icon name="download" size={16} /> Realized gains CSV
            </a>
          </div>
        </section>
      </div>

      {plan && counts && (
        <section className="section">
          <div className="spread">
            <h2>2. Check and import</h2>
            <button className="btn primary" onClick={commit} disabled={busy || counts.new === 0}>
              Import {counts.new} activit{counts.new === 1 ? 'y' : 'ies'}
            </button>
          </div>
          <p className="muted">
            {counts.new} new, {counts.dup} already in their account, {counts.err} unreadable.
            {plan.accounts.filter((a) => !a.existingId && plan.rows.some((r) => r.accountRef === a.ref)).length > 0 &&
              ` New accounts: ${plan.accounts.filter((a) => !a.existingId && plan.rows.some((r) => r.accountRef === a.ref)).map((a) => a.name).join(', ')}.`}
            {plan.format === 'ghostfolio-json' && plan.baseCurrency ? ` Base currency in the file: ${plan.baseCurrency}.` : ''}
          </p>
          {counts.possible > 0 && (
            <Notice kind="warn">
              {counts.possible} {counts.possible === 1 ? 'row looks' : 'rows look'} like something you already saved, with a slightly different date, size or price. {counts.possible === 1 ? 'It is' : 'They are'} marked “Possible duplicate” and left out. Tick any that {counts.possible === 1 ? 'is' : 'are'} really separate.
            </Notice>
          )}
          {plan.warnings.map((w) => (
            <Notice key={w} kind="warn">
              {w}
            </Notice>
          ))}
          <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}>
            <table className="ledger">
              <thead>
                <tr>
                  <th style={{ width: 28 }}>
                    <span className="sr-only">Include</span>
                  </th>
                  <th>Row</th>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Symbol</th>
                  <th className="r">Quantity</th>
                  <th className="r">Price</th>
                  <th className="r">Fee</th>
                  <th>Account</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {newestRows(plan.rows).map(({ r, i }) => (
                  <tr key={r.line} style={{ opacity: r.include ? 1 : 0.6 }}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Include row ${r.line}`}
                        checked={r.include}
                        disabled={r.status === 'error'}
                        onChange={() => {
                          const rows = [...plan.rows];
                          rows[i] = { ...r, include: !r.include };
                          setPlan({ ...plan, rows });
                        }}
                      />
                    </td>
                    <td className="faint">{r.line}</td>
                    <td>{r.date ? date(r.date) : '—'}</td>
                    <td>{TYPE_LABEL[r.type] ?? r.type}</td>
                    <td>
                      <b>{r.dataSource === 'MANUAL' ? plan.manualAssets.find((m) => m.symbol === r.symbol)?.name ?? 'Manual' : r.symbol ?? 'Cash'}</b>
                    </td>
                    <td className="r">{r.quantity ? number(r.quantity, 8) : ''}</td>
                    <td className="r">
                      {number(r.unitPrice, 4)} <span className="faint">{r.currency}</span>
                    </td>
                    <td className="r">{r.fee ? number(r.fee, 2) : ''}</td>
                    <td className="small">{accName(r.accountRef)}</td>
                    <td>
                      <span className={`badge ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span>
                      {r.reason && <span className="sub">{r.reason}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small faint">Duplicates are matched only within the same account, and counted: two identical trades in the file against one already saved means one is new.</p>
        </section>
      )}
    </div>
  );
}
