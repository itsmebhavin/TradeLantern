import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { date, money, pct, price, qty, signClass } from '../lib/format';
import { dataChanged, useStore } from '../lib/store';
import type { HoldingRow, Summary } from '../lib/types';
import { Icon, Notice, Pct } from './ui';

/** Re-values holdings with the live quotes streaming in, between server refreshes. */
export function useLiveHoldings(s: Summary | null) {
  const quotes = useStore((st) => st.quotes);
  // A price has arrived for something the server valued at its last trade: have everything worked out again.
  const outdated = !!s?.holdings.some((h) => (h.priceSource === 'TRADE' || h.priceSource === 'NONE') && quotes[h.assetKey]?.price > 0);
  const askedAt = useRef(0);
  useEffect(() => {
    if (!outdated || Date.now() - askedAt.current < 30_000) return;
    askedAt.current = Date.now();
    dataChanged();
  }, [outdated, s]);
  return useMemo(() => {
    if (!s) return null;
    let holdingsValue = 0;
    let dayChange = 0;
    const rows = s.holdings.map((h) => {
      const q = quotes[h.assetKey];
      const fx = h.fxToBase ?? (h.asset.currency === s.baseCurrency ? 1 : null);
      if (!q || !(q.price > 0) || fx === null || h.priceSource === 'TRADE') {
        holdingsValue += h.valueBase;
        dayChange += h.dayChangeBase;
        return h;
      }
      const valueAsset = h.quantity * q.price;
      const valueBase = valueAsset * fx;
      // From the server's figure, which knows about today's trades, plus the move since.
      const sameDay = h.priceSource === 'LIVE' && q.previousClose === h.previousClose;
      const dc = sameDay || !q.previousClose ? h.dayChangeBase + h.quantity * (q.price - h.price) * fx : h.quantity * (q.price - q.previousClose) * fx;
      const dcp = q.previousClose ? q.price / q.previousClose - 1 : h.dayChangePct;
      holdingsValue += valueBase;
      dayChange += dc;
      return {
        ...h,
        price: q.price,
        previousClose: q.previousClose,
        valueAsset,
        valueBase,
        unrealizedAsset: valueAsset - h.costAsset,
        unrealizedBase: valueBase - h.costBase,
        totalReturnBase: h.totalReturnBase - h.unrealizedBase + (valueBase - h.costBase),
        dayChangeBase: dc,
        dayChangePct: dcp
      };
    });
    const netWorth = s.totals.netWorth - s.totals.holdingsValue + holdingsValue;
    const startValue = holdingsValue - dayChange;
    return { rows, holdingsValue, netWorth, dayChange, dayChangePct: startValue > 0 ? dayChange / startValue : 0 };
  }, [s, quotes]);
}

/** Says so when holdings are valued at what was last paid, because no market price has loaded. */
export function LastTradeNotice({ rows, total }: { rows: HoldingRow[]; total: number }) {
  const at = rows.filter((h) => h.priceSource === 'TRADE');
  if (!at.length) return null;
  const names = at.slice(0, 5).map((h) => h.asset.symbol).join(', ') + (at.length > 5 ? ` and ${at.length - 5} more` : '');
  const share = total > 0 ? at.reduce((t, h) => t + h.valueBase, 0) / total : 0;
  return (
    <Notice kind="warn">
      No market price has loaded for {names}, so {at.length === 1 ? 'it is' : 'they are'} valued at your last trade price. That is {pct(share, 1)} of the holdings shown here.
    </Notice>
  );
}

type SortKey = 'symbol' | 'value' | 'day' | 'unrealized' | 'unrealizedPct' | 'total' | 'weight' | 'qty';

