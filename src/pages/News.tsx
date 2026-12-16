import { useState } from 'react';
import { Link } from 'wouter';
import { useApi } from '../lib/api';
import { ago, date, money, number } from '../lib/format';
import { PageHead } from '../components/Layout';
import { ErrorNote, Loading, Notice, Tabs } from '../components/ui';
import { BarList } from '../charts/Bars';
import type { InsiderTransaction, NewsItem } from '../lib/types';

export default function News() {
  const [tab, setTab] = useState<'portfolio' | 'market' | 'insiders'>('portfolio');
  return (
    <div className="page">
      <PageHead title="News & insiders" intro="Headlines about what you hold and watch, the wider market, and what company insiders have been buying and selling." />
      <Tabs
        label="Feed"
        value={tab}
        onChange={setTab}
        options={[
          { id: 'portfolio', label: 'Your holdings' },
          { id: 'market', label: 'Markets' },
          { id: 'insiders', label: 'Insider trades' }
        ]}
      />
      {tab === 'portfolio' && <Feed path="/market/news" />}
      {tab === 'market' && <Feed path="/market/news?scope=market" />}
      {tab === 'insiders' && <Insiders />}
    </div>
  );
}

function Feed({ path }: { path: string }) {
  const { data, error, loading, reload } = useApi<NewsItem[]>(path, 300_000);
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (loading) return <Loading rows={8} />;
  return <NewsList items={data ?? []} />;
}

export function NewsList({ items }: { items: NewsItem[] }) {
  const [sym, setSym] = useState('');
  if (!items.length) return <p className="muted">No headlines right now.</p>;
  const symbols = [...new Set(items.flatMap((i) => i.symbols))].sort();
  const shown = sym ? items.filter((i) => i.symbols.includes(sym)) : items;
  return (
    <div className="stack">
      {symbols.length > 1 && (
        <div className="seg" role="group" aria-label="Filter by symbol">
          <button aria-pressed={!sym} onClick={() => setSym('')}>
            All
          </button>
          {symbols.slice(0, 20).map((s) => (
            <button key={s} aria-pressed={sym === s} onClick={() => setSym(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <div className="newslist">
        {shown.map((n) => (
          <a key={n.id} className="news-item" href={n.url} target="_blank" rel="noreferrer noopener">
            <span className="news-title">{n.title}</span>
            {n.image ? <img className="news-thumb" src={n.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span />}
            <span className="news-meta">
              <span>{n.publisher}</span>
              <span>{ago(n.time)}</span>
              {n.symbols.slice(0, 4).map((s) => (
                <span key={s} className="badge">
                  {s}
                </span>
              ))}
            </span>
            {n.summary && <span className="small muted" style={{ gridColumn: 1 }}>{n.summary.length > 220 ? n.summary.slice(0, 220) + '…' : n.summary}</span>}
          </a>
        ))}
      </div>
    </div>
  );
}

function Insiders() {
  const { data, error, loading, reload } = useApi<{
    items: InsiderTransaction[];
    summary: { symbol: string; buys: number; sells: number; bought: number; sold: number; net: number }[];
    errors: { symbol: string; error: string }[];
  }>('/market/insiders');
  const [kind, setKind] = useState<'all' | 'market'>('market');
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={8} />;
  const active = data.summary.filter((s) => s.buys || s.sells);
  const items = kind === 'market' ? data.items.filter((i) => i.kind !== 'OTHER') : data.items;
  return (
    <div className="stack" style={{ gap: '2rem' }}>
      {data.errors.length > 0 && <Notice kind="warn">Could not load insider trades for {data.errors.map((e) => e.symbol).join(', ')}.</Notice>}
      <section className="section">
        <h2>Net insider buying, last 90 days</h2>
        <p className="small muted">Open-market purchases minus sales by officers, directors and large holders, in USD. Grants and option exercises are left out.</p>
        {active.length ? (
          <BarList rows={active.map((s) => ({ key: s.symbol, label: s.symbol, value: s.net, href: `/asset/YAHOO/${encodeURIComponent(s.symbol)}`, note: `${s.buys} buys, ${s.sells} sells` }))} format={(v) => money(v, 'USD', { compact: true, sign: true, force: true })} />
        ) : (
          <p className="muted">No open-market insider trades in your stocks in the last 90 days.</p>
        )}
      </section>
      <section className="section">
        <div className="spread">
          <h2>Filings</h2>
          <div className="seg">
            <button aria-pressed={kind === 'market'} onClick={() => setKind('market')}>
              Buys and sells
            </button>
            <button aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
              Everything
            </button>
          </div>
        </div>
        <InsiderTable items={items} />
      </section>
    </div>
  );
}

export function InsiderTable({ items, showSymbol = true }: { items: InsiderTransaction[]; showSymbol?: boolean }) {
  if (!items.length) return <p className="muted">No insider transactions found.</p>;
  return (
    <div className="table-wrap">
      <table className="ledger">
        <thead>
          <tr>
            <th>Date</th>
            {showSymbol && <th>Symbol</th>}
            <th>Insider</th>
            <th>Transaction</th>
            <th className="r">Shares</th>
            <th className="r">Price</th>
            <th className="r">Value</th>
          </tr>
        </thead>
        <tbody>
          {items.slice(0, 150).map((t, i) => (
            <tr key={i}>
              <td>{date(t.date)}</td>
              {showSymbol && (
                <td>
                  <Link className="sym" href={`/asset/YAHOO/${encodeURIComponent(t.symbol)}`}>
                    {t.symbol}
                  </Link>
                </td>
              )}
              <td>
                {t.name}
                {t.relation && <span className="sub">{t.relation}</span>}
              </td>
              <td>
                <span className={`badge ${t.kind === 'BUY' ? 'up' : t.kind === 'SELL' ? 'down' : ''}`}>{t.kind === 'BUY' ? 'Buy' : t.kind === 'SELL' ? 'Sell' : 'Other'}</span>
                {t.description && <span className="sub">{t.description}</span>}
              </td>
              <td className="r">{number(t.shares, 0)}</td>
              <td className="r">{t.price ? number(t.price, 2, 2) : '—'}</td>
              <td className="r">{t.value ? money(t.value, 'USD', { compact: true, force: true }) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
