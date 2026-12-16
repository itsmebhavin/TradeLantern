import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'wouter';
import { api, useApi } from '../lib/api';
import { ago, date, money, number, pct, price, qty, signClass } from '../lib/format';
import { dataChanged, startStream, toast, useStore } from '../lib/store';
import { PageHead } from '../components/Layout';
import { Change, Chips, Drawer, ErrorNote, Field, Icon, Loading, Notice, Stat, Tabs } from '../components/ui';
import { LineChart, Legend, type ChartMarker, type LineSeries } from '../charts/LineChart';
import { BarList } from '../charts/Bars';
import { ActivityForm } from '../components/ActivityForm';
import { WashSales } from '../components/WashSales';
import { NewsList, InsiderTable } from './News';
import type { Activity, AssetDetail, InsiderTransaction, NewsItem } from '../lib/types';
import { ASSET_CLASS_LABELS, ASSET_SUB_CLASS_LABELS } from '../../shared/geo';
import { diffDays } from '../../shared/engine/dates';

const RANGES = [
  { id: '1D', label: '1D' },
  { id: '5D', label: '5D' },
  { id: '1M', label: '1M' },
  { id: '6M', label: '6M' },
  { id: 'YTD', label: 'YTD' },
  { id: '1Y', label: '1Y' },
  { id: '5Y', label: '5Y' },
  { id: 'MAX', label: 'Max' }
];

