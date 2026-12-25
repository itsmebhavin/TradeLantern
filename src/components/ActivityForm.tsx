import { useEffect, useMemo, useState } from 'react';
import { api, useApi } from '../lib/api';
import { date, money, number, qty, TYPE_LABEL } from '../lib/format';
import { dataChanged, toast, useSettings } from '../lib/store';
import { CheckWithInfo, Drawer, Field, Icon, Notice } from './ui';
import { SymbolSearch } from './SymbolSearch';
import type { Account, Activity } from '../lib/types';
import type { Lot, RealizedEvent } from '../../shared/engine';
import { CURRENCIES } from '../../shared/settings';

interface Preview {
  method: string;
  heldBefore: number;
  lots: Lot[];
  realized: RealizedEvent | null;
  oversell: boolean;
  breaksLaterSells: string[];
  baseCurrency: string;
}

const TYPES = ['BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'FEE', 'DEPOSIT', 'WITHDRAWAL', 'LIABILITY'] as const;

const today = () => new Date().toISOString().slice(0, 10);

export function ActivityForm({
  initial,
  preset,
  onClose
}: {
  initial?: Activity | null;
  preset?: Partial<Activity>;
  onClose: () => void;
}) {
  const settings = useSettings();
  const accounts = useApi<{ accounts: Account[] }>('/accounts');
  const tags = useApi<{ id: string; name: string }[]>('/accounts/tags');
  const src = initial ?? preset ?? {};
  const [type, setType] = useState<string>(src.type ?? 'BUY');
  const [accountId, setAccountId] = useState(src.accountId ?? '');
  const [symbol, setSymbol] = useState<{ dataSource: string; symbol: string; name: string } | null>(
    src.symbol ? { dataSource: src.dataSource ?? 'YAHOO', symbol: src.symbol, name: src.assetName ?? src.symbol } : null
  );
  const [d, setD] = useState(src.date ?? today());
  const [time, setTime] = useState(src.time ?? '');
  const [quantity, setQuantity] = useState(src.quantity !== undefined ? String(src.quantity) : '');
  const [unitPrice, setUnitPrice] = useState(src.unitPrice !== undefined ? String(src.unitPrice) : '');
  const [amount, setAmount] = useState(src.type && ['DIVIDEND', 'INTEREST', 'DEPOSIT', 'WITHDRAWAL', 'LIABILITY'].includes(src.type) ? String(src.value ?? '') : '');
  // A dividend with shares can be entered as a total or as a price per share; the other is worked out.
  const [perShare, setPerShare] = useState(src.type === 'DIVIDEND' && src.quantity && src.quantity !== 1 ? String(src.unitPrice) : '');
  const [typedPerShare, setTypedPerShare] = useState(false);
  const [reinvestChecked, setReinvestChecked] = useState(false);
  const [fee, setFee] = useState(src.fee ? String(src.fee) : '');
  const [currency, setCurrency] = useState(src.currency ?? '');
  const [fxRate, setFxRate] = useState(src.fxRate ? String(src.fxRate) : '');
  const [comment, setComment] = useState(src.comment ?? '');
  const [tagIds, setTagIds] = useState<string[]>(src.tags ?? []);
  const [lotPicks, setLotPicks] = useState<Record<string, string>>(
    Object.fromEntries((src.lotSelection ?? []).map((l) => [l.lotId, String(l.quantity)]))
  );
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quoteHint, setQuoteHint] = useState<string | null>(null);

  const account = accounts.data?.accounts.find((a) => a.id === accountId);
  useEffect(() => {
    if (!accountId && accounts.data?.accounts.length) setAccountId(accounts.data.accounts[0].id);
  }, [accounts.data, accountId]);
  useEffect(() => {
    if (!currency && account && !symbol) setCurrency(account.currency);
  }, [account, currency, symbol]);

  const isTrade = type === 'BUY' || type === 'SELL';
  const reinvested = !initial && type === 'DIVIDEND' && reinvestChecked;
  // Opened from a holding's page: look up today's price once.
  useEffect(() => {
    if (!initial && preset?.symbol && symbol) pickSymbol({ ...symbol, currency: preset.currency ?? null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const needsSymbol = isTrade || reinvested || type === 'LIABILITY';
  const allowsSymbol = needsSymbol || type === 'DIVIDEND' || type === 'INTEREST' || type === 'FEE';
  const amountType = ['DIVIDEND', 'INTEREST', 'DEPOSIT', 'WITHDRAWAL', 'LIABILITY'].includes(type);

  const pickSymbol = async (r: { dataSource: string; symbol: string; name: string; currency?: string | null }) => {
    setSymbol(r);
    if (r.currency) setCurrency(r.currency);
    try {
      const qs = await api<Record<string, { price: number; currency: string }>>(`/market/quotes?symbols=${encodeURIComponent(`${r.dataSource}:${r.symbol}`)}`);
      const q = qs[`${r.dataSource}:${r.symbol}`];
      if (q) {
        setCurrency(q.currency);
        setQuoteHint(`Last price ${number(q.price, 4)} ${q.currency}`);
        if (!unitPrice && isTrade && d === today()) setUnitPrice(String(+q.price.toFixed(4)));
      }
    } catch {
      /* the price can be typed */
    }
  };

  const linked = (shares: string, price: string) => (Number(shares) > 0 && Number(price) > 0 ? String(+(Number(shares) * Number(price)).toFixed(2)) : '');
  const changeShares = (v: string) => {
    setQuantity(v);
    if (type !== 'DIVIDEND') return;
    if (typedPerShare) setAmount(linked(v, perShare));
    else setPerShare(Number(v) > 0 && Number(amount) > 0 ? String(+(Number(amount) / Number(v)).toFixed(4)) : '');
  };
  const changePerShare = (v: string) => {
    setPerShare(v);
    setTypedPerShare(true);
    setAmount(linked(quantity, v));
  };
  const changeAmount = (v: string) => {
    setAmount(v);
    setTypedPerShare(false);
    if (type === 'DIVIDEND') setPerShare(Number(quantity) > 0 && Number(v) > 0 ? String(+(Number(v) / Number(quantity)).toFixed(4)) : '');
  };

  const body = useMemo(() => {
    const q = Number(quantity) || 0;
    const p = Number(unitPrice) || 0;
    const a = Number(amount) || 0;
    const lotSelection = Object.entries(lotPicks)
      .map(([lotId, v]) => ({ lotId, quantity: Number(v) }))
      .filter((l) => l.quantity > 0);
    return {
      id: initial?.id,
      accountId,
      type,
      dataSource: allowsSymbol && symbol ? symbol.dataSource : null,
      symbol: allowsSymbol && symbol ? symbol.symbol : null,
      date: d,
      time: time || null,
      quantity: amountType ? (type === 'DIVIDEND' && (q > 0 || reinvested) ? q : 1) : type === 'FEE' ? 0 : q,
      unitPrice: amountType ? (type === 'DIVIDEND' && q > 0 ? (typedPerShare ? Number(perShare) || 0 : a / q) : a) : type === 'FEE' ? 0 : p,
      fee: Number(fee) || 0,
      currency: currency || account?.currency || settings.baseCurrency,
      fxRate: fxRate ? Number(fxRate) : null,
      comment: comment || null,
      lotSelection: type === 'SELL' && lotSelection.length ? lotSelection : null,
      tags: tagIds,
      reinvested
    };
  }, [quantity, unitPrice, amount, perShare, typedPerShare, fee, currency, fxRate, comment, lotPicks, accountId, type, symbol, d, time, tagIds, account, settings.baseCurrency, initial, allowsSymbol, amountType, reinvested]);

  // Live preview of what a sell realizes.
  useEffect(() => {
    if (type !== 'SELL' || !symbol || !accountId || !(body.quantity > 0) || !(body.unitPrice >= 0)) {
      setPreview(null);
      return;
    }
    const t = setTimeout(() => {
      api<Preview>('/activities/preview', { body })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 300);
    return () => clearTimeout(t);
  }, [body, type, symbol, accountId]);

  const addLabel = reinvested ? 'Dividend and buy' : TYPE_LABEL[type];

  const save = async (force = false) => {
    setBusy(true);
    setError(null);
    try {
      if (initial) await api(`/activities/${initial.id}`, { method: 'PUT', body: { ...body, force } });
      else await api('/activities', { body: { ...body, force } });
      toast(initial ? 'Activity saved' : `${addLabel} added`);
      dataChanged();
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const total = isTrade ? (Number(quantity) || 0) * (Number(unitPrice) || 0) + (type === 'BUY' ? 1 : -1) * (Number(fee) || 0) : null;
  const reinvestPrice = reinvested ? (body.unitPrice * body.quantity - body.fee) / body.quantity : 0;
  const r = preview?.realized;
  const base = preview?.baseCurrency ?? settings.baseCurrency;

  return (
    <Drawer
      title={initial ? `Edit ${TYPE_LABEL[initial.type].toLowerCase()}` : 'Add activity'}
      onClose={onClose}
      footer={
        <>
          <span className="small muted">
            {total !== null && total > 0 && (
              <>
                {type === 'BUY' ? 'Total cost' : 'Proceeds'} <b className="num">{number(total, 2, 2)} {currency}</b>
              </>
            )}
            {reinvestPrice > 0 && Number.isFinite(reinvestPrice) && (
              <>
                Buys <b className="num">{qty(Number(quantity))}</b> at <b className="num">{number(reinvestPrice, 4)} {currency}</b>
              </>
            )}
          </span>
          <div className="row">
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" disabled={busy} onClick={() => save(false)}>
              {initial ? 'Save changes' : `Add ${addLabel.toLowerCase()}`}
            </button>
          </div>
        </>
      }
    >
      {error && (
        <Notice
          kind="error"
          action={
            error.includes('less than you are selling') ? (
              <button className="btn sm" onClick={() => save(true)}>
                Save anyway
              </button>
            ) : undefined
          }
        >
          {error}
        </Notice>
      )}
      <div className="seg" role="group" aria-label="Type">
        {TYPES.map((t) => (
          <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)}>
            {TYPE_LABEL[t]}
          </button>
        ))}
      </div>
      <div className="form-grid">
        <Field label="Account" className="span-2" hint={account ? `Sells use ${account.costBasisMethod === 'AVERAGE' ? 'average cost' : account.costBasisMethod} in this account.` : undefined}>
          <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.data?.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        {allowsSymbol && (
          <Field label={type === 'LIABILITY' ? 'Liability' : needsSymbol ? 'Symbol' : 'Symbol (optional)'} className="span-2" hint={quoteHint ?? (type === 'LIABILITY' ? 'Create one under Accounts → Manual assets first.' : undefined)}>
            <SymbolSearch value={symbol ? (symbol.dataSource === 'MANUAL' ? symbol.name : symbol.symbol) : ''} onPick={pickSymbol} />
          </Field>
        )}
        <Field label="Date">
          <input className="input" type="date" value={d} max={today()} onChange={(e) => setD(e.target.value)} required />
        </Field>
        <Field label="Time (optional)" hint="Orders trades made on the same day.">
          <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
        {isTrade && (
          <>
            <Field label="Quantity">
              <input className="input num" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0" />
            </Field>
            <Field label={`Price per share${currency ? ` (${currency})` : ''}`}>
              <input className="input num" inputMode="decimal" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder="0.00" />
            </Field>
          </>
        )}
        {type === 'DIVIDEND' && (
          <>
            {!initial && (
              <CheckWithInfo
                className="span-2"
                label="Reinvested"
                checked={reinvestChecked}
                onChange={setReinvestChecked}
                info="Tick this if the dividend bought more shares instead of being paid in cash. Two entries are saved: the dividend, which counts as income, and a buy that adds the new shares and their cost. The price is worked out from the amount and shares. If you change or delete one entry later, do the same to the other."
              />
            )}
            <Field label={reinvested ? 'Shares received' : 'Shares (optional)'} hint={reinvested ? 'Use every decimal your broker shows.' : 'Lets income show per share.'}>
              <input className="input num" inputMode="decimal" value={quantity} onChange={(e) => changeShares(e.target.value)} />
            </Field>
            <Field
              label={`${reinvested ? 'Price per share' : 'Dividend per share'}${currency ? ` (${currency})` : ''}`}
              hint={reinvested ? 'The price the shares were bought at, as your broker shows it.' : 'Fills in the total from the shares.'}
            >
              <input className="input num" inputMode="decimal" value={perShare} disabled={!(Number(quantity) > 0)} onChange={(e) => changePerShare(e.target.value)} placeholder="0.00" />
            </Field>
          </>
        )}
        {amountType && (
          <Field label={type === 'DIVIDEND' ? 'Gross amount (total)' : type === 'LIABILITY' ? 'Amount owed' : 'Amount'} hint={type === 'DIVIDEND' ? 'The whole dividend before tax: shares × price per share.' : undefined}>
            <input className="input num" inputMode="decimal" value={amount} onChange={(e) => changeAmount(e.target.value)} placeholder="0.00" />
          </Field>
        )}
        <Field label={type === 'DIVIDEND' ? 'Tax withheld' : type === 'FEE' ? 'Fee amount' : 'Fee'}>
          <input className="input num" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0.00" />
        </Field>
        <Field label="Currency">
          <select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {[...new Set([currency, ...CURRENCIES].filter(Boolean))].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        {currency && currency !== settings.baseCurrency && (
          <Field label={`Exchange rate to ${settings.baseCurrency} (optional)`} hint={`Your broker's rate: 1 ${currency} = ? ${settings.baseCurrency}. Leave empty to use the day's market rate.`} className="span-2">
            <input className="input num" inputMode="decimal" value={fxRate} onChange={(e) => setFxRate(e.target.value)} />
          </Field>
        )}
        <Field label="Note" className="span-2">
          <textarea className="input" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        {tags.data && tags.data.length > 0 && (
          <div className="span-2 field">
            <span>Tags</span>
            <div className="seg">
              {tags.data.map((t) => (
                <button key={t.id} type="button" aria-pressed={tagIds.includes(t.id)} onClick={() => setTagIds(tagIds.includes(t.id) ? tagIds.filter((x) => x !== t.id) : [...tagIds, t.id])}>
                  {t.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {type === 'SELL' && preview && (
        <section className="section" aria-live="polite">
          <h3>What this sell does</h3>
          {preview.oversell && (
            <Notice kind="warn">
              You hold {qty(preview.heldBefore)} in this account on {date(d)}. Only those shares would count.
            </Notice>
          )}
          {preview.breaksLaterSells.map((m) => (
            <Notice kind="warn" key={m}>
              A later sell would then be larger than the position: {m}
            </Notice>
          ))}
          {r && (
            <dl className="kv">
              <dt>Proceeds after fee</dt>
              <dd>{money(r.proceedsBase, base, { force: true })}</dd>
              <dt>Cost of shares sold ({preview.method === 'AVERAGE' ? 'average cost' : preview.method})</dt>
              <dd>{money(r.costBase, base, { force: true })}</dd>
              <dt>Realized gain</dt>
              <dd className={r.gainBase >= 0 ? 'up' : 'down'}>
                <b>{money(r.gainBase, base, { sign: true, force: true })}</b>
              </dd>
              <dt>Short term (held 1 year or less)</dt>
              <dd>{money(r.shortTermGainBase, base, { sign: true, force: true })}</dd>
              <dt>Long term</dt>
              <dd>{money(r.longTermGainBase, base, { sign: true, force: true })}</dd>
            </dl>
          )}
          {preview.lots.length > 0 && (
            <div className="table-wrap">
              <table className="ledger small">
                <thead>
                  <tr>
                    <th>Lot bought</th>
                    <th className="r">Open shares</th>
                    <th className="r">Cost/share</th>
                    <th className="r">{account?.costBasisMethod === 'SPECIFIC' ? 'Sell from lot' : 'Sold'}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.lots.map((l) => {
                    const used = r?.lots.find((x) => x.lotId === l.id)?.quantity ?? 0;
                    return (
                      <tr key={l.id}>
                        <td>{date(l.date)}</td>
                        <td className="r">{qty(l.quantity)}</td>
                        <td className="r">{number(l.costAsset / l.quantity, 4)}</td>
                        <td className="r">
                          {account?.costBasisMethod === 'SPECIFIC' ? (
                            <input
                              className="input num"
                              style={{ width: '6.5rem', minHeight: 0, padding: '0.2rem 0.4rem' }}
                              inputMode="decimal"
                              aria-label={`Shares to sell from the ${date(l.date)} lot`}
                              value={lotPicks[l.id] ?? ''}
                              onChange={(e) => setLotPicks({ ...lotPicks, [l.id]: e.target.value })}
                            />
                          ) : used > 0 ? (
                            qty(used)
                          ) : (
                            ''
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {account?.costBasisMethod !== 'SPECIFIC' && (
            <p className="small faint">
              <Icon name="info" size={13} /> To choose lots yourself, set this account’s cost basis to Specific lots under Accounts.
            </p>
          )}
        </section>
      )}
    </Drawer>
  );
}
