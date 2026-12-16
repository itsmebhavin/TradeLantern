import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { SearchResult } from '../../shared/market';

export function SymbolSearch({
  value,
  onPick,
  placeholder = 'Search a ticker or name',
  autoFocus
}: {
  value?: string;
  onPick: (r: SearchResult) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState(value ?? '');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const typed = useRef(false);

  useEffect(() => setQ(value ?? ''), [value]);
  useEffect(() => {
    if (!typed.current || q.trim().length < 1) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      setBusy(true);
      api<SearchResult[]>(`/market/search?q=${encodeURIComponent(q.trim())}`)
        .then((r) => {
          setResults(r);
          setActive(0);
          setOpen(true);
        })
        .catch(() => setResults([]))
        .finally(() => setBusy(false));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const pick = (r: SearchResult) => {
    typed.current = false;
    setQ(r.dataSource === 'MANUAL' ? r.name : r.symbol);
    setOpen(false);
    onPick(r);
  };

  return (
    <div className="combo">
      <input
        className="input"
        role="combobox"
        aria-expanded={open}
        aria-controls={id}
        aria-autocomplete="list"
        autoFocus={autoFocus}
        value={q}
        placeholder={placeholder}
        onChange={(e) => {
          typed.current = true;
          setQ(e.target.value);
        }}
        onFocus={() => results.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || !results.length) {
            if (e.key === 'Enter' && q.trim()) {
              e.preventDefault();
              pick({ dataSource: 'YAHOO', symbol: q.trim().toUpperCase(), name: q.trim().toUpperCase(), exchange: null, type: null });
            }
            return;
          }
          if (e.key === 'ArrowDown') setActive((a) => Math.min(results.length - 1, a + 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
          else if (e.key === 'Enter') pick(results[active]);
          else if (e.key === 'Escape') setOpen(false);
          else return;
          e.preventDefault();
        }}
      />
      {open && (results.length > 0 || busy) && (
        <div className="combo-list" role="listbox" id={id}>
          {busy && !results.length && <div className="combo-item faint">Searching…</div>}
          {results.map((r, i) => (
            <div
              key={`${r.dataSource}:${r.symbol}`}
              role="option"
              aria-selected={i === active}
              className="combo-item"
              onMouseDown={(e) => {
                e.preventDefault();
                pick(r);
              }}
            >
              <span>
                <b>{r.dataSource === 'MANUAL' ? r.name : r.symbol}</b> <span className="muted">{r.dataSource === 'MANUAL' ? '' : r.name}</span>
              </span>
              <span className="faint small">{[r.type, r.exchange].filter(Boolean).join(', ')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
