import { useState } from 'react';
import { api } from '../lib/api';
import { date, money } from '../lib/format';
import { dataChanged, toast } from '../lib/store';
import type { AssetDetail } from '../lib/types';
import { Field } from './ui';

/** Lists and adds wash-sale adjustments for one holding. */
export function WashSales({ d }: { d: AssetDetail }) {
  const accounts = [...new Map(d.lots.map((l) => [l.accountId, l.accountName]))];
  const [accountId, setAccountId] = useState(accounts[0]?.[0] ?? '');
  const [on, setOn] = useState(new Date().toLocaleDateString('en-CA'));
  const [amount, setAmount] = useState('');
  const ccy = d.asset.currency;

  const send = async (path: string, options: Parameters<typeof api>[1], message: string) => {
    try {
      await api(`/wash-sales${path}`, options);
      toast(message);
      dataChanged();
      return true;
    } catch (e: any) {
      toast(e.message, 'error');
      return false;
    }
  };
  const add = async () => {
    const body = { accountId, dataSource: d.asset.dataSource, symbol: d.asset.symbol, date: on, amount: Number(amount.replace(/[$,\s]/g, '')) };
    if (await send('', { body }, 'Wash-sale adjustment added')) setAmount('');
  };

  return (
    <section className="section">
      <h2>Wash-sale adjustments</h2>
      <p className="muted">
        When you sell at a loss and buy again within 30 days, your broker adds the loss to the cost of your new shares. Enter that amount to match your broker’s average cost. Your
        trades and total return stay the same.
      </p>
      {d.washSales.length > 0 && (
        <table className="ledger">
          <tbody>
            {d.washSales.map((w) => (
              <tr key={w.id}>
                <td>{date(w.date)}</td>
                <td className="muted">{w.accountName}</td>
                <td className="r">{money(w.amount, ccy)}</td>
                <td className="r">
                  <button className="btn sm ghost" onClick={() => send(`/${w.id}`, { method: 'DELETE' }, 'Wash-sale adjustment removed')}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {accounts.length > 0 && (
        <div className="row form-row">
          {accounts.length > 1 && (
            <Field label="Account">
              <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Date">
            <input className="input" type="date" value={on} onChange={(e) => setOn(e.target.value)} />
          </Field>
          <Field label={`Amount, ${ccy}`}>
            <input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <button className="btn" onClick={add} disabled={!amount}>
            Add adjustment
          </button>
        </div>
      )}
    </section>
  );
}
