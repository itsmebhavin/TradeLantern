import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { pct } from '../lib/format';
import { useWidth } from './LineChart';

/** Horizontal bars with labels and values. Signed values grow left/right from a centre line. */
export function BarList({
  rows,
  format,
  share,
  limit = 12,
  color
}: {
  rows: { key: string; label: ReactNode; value: number; href?: string; note?: ReactNode }[];
  format: (v: number) => string;
  /** Show each row's share of this total next to the value. */
  share?: number;
  limit?: number;
  color?: string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, limit);
  const signed = rows.some((r) => r.value < 0);
  const maxAbs = Math.max(1e-9, ...rows.map((r) => Math.abs(r.value)));
  return (
    <div className="barlist">
      {shown.map((r) => {
        const w = (Math.abs(r.value) / maxAbs) * (signed ? 50 : 100);
        const left = signed ? (r.value < 0 ? 50 - w : 50) : 0;
        const label = r.href ? (
          <Link href={r.href} className="sym">
            {r.label}
          </Link>
        ) : (
          r.label
        );
        return (
          <div className="barlist-row" key={r.key}>
            <span className="lbl" title={typeof r.label === 'string' ? r.label : undefined}>
              {label}
              {r.note && <span className="faint"> {r.note}</span>}
            </span>
            <span className="track" aria-hidden="true">
              {signed && <span style={{ position: 'absolute', left: '50%', top: -3, bottom: -3, width: 1, background: 'var(--rule-strong)' }} />}
              <span className={`fill ${signed ? (r.value < 0 ? 'neg' : 'pos') : ''}`} style={{ left: `${left}%`, width: `${Math.max(w, 0.4)}%`, background: !signed && color ? color : undefined }} />
            </span>
            <span className="val">
              {format(r.value)}
              {share ? <span className="faint"> {pct(r.value / share, 1)}</span> : null}
            </span>
          </div>
        );
      })}
      {rows.length > limit && (
        <button className="btn ghost sm" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

/** Vertical columns (monthly income, yearly returns) with a hover tooltip per column. */
export function Columns({
  items,
  format,
  height = 180,
  color = 'var(--series-1)',
  signed,
  ariaLabel,
  labels
}: {
  items: { label: string; value: number; tip?: string }[];
  format: (v: number) => string;
  height?: number;
  color?: string;
  signed?: boolean;
  ariaLabel: string;
  /** Print each column's value (only sensible for a dozen columns or fewer). */
  labels?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const m = { top: labels ? 22 : 8, bottom: labels ? 40 : 22, left: 8, right: 8 };
  const ph = height - m.top - m.bottom;
  const pw = Math.max(10, width - m.left - m.right);
  const maxV = Math.max(0, ...items.map((i) => i.value));
  const minV = Math.min(0, ...items.map((i) => i.value));
  const range = maxV - minV || 1;
  const y = (v: number) => m.top + ((maxV - v) / range) * ph;
  const bw = pw / Math.max(1, items.length);
  const gap = Math.min(6, bw * 0.25);
  const labelEvery = Math.ceil(items.length / Math.max(1, Math.floor(pw / 46)));
  return (
    <div className="chart" ref={ref} style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} onPointerLeave={() => setHover(null)}>
          <line x1={m.left} x2={m.left + pw} y1={y(0)} y2={y(0)} stroke="var(--rule-strong)" />
          {items.map((it, i) => {
            const top = y(Math.max(0, it.value));
            const h = Math.max(1, Math.abs(y(it.value) - y(0)));
            const fill = signed ? (it.value < 0 ? 'var(--down)' : 'var(--up)') : color;
            const x0 = m.left + i * bw + gap / 2;
            const w = Math.max(1, bw - gap);
            const r = Math.min(4, w / 2, h);
            const d =
              it.value >= 0
                ? `M${x0},${top + h}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + w - r}Q${x0 + w},${top} ${x0 + w},${top + r}V${top + h}Z`
                : `M${x0},${top}V${top + h - r}Q${x0},${top + h} ${x0 + r},${top + h}H${x0 + w - r}Q${x0 + w},${top + h} ${x0 + w},${top + h - r}V${top}Z`;
            return (
              <g key={it.label} onPointerEnter={() => setHover(i)}>
                <rect x={m.left + i * bw} y={m.top} width={bw} height={ph} fill="transparent" />
                <path d={d} fill={fill} opacity={hover === null || hover === i ? 1 : 0.55} />
                {i % labelEvery === 0 && (
                  <text x={x0 + w / 2} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--ink-3)">
                    {it.label}
                  </text>
                )}
                {labels && (
                  <text
                    x={x0 + w / 2}
                    y={it.value >= 0 ? top - 6 : top + h + 14}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={600}
                    fill="var(--ink-2)"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {format(it.value)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && items[hover] && (
        <div className="tip" style={{ left: Math.min(m.left + hover * bw, Math.max(0, width - 170)), top: 0 }}>
          <div className="faint">{items[hover].tip ?? items[hover].label}</div>
          <b>{format(items[hover].value)}</b>
        </div>
      )}
    </div>
  );
}

export function Spark({ values, width = 96, height = 28, color }: { values: number[]; width?: number; height?: number; color?: string }) {
  if (values.length < 2) return <span className="faint small">—</span>;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const d = values
    .map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * (width - 2) + 1).toFixed(1)},${(height - 2 - ((v - lo) / (hi - lo || 1)) * (height - 4)).toFixed(1)}`)
    .join('');
  const c = color ?? (values[values.length - 1] >= values[0] ? 'var(--up)' : 'var(--down)');
  return (
    <svg width={width} height={height} aria-hidden="true">
      <path d={d} fill="none" stroke={c} strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  );
}

export const CATEGORICAL = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const CATEGORICAL_DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];

/** One 100% bar for part-to-whole, with a legend. Eight slots at most; the rest fold into Other. */
export function StackBar({ parts, total, format }: { parts: { key: string; label: string; value: number }[]; total: number; format: (v: number) => string }) {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark' || (!document.documentElement.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches);
  const pal = dark ? CATEGORICAL_DARK : CATEGORICAL;
  const top = parts.slice(0, 7);
  const rest = parts.slice(7).reduce((s, p) => s + p.value, 0);
  const segs = rest > 0 ? [...top, { key: '__other', label: 'Other', value: rest }] : top;
  return (
    <div className="stack" style={{ gap: '0.6rem' }}>
      <div className="stackbar" role="img" aria-label={segs.map((s) => `${s.label} ${pct(s.value / total, 1)}`).join(', ')}>
        {segs.map((s, i) => (
          <span key={s.key} title={`${s.label}: ${format(s.value)} (${pct(s.value / total, 1)})`} style={{ width: `${(s.value / total) * 100}%`, background: s.key === '__other' ? 'var(--series-neutral)' : pal[i] }} />
        ))}
      </div>
      <div className="legend">
        {segs.map((s, i) => (
          <span key={s.key}>
            <span className="key dot" style={{ background: s.key === '__other' ? 'var(--series-neutral)' : pal[i] }} />
            {s.label} <span className="num">{pct(s.value / total, 1)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Monthly returns grid. Each cell prints its number; colour only reinforces it. */
export function ReturnsHeatmap({ data }: { data: Record<string, (number | null)[]> }) {
  const years = Object.keys(data).sort().reverse();
  const maxAbs = Math.max(0.01, ...years.flatMap((y) => data[y].filter((v): v is number => v !== null).map(Math.abs)));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const bg = (v: number | null) => {
    if (v === null) return 'transparent';
    const k = Math.min(1, Math.abs(v) / maxAbs);
    const tone = v >= 0 ? 'var(--up)' : 'var(--down)';
    return `color-mix(in srgb, ${tone} ${Math.round(8 + k * 42)}%, var(--sheet))`;
  };
  return (
    <div className="table-wrap">
      <table className="heat">
        <thead>
          <tr>
            <th scope="col">Year</th>
            {months.map((m) => (
              <th key={m} scope="col">
                {m}
              </th>
            ))}
            <th scope="col">Year</th>
          </tr>
        </thead>
        <tbody>
          {years.map((y) => {
            const vals = data[y];
            const total = vals.reduce<number | null>((acc, v) => (v === null ? acc : (acc ?? 1) * (1 + v)), null);
            const yr = total === null ? null : total - 1;
            return (
              <tr key={y}>
                <th scope="row">{y}</th>
                {vals.map((v, i) => (
                  <td key={i} style={{ background: bg(v) }}>
                    {v === null ? '' : pct(v, 1, true)}
                  </td>
                ))}
                <td className="total" style={{ background: bg(yr) }}>
                  {yr === null ? '' : pct(yr, 1, true)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
