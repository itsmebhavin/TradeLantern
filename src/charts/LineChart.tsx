import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { date as fmtDate } from '../lib/format';

export interface LineSeries {
  id: string;
  label: string;
  values: (number | null)[];
  color: string;
  dashed?: boolean;
  area?: boolean;
  /** Draw as a step line (cost basis changes on trade days only). */
  step?: boolean;
}

export interface ChartMarker {
  index: number;
  kind: 'buy' | 'sell' | 'dividend';
  label: string;
}

function niceStep(range: number, target = 4) {
  const raw = range / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((entries) => setW(Math.floor(entries[0].contentRect.width)));
    ro.observe(ref.current);
    setW(ref.current.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function LineChart({
  dates,
  series,
  height = 260,
  yFormat,
  tipFormat,
  zeroLine,
  markers = [],
  intraday,
  ariaLabel,
  tipExtra
}: {
  dates: string[];
  series: LineSeries[];
  height?: number;
  yFormat: (v: number) => string;
  tipFormat?: (v: number, s: LineSeries) => string;
  zeroLine?: boolean;
  markers?: ChartMarker[];
  intraday?: boolean;
  ariaLabel: string;
  tipExtra?: (i: number) => ReactNode;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = dates.length;
  const m = { top: 10, right: 10, bottom: 24, left: 64 };
  const pw = Math.max(10, width - m.left - m.right);
  const ph = height - m.top - m.bottom;

  const { min, max, ticks } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) for (const v of s.values) if (v !== null && Number.isFinite(v)) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    if (!Number.isFinite(lo)) return { min: 0, max: 1, ticks: [0, 1] };
    if (zeroLine) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
    }
    if (hi === lo) {
      hi += Math.abs(hi) * 0.05 || 1;
      lo -= Math.abs(lo) * 0.05 || 1;
    }
    const step = niceStep(hi - lo);
    const min = Math.floor(lo / step) * step;
    const max = Math.ceil(hi / step) * step;
    const ticks: number[] = [];
    for (let v = min; v <= max + step / 2; v += step) ticks.push(+v.toFixed(10));
    return { min, max, ticks };
  }, [series, zeroLine]);

  const x = (i: number) => m.left + (n <= 1 ? pw / 2 : (i / (n - 1)) * pw);
  const y = (v: number) => m.top + ph - ((v - min) / (max - min || 1)) * ph;

  const paths = series.map((s) => {
    let d = '';
    let area = '';
    let open = false;
    let firstX = 0;
    let lastX = 0;
    let prevY = 0;
    s.values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) {
        open = false;
        return;
      }
      const px = x(i);
      const py = y(v);
      if (!open) {
        d += `M${px.toFixed(1)},${py.toFixed(1)}`;
        if (!area) firstX = px;
        open = true;
      } else if (s.step) d += `H${px.toFixed(1)}V${py.toFixed(1)}`;
      else d += `L${px.toFixed(1)},${py.toFixed(1)}`;
      lastX = px;
      prevY = py;
    });
    if (s.area && d) {
      const baseY = y(zeroLine ? 0 : min);
      area = `${d}L${lastX.toFixed(1)},${baseY}L${firstX.toFixed(1)},${baseY}Z`;
    }
    void prevY;
    return { d, area };
  });

  const xTicks = useMemo(() => {
    if (n < 2 || pw < 50) return [];
    const count = Math.max(2, Math.min(6, Math.floor(pw / 110)));
    const out: number[] = [];
    for (let k = 0; k < count; k++) out.push(Math.round((k / (count - 1)) * (n - 1)));
    return [...new Set(out)];
  }, [n, pw]);
  const spanDays = n > 1 && !intraday ? (Date.parse(dates[n - 1]) - Date.parse(dates[0])) / 86_400_000 : 0;
  const xLabel = (d: string) => {
    if (intraday) return new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return fmtDate(d, spanDays > 400 ? 'month' : 'short');
  };

  const move = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = clientX - rect.left - m.left;
    const i = Math.round((px / pw) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  const hv = hover !== null ? hover : null;
  const tipLeft = hv !== null ? Math.min(Math.max(x(hv) + 12, 0), Math.max(0, width - 200)) : 0;
  const flip = hv !== null && x(hv) > width - 220;

  return (
    <div className="chart" ref={ref} style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          onPointerMove={(e) => move(e.clientX)}
          onPointerDown={(e) => move(e.clientX)}
          onPointerLeave={() => setHover(null)}
          onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? n - 1) - 1));
            else if (e.key === 'ArrowRight') setHover((h) => Math.min(n - 1, (h ?? 0) + 1));
            else return;
            e.preventDefault();
          }}
        >
          <g className="grid">
            {ticks.map((t) => (
              <line key={t} x1={m.left} x2={m.left + pw} y1={y(t)} y2={y(t)} />
            ))}
          </g>
          {zeroLine && <line className="zero" x1={m.left} x2={m.left + pw} y1={y(0)} y2={y(0)} />}
          <g className="axis">
            {ticks.map((t) => (
              <text key={t} x={m.left - 8} y={y(t) + 4} textAnchor="end">
                {yFormat(t)}
              </text>
            ))}
            {xTicks.map((i, k) => (
              <text key={i} x={x(i)} y={height - 6} textAnchor={k === 0 ? 'start' : k === xTicks.length - 1 ? 'end' : 'middle'}>
                {xLabel(dates[i])}
              </text>
            ))}
          </g>
          {series.map((s, si) =>
            s.area && paths[si].area ? <path key={`a${s.id}`} d={paths[si].area} fill={s.color} opacity={0.09} /> : null
          )}
          {series.map((s, si) => (
            <path
              key={s.id}
              d={paths[si].d}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray={s.dashed ? '5 4' : undefined}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {markers.map((mk, k) => {
            const v = series[0]?.values[mk.index];
            if (v === null || v === undefined) return null;
            const cx = x(mk.index);
            const cy = y(v);
            const color = mk.kind === 'buy' ? 'var(--up)' : mk.kind === 'sell' ? 'var(--down)' : 'var(--series-4)';
            const d = mk.kind === 'sell' ? `M${cx - 6},${cy - 13}h12l-6,9z` : mk.kind === 'buy' ? `M${cx - 6},${cy + 13}h12l-6,-9z` : '';
            return mk.kind === 'dividend' ? (
              <circle key={k} cx={cx} cy={cy} r={4} fill={color} stroke="var(--sheet)" strokeWidth={2} />
            ) : (
              <path key={k} d={d} fill={color} stroke="var(--sheet)" strokeWidth={1.5} />
            );
          })}
          {hv !== null && (
            <g>
              <line x1={x(hv)} x2={x(hv)} y1={m.top} y2={m.top + ph} stroke="var(--ink-3)" strokeDasharray="2 3" />
              {series.map((s) => {
                const v = s.values[hv];
                return v === null || v === undefined ? null : <circle key={s.id} cx={x(hv)} cy={y(v)} r={4} fill={s.color} stroke="var(--sheet)" strokeWidth={2} />;
              })}
            </g>
          )}
        </svg>
      )}
      {hv !== null && (
        <div className="tip" style={{ left: flip ? undefined : tipLeft, right: flip ? width - x(hv) + 12 : undefined, top: 4 }}>
          <div className="faint" style={{ marginBottom: 4 }}>
            {intraday ? new Date(dates[hv]).toLocaleString([], { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' }) : fmtDate(dates[hv])}
          </div>
          {series.map((s) => {
            const v = s.values[hv];
            return (
              <div className="tip-row" key={s.id}>
                <span>
                  <span className="key" style={{ background: s.color }} />
                  {s.label}
                </span>
                <b>{v === null || v === undefined ? '—' : (tipFormat ?? yFormat)(v, s)}</b>
              </div>
            );
          })}
          {markers.filter((mk) => mk.index === hv).map((mk, k) => (
            <div key={k} className="small" style={{ marginTop: 4 }}>
              {mk.label}
            </div>
          ))}
          {tipExtra?.(hv)}
        </div>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label}>
          <span className="key" style={{ background: i.dashed ? `repeating-linear-gradient(90deg, ${i.color} 0 4px, transparent 4px 7px)` : i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}