export default function Asset() {
  const { ds, symbol: rawSymbol } = useParams<{ ds: string; symbol: string }>();
  const symbol = decodeURIComponent(rawSymbol);
  const key = `${ds}:${symbol}`;
  const [range, setRange] = useState('1Y');
  const [tab, setTab] = useState<'position' | 'profile' | 'news' | 'insiders' | 'splits' | 'price'>('position');
  const [trade, setTrade] = useState<null | 'BUY' | 'SELL' | 'DIVIDEND'>(null);
  const [classify, setClassify] = useState(false);
  const detail = useApi<AssetDetail>(`/market/asset/${ds}/${encodeURIComponent(symbol)}`);
  const hist = useApi<{ intraday: boolean; points: { date: string; close: number }[] }>(`/market/history/${ds}/${encodeURIComponent(symbol)}?range=${range}`);
  const acts = useApi<{ items: Activity[] }>(`/activities?symbol=${encodeURIComponent(key)}&limit=500`);
  const liveQuote = useStore((s) => s.quotes[key]);

  useEffect(() => {
    if (ds !== 'MANUAL') startStream([key]);
  }, [key, ds]);

  if (detail.error) return <ErrorNote error={detail.error} retry={detail.reload} />;
  if (detail.loading || !detail.data) return <Loading rows={8} />;
  const d = detail.data;
  const q = liveQuote ?? d.quote;
  const h = d.holding && !d.holding.isClosed ? d.holding : null;
  const isManual = ds === 'MANUAL';
  const isLiability = isManual && d.asset.assetSubClass === 'LOAN';
  // No provider has a live price (mutual funds on Finnhub's free plan, say): let it be entered by hand.
  const canSetPrice = !isManual && !!h && !q;
  const ccy = d.asset.currency;

  const toggleWatch = async () => {
    try {
      if (d.inWatchlist) await api(`/market/watchlist/${ds}/${encodeURIComponent(symbol)}`, { method: 'DELETE' });
      else await api('/market/watchlist', { body: { dataSource: ds, symbol } });
      detail.reload();
      toast(d.inWatchlist ? 'Removed from watchlist' : 'Added to watchlist');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  return (
    <div className="page">
      <PageHead
        title={isManual ? d.asset.name : d.asset.symbol}
        intro={
          <>
            {isManual ? 'Manual asset' : d.asset.name}
            {d.asset.exchange ? `, ${d.asset.exchange}` : ''}
            {d.asset.assetClass ? `. ${ASSET_CLASS_LABELS[d.asset.assetClass]}` : ''}
            {d.asset.assetSubClass ? `, ${ASSET_SUB_CLASS_LABELS[d.asset.assetSubClass] ?? ''}` : ''}
          </>
        }
        tools={
          <>
            {!isManual && (
              <button className="btn" onClick={toggleWatch} aria-pressed={d.inWatchlist}>
                <Icon name="star" size={16} /> {d.inWatchlist ? 'Watching' : 'Watch'}
              </button>
            )}
            <button className="btn" onClick={() => setClassify(true)}>
              Edit classification
            </button>
            {h && (
              <button className="btn" onClick={() => setTrade('SELL')}>
                Sell
              </button>
            )}
            {!isLiability && (
              <button className="btn primary" onClick={() => setTrade('BUY')}>
                <Icon name="plus" size={16} /> Buy
              </button>
            )}
          </>
        }
      />

      {q && (
        <section className="hero" aria-label="Price">
          <div className="row" style={{ alignItems: 'baseline', gap: '1rem' }}>
            <span className="hero-figure" style={{ fontSize: 'var(--step-3)', fontWeight: 600 }}>
              {price(q.price, ccy)}
            </span>
            {q.change !== null && (
              <span className={`num ${signClass(q.change)}`}>
                {q.change >= 0 ? '▲' : '▼'} {number(Math.abs(q.change), 2, 2)} ({pct(q.changePct, 2, true)}) today
              </span>
            )}
          </div>
          <span className="small faint">
            {q.source === 'STREAM' ? 'Live trade price' : q.source === 'MANUAL' ? 'Your valuation' : `Quote from ${{ FINNHUB: 'Finnhub', CNBC: 'CNBC', YAHOO: 'Yahoo Finance' }[q.source]}`}, {ago(q.time)}
            {q.low52 && q.high52 ? `. 52-week range ${price(q.low52)} to ${price(q.high52)}` : ''}
          </span>
        </section>
      )}
      {d.warnings.map((w) => (
        <Notice key={w.message} kind="warn">
          {w.message}
        </Notice>
      ))}

      <section className="section">
        <div className="spread">
          <h2>Price</h2>
          <Chips label="Range" value={range} onChange={setRange} options={isManual ? RANGES.filter((r) => !['1D', '5D'].includes(r.id)) : RANGES} />
        </div>
        <PriceChart hist={hist.data} detail={d} activities={acts.data?.items ?? []} currency={ccy} />
      </section>

      <Tabs
        label="Sections"
        value={tab}
        onChange={setTab}
        options={[
          { id: 'position', label: 'Your position' },
          { id: 'profile', label: 'Profile' },
          ...(isManual ? [] : [{ id: 'news' as const, label: 'News' }, { id: 'insiders' as const, label: 'Insider trades' }]),
          { id: 'splits', label: isManual ? 'Valuations' : 'Splits & dividends' },
          ...(canSetPrice ? [{ id: 'price' as const, label: 'Set price' }] : [])
        ]}
      />
      {tab === 'position' &&
        (isLiability ? (
          <p className="muted">
            This is a liability: its value is what you still owe, and it is taken off your net worth. Record the new balance under{' '}
            <button className="btn sm" onClick={() => setTab('splits')}>
              Valuations
            </button>{' '}
            whenever it changes.
          </p>
        ) : (
          <Position d={d} activities={acts.data?.items ?? []} onDividend={() => setTrade('DIVIDEND')} />
        ))}
      {tab === 'profile' && <Profile d={d} />}
      {tab === 'news' && <SymbolNews symbol={symbol} />}
      {tab === 'insiders' && <SymbolInsiders symbol={symbol} />}
      {tab === 'splits' && (isManual ? <Valuations ds={ds} symbol={symbol} currency={ccy} /> : <Splits d={d} ds={ds} symbol={symbol} />)}

      {tab === 'price' && canSetPrice && <Valuations ds={ds} symbol={symbol} currency={ccy} />}

      {trade && (
        <ActivityForm
          preset={{ type: trade, dataSource: ds, symbol, assetName: d.asset.name, currency: ccy, accountId: h?.accounts[0]?.accountId }}
          onClose={() => setTrade(null)}
        />
      )}
      {classify && <ClassifyForm d={d} ds={ds} symbol={symbol} onClose={() => { setClassify(false); detail.reload(); }} />}
    </div>
  );
}

function PriceChart({ hist, detail, activities, currency }: { hist: { intraday: boolean; points: { date: string; close: number }[] } | null; detail: AssetDetail; activities: Activity[]; currency: string }) {
  const { series, markers, dates } = useMemo(() => {
    if (!hist) return { series: [] as LineSeries[], markers: [] as ChartMarker[], dates: [] as string[] };
    // Stored prices are as traded. The chart shows them in today's share units so a split is not
    // drawn as a crash; trades are labelled with the price actually paid.
    const splits = detail.splits;
    const toToday = (dd: string) => splits.reduce((f, s) => (s.date > dd.slice(0, 10) ? f * s.ratio : f), 1);
    const dates = hist.points.map((p) => p.date);
    const s: LineSeries[] = [
      { id: 'price', label: 'Price', values: hist.points.map((p) => (hist.intraday ? p.close : p.close / toToday(p.date))), color: 'var(--series-1)', area: true }
    ];
    const markers: ChartMarker[] = [];
    if (!hist.intraday && detail.days.length) {
      // Average cost per share, as it stood each day, in today's units (Ghostfolio #7900).
      const avg = new Map(detail.days.map((x) => [x.date, x.avgCostAsset === null ? null : x.avgCostAsset / toToday(x.date)]));
      const values = dates.map((dd) => avg.get(dd) ?? null);
      if (values.some((v) => v !== null)) s.push({ id: 'avg', label: 'Your average cost', values, color: 'var(--series-2)', dashed: true, step: true });
      const idx = new Map(dates.map((dd, i) => [dd, i]));
      for (const a of activities) {
        if (a.type !== 'BUY' && a.type !== 'SELL' && a.type !== 'DIVIDEND') continue;
        // Snap to the nearest trading day shown.
        let i = idx.get(a.date);
        if (i === undefined) {
          const j = dates.findIndex((dd) => dd >= a.date);
          if (j < 0 || diffDays(a.date, dates[j]) > 5) continue;
          i = j;
        }
        markers.push({
          index: i,
          kind: a.type === 'BUY' ? 'buy' : a.type === 'SELL' ? 'sell' : 'dividend',
          label: `${a.type === 'BUY' ? 'Bought' : a.type === 'SELL' ? 'Sold' : 'Dividend'} ${a.type === 'DIVIDEND' ? money(a.value, a.currency) : `${qty(a.quantity)} at ${number(a.unitPrice, 4)}`} (${a.accountName})`
        });
      }
    }
    return { series: s, markers, dates };
  }, [hist, detail, activities]);
  if (!hist) return <div className="skeleton" style={{ height: 280 }} />;
  if (dates.length < 2) return <p className="muted">{detail.asset.dataSource === 'MANUAL' ? 'No valuations recorded in this range. Try a longer one.' : 'No price history for this range.'}</p>;
  return (
    <div className="stack" style={{ gap: '0.5rem' }}>
      <LineChart
        dates={dates}
        series={series}
        markers={markers}
        height={280}
        intraday={hist.intraday}
        yFormat={(v) => number(v, v < 10 ? 2 : 0)}
        tipFormat={(v) => price(v, currency)}
        ariaLabel="Price history with your trades"
      />
      <Legend items={[...series.map((s) => ({ label: s.label, color: s.color, dashed: s.dashed })), ...(markers.length ? [{ label: 'Buys ▲ and sells ▼', color: 'var(--ink-3)' }] : [])]} />
      {detail.splits.length > 0 && <p className="small faint">Earlier prices are shown in today’s share units, after splits. Trade labels show the price you actually paid.</p>}
    </div>
  );
}

function Position({ d, activities, onDividend }: { d: AssetDetail; activities: Activity[]; onDividend: () => void }) {
  const h = d.holding;
  if (!h) {
    return (
      <p className="muted">
        You don’t hold this. Add a buy to start tracking it{d.inWatchlist ? '' : ', or watch it from the button above'}.
      </p>
    );
  }
  const ccy = d.asset.currency;
  return (
    <div className="stack" style={{ gap: '2rem' }}>
      <div className="stats">
        <Stat label="Shares" value={qty(h.quantity)} note={h.isClosed ? 'Position closed' : `since ${date(h.firstBuyDate)}`} />
        <Stat label="Market value" value={money(h.valueBase)} note={h.priceSource === 'TRADE' ? 'at your last trade price' : undefined} />
        <Stat label="Average cost" value={price(h.avgCostAsset, ccy)} note={`${money(h.costBase)} in total${d.washSales.length ? ', wash sales included' : ''}`} />
        <Stat label="Unrealized" value={<Change v={h.unrealizedBase} />} note={h.costBase ? pct(h.unrealizedBase / h.costBase, 2, true) : undefined} />
        <Stat label="Realized" value={<Change v={h.realizedBase} />} />
        <Stat label="Dividends" value={money(h.incomeBase)} />
        <Stat
          label="Total return"
          value={<Change v={h.totalReturnBase} />}
          note={`${pct(h.totalReturnPct, 2, true)} on ${money(h.totalInvestedBase, undefined, { compact: true })}; time-weighted ${pct(h.twr, 1, true)}`}
          help="Unrealized + realized + dividends, after all fees, against everything you ever paid for it."
        />
      </div>

      {d.lots.length > 0 && (
        <section className="section">
          <h2>Open lots</h2>
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Bought</th>
                  <th>Account</th>
                  <th className="r">Shares</th>
                  <th className="r">Cost/share</th>
                  <th className="r">Cost</th>
                  <th className="r">Value</th>
                  <th className="r">Gain</th>
                  <th>Held</th>
                </tr>
              </thead>
              <tbody>
                {d.lots.map((l) => {
                  const value = (h.valueBase / h.quantity) * l.quantity;
                  const days = diffDays(l.date, new Date().toISOString().slice(0, 10));
                  return (
                    <tr key={l.id}>
                      <td>{date(l.date)}</td>
                      <td className="muted">{l.accountName}</td>
                      <td className="r">{qty(l.quantity)}</td>
                      <td className="r">{price(l.costAsset / l.quantity)}</td>
                      <td className="r">{money(l.costBase)}</td>
                      <td className="r">{money(value)}</td>
                      <td className="r">
                        <span className={signClass(value - l.costBase)}>{money(value - l.costBase, undefined, { sign: true })}</span>
                        <span className={`sub ${signClass(value - l.costBase)}`}>{pct(value / l.costBase - 1, 1, true)}</span>
                      </td>
                      <td>
                        <span className={`badge ${days > 365 ? 'up' : ''}`}>{days > 365 ? 'Long term' : `Short term, ${365 - days + 1} d to go`}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {h.lots.length > 0 && h.lots.some((l) => l.quantity !== l.originalQuantity) && (
            <p className="small faint">Share counts include splits and partial sales since each buy.</p>
          )}
        </section>
      )}

      {(d.lots.length > 0 || d.washSales.length > 0) && <WashSales d={d} />}

      {d.realized.length > 0 && (
        <section className="section">
          <h2>Sales</h2>
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Sold</th>
                  <th>Account</th>
                  <th className="r">Shares</th>
                  <th className="r">Proceeds</th>
                  <th className="r">Cost</th>
                  <th className="r">Gain</th>
                  <th className="r">Short / long term</th>
                  <th>Method</th>
                </tr>
              </thead>
              <tbody>
                {d.realized.map((r) => (
                  <tr key={r.activityId}>
                    <td>{date(r.date)}</td>
                    <td className="muted">{r.accountName}</td>
                    <td className="r">{qty(r.quantity)}</td>
                    <td className="r">{money(r.proceedsBase)}</td>
                    <td className="r">{money(r.costBase)}</td>
                    <td className="r">
                      <b className={signClass(r.gainBase)}>{money(r.gainBase, undefined, { sign: true })}</b>
                    </td>
                    <td className="r small">
                      {money(r.shortTermGainBase, undefined, { sign: true })} / {money(r.longTermGainBase, undefined, { sign: true })}
                    </td>
                    <td className="muted small">{r.method === 'AVERAGE' ? 'Average cost' : r.method}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <h2>Dividends received</h2>
          <button className="btn sm" onClick={onDividend}>
            Add dividend
          </button>
        </div>
        {d.income.length ? (
          <table className="ledger">
            <tbody>
              {d.income.map((e) => (
                <tr key={e.activityId}>
                  <td>{date(e.date)}</td>
                  <td className="r">{e.perShare ? `${number(e.perShare, 4)} ${ccy}/share` : ''}</td>
                  <td className="r muted">{e.feeBase ? `${money(e.feeBase)} withheld` : ''}</td>
                  <td className="r">
                    <b>{money(e.netBase)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">None recorded. Data health lists dividends paid while you held this that are missing.</p>
        )}
      </section>
      <p className="small">
        <Link href={`/activities?symbol=${encodeURIComponent(d.asset.key)}`}>All {activities.length} activities for this holding</Link>
      </p>
    </div>
  );
}

function Profile({ d }: { d: AssetDetail }) {
  const p = d.profile;
  const a = d.asset;
  return (
    <div className="grid-2">
      <div className="stack">
        {p?.description && <p style={{ maxWidth: '72ch' }}>{p.description.length > 900 ? p.description.slice(0, 900) + '…' : p.description}</p>}
        {a.sectors.length > 0 && (
          <section className="section">
            <h3>Sectors</h3>
            <BarList rows={a.sectors.map((s) => ({ key: s.name, label: s.name, value: s.weight }))} format={(v) => pct(v, 1)} />
          </section>
        )}
        {a.topHoldings.length > 0 && (
          <section className="section">
            <h3>Largest holdings in the fund</h3>
            <BarList
              rows={a.topHoldings.map((t) => ({ key: t.symbol ?? t.name, label: t.symbol ?? t.name, note: t.symbol ? t.name : undefined, value: t.weight, href: t.symbol ? `/asset/YAHOO/${encodeURIComponent(t.symbol)}` : undefined }))}
              format={(v) => pct(v, 1)}
            />
          </section>
        )}
      </div>
      <dl className="kv" style={{ alignSelf: 'start' }}>
        <dt>Asset class</dt>
        <dd>{ASSET_CLASS_LABELS[a.assetClass ?? ''] ?? 'Not set'}</dd>
        <dt>Kind</dt>
        <dd>{ASSET_SUB_CLASS_LABELS[a.assetSubClass ?? ''] ?? '—'}</dd>
        <dt>Currency</dt>
        <dd>{a.currency}</dd>
        {a.sector && (
          <>
            <dt>Sector</dt>
            <dd>{a.sector}</dd>
          </>
        )}
        {a.industry && (
          <>
            <dt>Industry</dt>
            <dd>{a.industry}</dd>
          </>
        )}
        <dt>Countries</dt>
        <dd>{a.countries.length ? a.countries.map((c) => `${c.name} ${pct(c.weight, 0)}`).join(', ') : 'Unknown'}</dd>
        {p?.marketCap ? (
          <>
            <dt>Market cap</dt>
            <dd>{money(p.marketCap, p.currency ?? 'USD', { compact: true, force: true })}</dd>
          </>
        ) : null}
        {p?.pe ? (
          <>
            <dt>P/E</dt>
            <dd>{number(p.pe, 1)}</dd>
          </>
        ) : null}
        {p?.dividendYield ? (
          <>
            <dt>Dividend yield</dt>
            <dd>{pct(p.dividendYield, 2)}</dd>
          </>
        ) : null}
        {p?.beta ? (
          <>
            <dt>Beta</dt>
            <dd>{number(p.beta, 2)}</dd>
          </>
        ) : null}
        {p?.expenseRatio ? (
          <>
            <dt>Expense ratio</dt>
            <dd>{pct(p.expenseRatio, 2)}</dd>
          </>
        ) : null}
        {a.url && (
          <>
            <dt>Website</dt>
            <dd>
              <a href={a.url} target="_blank" rel="noreferrer">
                {new URL(a.url).hostname}
              </a>
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

function SymbolNews({ symbol }: { symbol: string }) {
  const { data, error, loading } = useApi<NewsItem[]>(`/market/news?symbols=${encodeURIComponent(symbol)}`);
  if (error) return <ErrorNote error={error} />;
  if (loading) return <Loading />;
  return <NewsList items={data ?? []} />;
}

function SymbolInsiders({ symbol }: { symbol: string }) {
  const { data, error, loading } = useApi<{ items: InsiderTransaction[]; errors: { error: string }[] }>(`/market/insiders?symbols=${encodeURIComponent(symbol)}`);
  if (error) return <ErrorNote error={error} />;
  if (loading || !data) return <Loading />;
  if (data.errors.length) return <Notice kind="warn">Insider trades are unavailable right now: {data.errors[0].error}</Notice>;
  return <InsiderTable items={data.items} showSymbol={false} />;
}

function Splits({ d, ds, symbol }: { d: AssetDetail; ds: string; symbol: string }) {
  const [sd, setSd] = useState('');
  const [num, setNum] = useState('');
  const [den, setDen] = useState('1');
  const add = async () => {
    try {
      await api(`/market/splits/${ds}/${encodeURIComponent(symbol)}`, { body: { date: sd, numerator: Number(num), denominator: Number(den) } });
      toast('Split saved');
      dataChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const remove = async (date: string) => {
    await api(`/market/splits/${ds}/${encodeURIComponent(symbol)}/${date}`, { method: 'DELETE' });
    dataChanged();
  };
  return (
    <div className="grid-2 even">
      <section className="section">
        <h2>Splits</h2>
        <p className="muted small">Splits are found automatically and applied to your lots on their date. Record your trades at the price you actually paid.</p>
        {d.splits.length ? (
          <table className="ledger">
            <tbody>
              {d.splits.map((s) => (
                <tr key={s.date}>
                  <td>{date(s.date)}</td>
                  <td>{s.ratio >= 1 ? `${number(s.ratio)}-for-1` : `1-for-${number(1 / s.ratio)}`}</td>
                  <td className="muted small">{s.source === 'AUTO' ? 'Found automatically' : 'Added by you'}</td>
                  <td className="r">
                    <button className="btn ghost sm" onClick={() => remove(s.date)} aria-label="Delete split">
                      <Icon name="trash" size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">No splits.</p>
        )}
        <div className="row">
          <input className="input" type="date" style={{ width: 'auto' }} value={sd} onChange={(e) => setSd(e.target.value)} aria-label="Split date" />
          <input className="input num" style={{ width: 70 }} value={num} onChange={(e) => setNum(e.target.value)} placeholder="8" aria-label="New shares" />
          <span className="muted">for</span>
          <input className="input num" style={{ width: 60 }} value={den} onChange={(e) => setDen(e.target.value)} aria-label="Old shares" />
          <button className="btn" onClick={add} disabled={!sd || !num}>
            Add split
          </button>
        </div>
      </section>
      <section className="section">
        <h2>Dividends paid by {d.asset.symbol}</h2>
        {d.dividends.length ? (
          <table className="ledger">
            <tbody>
              {d.dividends.map((x) => (
                <tr key={x.date}>
                  <td>{date(x.date)}</td>
                  <td className="r">
                    {number(x.amount, 4)} {d.asset.currency} a share
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">None found.</p>
        )}
      </section>
    </div>
  );
}

function Valuations({ ds, symbol, currency }: { ds: string; symbol: string; currency: string }) {
  const path = `/market/prices/${encodeURIComponent(symbol)}?ds=${encodeURIComponent(ds)}`;
  const { data, reload } = useApi<{ date: string; close: number }[]>(path);
  const [vd, setVd] = useState(new Date().toISOString().slice(0, 10));
  const [v, setV] = useState('');
  const add = async () => {
    try {
      await api(path, { body: { date: vd, close: Number(v) } });
      setV('');
      reload();
      dataChanged();
      toast('Value recorded');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  return (
    <section className="section">
      <p className="muted">{ds === 'MANUAL' ? 'Record what this is worth (per unit) from time to time.' : 'No live price is available. Enter the latest price per share from your broker or the fund company.'} Values carry forward until the next one.</p>
      <div className="row">
        <input className="input" type="date" style={{ width: 'auto' }} value={vd} onChange={(e) => setVd(e.target.value)} aria-label="Date" />
        <input className="input num" style={{ width: 160 }} inputMode="decimal" placeholder={`Value in ${currency}`} value={v} onChange={(e) => setV(e.target.value)} aria-label="Value" />
        <button className="btn primary" disabled={!v} onClick={add}>
          Record value
        </button>
      </div>
      <table className="ledger">
        <tbody>
          {(data ?? []).map((p) => (
            <tr key={p.date}>
              <td>{date(p.date)}</td>
              <td className="r">{money(p.close, currency, { force: true })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function ClassifyForm({ d, ds, symbol, onClose }: { d: AssetDetail; ds: string; symbol: string; onClose: () => void }) {
  const [name, setName] = useState(d.asset.name);
  const [assetClass, setAssetClass] = useState(d.asset.assetClass ?? '');
  const [sub, setSub] = useState(d.asset.assetSubClass ?? '');
  const toText = (w: { name: string; weight: number }[]) => w.map((x) => `${x.name} ${+(x.weight * 100).toFixed(2)}`).join('\n');
  const [sectors, setSectors] = useState(toText(d.asset.sectors));
  const [countries, setCountries] = useState(toText(d.asset.countries));
  const [error, setError] = useState<string | null>(null);
  const parse = (t: string) =>
    t
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const m = l.match(/^(.*?)[\s:,=]+([\d.]+)\s*%?$/);
        return m ? { name: m[1].trim(), weight: Number(m[2]) / 100 } : { name: l, weight: 1 };
      });
  const save = async () => {
    const s = parse(sectors);
    const c = parse(countries);
    for (const list of [s, c]) {
      const sum = list.reduce((t, x) => t + x.weight, 0);
      if (sum > 1.001) return setError(`Weights add up to ${(sum * 100).toFixed(1)}%, more than 100%.`);
    }
    try {
      await api(`/market/asset/${ds}/${encodeURIComponent(symbol)}`, { method: 'PUT', body: { name, assetClass, assetSubClass: sub, sectors: s, countries: c } });
      toast('Classification saved');
      dataChanged();
      onClose();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <Drawer
      title="Edit classification"
      onClose={onClose}
      footer={
        <>
          <span className="small muted">Used for allocation and X-ray. Overrides what Yahoo says.</span>
          <button className="btn primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      {error && <Notice kind="error">{error}</Notice>}
      <div className="form-grid">
        <Field label="Name" className="span-2">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Asset class">
          <select className="select" value={assetClass} onChange={(e) => setAssetClass(e.target.value)}>
            <option value="">Not set</option>
            {Object.entries(ASSET_CLASS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kind">
          <select className="select" value={sub} onChange={(e) => setSub(e.target.value)}>
            <option value="">Not set</option>
            {Object.entries(ASSET_SUB_CLASS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Sectors" className="span-2" hint="One per line with a percentage, e.g. Technology 31.5">
          <textarea className="input" rows={6} value={sectors} onChange={(e) => setSectors(e.target.value)} />
        </Field>
        <Field label="Countries" className="span-2" hint="One per line, e.g. United States 60. Use full country names.">
          <textarea className="input" rows={6} value={countries} onChange={(e) => setCountries(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  );
}

