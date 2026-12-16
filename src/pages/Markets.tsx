import { useState } from 'react';
import { Link } from 'wouter';
import { api, useApi } from '../lib/api';
import { ago, number, price } from '../lib/format';
import { dataChanged, toast, useStore } from '../lib/store';
import { PageHead } from '../components/Layout';
import { Empty, ErrorNote, Icon, Loading, Pct } from '../components/ui';
import { Spark } from '../charts/Bars';
import { SymbolSearch } from '../components/SymbolSearch';
import type { Quote } from '../lib/types';

interface WatchRow {
  dataSource: string;
  symbol: string;
  name: string;
  currency: string | null;
  quote: Quote | null;
  spark: number[];
}

export default function Markets() {
  const { data, error, loading, reload } = useApi<WatchRow[]>('/market/watchlist', 60_000);
  const quotes = useStore((s) => s.quotes);
  const flashes = useStore((s) => s.flashes);
  const [bulk, setBulk] = useState('');

  const add = async (symbols: string[], dataSource = 'YAHOO') => {
    try {
      await api('/market/watchlist', { body: { symbols, dataSource } });
      toast(`Watching ${symbols.join(', ')}`);
      setBulk('');
      reload();
      dataChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const remove = async (r: WatchRow) => {
    await api(`/market/watchlist/${r.dataSource}/${encodeURIComponent(r.symbol)}`, { method: 'DELETE' });
    reload();
  };
  const move = async (i: number, dir: -1 | 1) => {
    if (!data) return;
    const list = [...data];
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    await api('/market/watchlist/order', { method: 'PUT', body: { keys: list.map((r) => `${r.dataSource}:${r.symbol}`) } });
    reload();
  };

  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <div className="page">
      <PageHead title="Watchlist" intro="Stocks, funds, crypto and indices you want to follow. Prices update live while this page is open." />
      <div className="row form-row">
        <div style={{ width: 320 }}>
          <SymbolSearch placeholder="Add a symbol, e.g. NVDA or bitcoin" onPick={(r) => add([r.symbol], r.dataSource)} />
        </div>
        <span className="muted small">or several at once:</span>
        <input className="input" style={{ width: 200 }} value={bulk} placeholder="TSLA, AMD, VOO" onChange={(e) => setBulk(e.target.value)} aria-label="Several symbols" />
        <button className="btn" disabled={!bulk.trim()} onClick={() => add(bulk.split(/[\s,]+/).filter(Boolean))}>
          Add all
        </button>
      </div>
      {loading || !data ? (
        <Loading rows={6} />
      ) : !data.length ? (
        <Empty title="Nothing on your watchlist">Search above to add a ticker. Your holdings already stream live on the ticker tape.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Symbol</th>
                <th className="r">Price</th>
                <th className="r">Today</th>
                <th>30 days</th>
                <th className="r">Day range</th>
                <th className="r">52-week range</th>
                <th className="r">Updated</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((r, i) => {
                const k = `${r.dataSource}:${r.symbol}`;
                const q = quotes[k] ?? r.quote;
                const flash = Date.now() - (flashes[k] ?? 0) < 1000;
                return (
                  <tr key={k}>
                    <td>
                      <Link className="sym" href={`/asset/${r.dataSource}/${encodeURIComponent(r.symbol)}`}>
                        {r.symbol}
                      </Link>
                      <span className="sub">{r.name}</span>
                    </td>
                    <td className="r" style={{ background: flash ? 'var(--accent-soft)' : undefined, transition: 'background 600ms' }}>
                      <b>{q ? price(q.price) : '—'}</b>
                      <span className="sub">{q?.currency ?? r.currency}</span>
                    </td>
                    <td className="r">
                      <Pct v={q?.changePct} />
                      <span className="sub">{q?.change !== null && q?.change !== undefined ? number(q.change, 2, 2) : ''}</span>
                    </td>
                    <td>
                      <Spark values={q ? [...r.spark, q.price] : r.spark} />
                    </td>
                    <td className="r small">{q?.dayLow && q?.dayHigh ? `${price(q.dayLow)} – ${price(q.dayHigh)}` : '—'}</td>
                    <td className="r small">{q?.low52 && q?.high52 ? `${price(q.low52)} – ${price(q.high52)}` : '—'}</td>
                    <td className="r small faint">{q ? ago(q.time) : ''}</td>
                    <td className="r">
                      <div className="row" style={{ gap: 0, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        <button className="btn ghost sm" aria-label="Move up" onClick={() => move(i, -1)} disabled={i === 0}>
                          <Icon name="up" size={14} />
                        </button>
                        <button className="btn ghost sm" aria-label="Move down" onClick={() => move(i, 1)} disabled={i === data.length - 1}>
                          <Icon name="down" size={14} />
                        </button>
                        <button className="btn ghost sm" aria-label={`Remove ${r.symbol}`} onClick={() => remove(r)}>
                          <Icon name="close" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
