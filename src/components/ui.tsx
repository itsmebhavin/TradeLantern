import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { money, pct, signClass } from '../lib/format';
import { useStore } from '../lib/store';

// ---- icons (hand-drawn strokes, 20px grid) ----------------------------------------------------
const paths: Record<string, string> = {
  plus: 'M10 4v12M4 10h12',
  close: 'M5 5l10 10M15 5L5 15',
  menu: 'M3 6h14M3 10h14M3 14h14',
  eye: 'M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10zM10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  eyeOff: 'M3 3l14 14M8.2 5a8 8 0 011.8-.5c5 0 8 5.5 8 5.5a14 14 0 01-2.3 2.9M5.6 6.2C3.3 7.6 2 10 2 10s3 5.5 8 5.5a8 8 0 003.4-.8',
  refresh: 'M16 10a6 6 0 11-1.8-4.3M16 3.5v3h-3',
  check: 'M4 10.5l4 4 8-9',
  warn: 'M10 3l8 14H2L10 3zM10 8v4M10 14.5v.5',
  info: 'M10 18a8 8 0 100-16 8 8 0 000 16zM10 9v5M10 6v.5',
  up: 'M10 15V5M5.5 9.5L10 5l4.5 4.5',
  down: 'M10 5v10M5.5 10.5L10 15l4.5-4.5',
  download: 'M10 3v10M6 9l4 4 4-4M4 16h12',
  upload: 'M10 13V3M6 7l4-4 4 4M4 16h12',
  trash: 'M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10',
  edit: 'M4 16l1-4 8-8 3 3-8 8-4 1z',
  star: 'M10 3l2.1 4.4 4.9.7-3.5 3.4.8 4.8L10 14l-4.3 2.3.8-4.8L3 8.1l4.9-.7L10 3z',
  ext: 'M8 4H4v12h12v-4M11 3h6v6M17 3l-8 8',
  search: 'M9 15a6 6 0 100-12 6 6 0 000 12zM13.5 13.5L17 17'
};

export function Icon({ name, size = 18, title }: { name: keyof typeof paths | string; size?: number; title?: string }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      <path d={paths[name] ?? ''} />
    </svg>
  );
}

// ---- numbers ----------------------------------------------------------------------------------
export function Money({ v, currency, sign, compact, className }: { v: number | null | undefined; currency?: string; sign?: boolean; compact?: boolean; className?: string }) {
  return <span className={`num ${sign ? signClass(v) : ''} ${className ?? ''}`}>{money(v, currency, { sign, compact })}</span>;
}

export function Pct({ v, sign = true, digits = 2, plain }: { v: number | null | undefined; sign?: boolean; digits?: number; plain?: boolean }) {
  return <span className={`num ${plain ? '' : signClass(v)}`}>{pct(v, digits, sign)}</span>;
}

/** A gain/loss with an arrow, so colour is never the only cue. */
export function Change({ v, p, currency }: { v: number | null | undefined; p?: number | null; currency?: string }) {
  const cls = signClass(v);
  return (
    <span className={`num ${cls}`} style={{ whiteSpace: 'nowrap' }}>
      {cls && <span aria-hidden="true">{cls === 'up' ? '▲ ' : '▼ '}</span>}
      {money(v, currency, { sign: true })}
      {p !== undefined && p !== null && Number.isFinite(p) && <span> ({pct(p, 2, true)})</span>}
    </span>
  );
}

// ---- feedback ---------------------------------------------------------------------------------
export function Notice({ kind = 'info', children, action }: { kind?: 'info' | 'warn' | 'error' | 'good'; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', gap: '0.6rem' }}>
        <Icon name={kind === 'good' ? 'check' : kind === 'info' ? 'info' : 'warn'} />
        <div>{children}</div>
      </div>
      {action}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children && <p style={{ maxWidth: '52ch' }}>{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ h = 16, w = '100%' }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} aria-hidden="true" />;
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="stack" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} h={i === 0 ? 28 : 16} w={i === 0 ? '40%' : `${90 - i * 8}%`} />
      ))}
    </div>
  );
}

export function ErrorNote({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <Notice kind="error" action={retry && <button className="btn sm" onClick={retry}>Try again</button>}>
      {error}
    </Notice>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

// ---- controls --------------------------------------------------------------------------------------
export function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="tab" type="button" aria-selected={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`field ${className ?? ''}`}>
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

/** A checkbox with an "i" button that shows or hides an explanation. */
export function CheckWithInfo({ label, info, checked, onChange, className }: { label: string; info: ReactNode; checked: boolean; onChange: (v: boolean) => void; className?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className={`field ${className ?? ''}`}>
      <div className="row" style={{ gap: '0.25rem' }}>
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
          {label}
        </label>
        <button type="button" className="btn ghost sm" aria-label={`About "${label}"`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <Icon name="info" />
        </button>
      </div>
      <div id={id} className="hint" hidden={!open}>
        {info}
      </div>
    </div>
  );
}

export function Drawer({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.drawer-close)');
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`drawer ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <div className="drawer-head">
          <h2 id={id}>{title}</h2>
          <button className="btn ghost drawer-close" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Stat({ label, value, note, help }: { label: string; value: ReactNode; note?: ReactNode; help?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">
        {label}
        {help && (
          <span title={help} aria-label={help} style={{ display: 'inline-flex', color: 'var(--ink-3)' }}>
            <Icon name="info" size={13} />
          </span>
        )}
      </span>
      <span className="stat-value">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </div>
  );
}