export function HoldingsTable({ rows, total, compact, closed }: { rows: HoldingRow[]; total: number; compact?: boolean; closed?: boolean }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: closed ? 'total' : 'value', dir: -1 });
  const sorted = useMemo(() => {
    const val = (h: HoldingRow): number | string => {
      switch (sort.key) {
        case 'symbol':
          return h.asset.symbol;
        case 'day':
          return h.dayChangePct;
        case 'unrealized':
          return h.unrealizedBase;
        case 'unrealizedPct':
          return h.costBase ? h.unrealizedBase / h.costBase : 0;
        case 'total':
          return h.totalReturnBase;
        case 'qty':
          return h.quantity;
        default:
          return h.valueBase;
      }
    };
    return [...rows].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * sort.dir;
    });
  }, [rows, sort]);

  const th = (key: SortKey, label: string, right = true) => (
    <th className={right ? 'r' : ''} aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === 'symbol' ? 1 : -1 }))}>
        {label}
        {sort.key === key && <Icon name={sort.dir === 1 ? 'up' : 'down'} size={12} />}
      </button>
    </th>
  );

  if (!rows.length) return <p className="muted">{closed ? 'No closed positions.' : 'No holdings.'}</p>;
  return (
    <div className="table-wrap">
      <table className="ledger">
        <thead>
          <tr>
            {th('symbol', 'Holding', false)}
            {!compact && !closed && th('qty', 'Quantity')}
            {!closed && !compact && <th className="r">Price</th>}
            {!closed && th('day', 'Today')}
            {!closed && th('value', 'Value')}
            {!compact && !closed && <th className="r">Cost basis</th>}
            {!closed && th('unrealized', 'Unrealized')}
            {!compact && th('total', closed ? 'Total gain' : 'Total return')}
            {closed && <th className="r">Realized</th>}
            {closed && <th className="r">Dividends</th>}
            {!closed && th('weight', 'Weight')}
          </tr>
        </thead>
        <tbody>
          {sorted.map((h) => {
            const href = `/asset/${h.asset.dataSource}/${encodeURIComponent(h.asset.symbol)}`;
            const w = total > 0 ? h.valueBase / total : 0;
            const uPct = h.costBase > 0 ? h.unrealizedBase / h.costBase : 0;
            return (
              <tr key={h.assetKey}>
                <td style={{ maxWidth: 240 }}>
                  <Link className="sym" href={href}>
                    {h.asset.dataSource === 'MANUAL' ? h.asset.name : h.asset.symbol}
                  </Link>
                  <span className="sub" title={h.asset.name}>
                    {h.asset.dataSource === 'MANUAL' ? 'Manual asset' : h.asset.name}
                    {h.priceSource === 'TRADE' && ' · priced at last trade'}
                  </span>
                </td>
                {!compact && !closed && <td className="r">{qty(h.quantity)}</td>}
                {!closed && !compact && (
                  <td className="r">
                    {price(h.price)}
                    <span className="sub">{h.asset.currency}</span>
                  </td>
                )}
                {!closed && (
                  <td className="r">
                    <Pct v={h.dayChangePct} />
                    <span className={`sub ${signClass(h.dayChangeBase)}`}>{money(h.dayChangeBase, undefined, { sign: true })}</span>
                  </td>
                )}
                {!closed && <td className="r"><b>{money(h.valueBase)}</b></td>}
                {!compact && !closed && (
                  <td className="r">
                    {money(h.costBase)}
                    <span className="sub">avg {price(h.avgCostAsset)}</span>
                  </td>
                )}
                {!closed && (
                  <td className="r">
                    <span className={signClass(h.unrealizedBase)}>{money(h.unrealizedBase, undefined, { sign: true })}</span>
                    <span className={`sub ${signClass(uPct)}`}>{pct(uPct, 2, true)}</span>
                  </td>
                )}
                {!compact && (
                  <td className="r" title="Unrealized + realized gains + dividends, after fees">
                    <span className={signClass(h.totalReturnBase)}>{money(h.totalReturnBase, undefined, { sign: true })}</span>
                    <span className={`sub ${signClass(h.totalReturnPct)}`}>{pct(h.totalReturnPct, 2, true)} of {money(h.totalInvestedBase, undefined, { compact: true })}</span>
                  </td>
                )}
                {closed && (
                  <td className="r">
                    <span className={signClass(h.realizedBase)}>{money(h.realizedBase, undefined, { sign: true })}</span>
                    <span className="sub">since {date(h.firstBuyDate)}</span>
                  </td>
                )}
                {closed && <td className="r">{money(h.incomeBase)}</td>}
                {!closed && (
                  <td className="r" style={{ width: 90 }}>
                    {pct(w, 1)}
                    <div className="weight-bar" aria-hidden="true">
                      <span style={{ width: `${Math.min(100, w * 100)}%` }} />
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
