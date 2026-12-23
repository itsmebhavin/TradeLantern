// Tiny global store: session, filters, live quotes, toasts. No state library needed.
import { useSyncExternalStore } from 'react';
import type { Quote } from '../../shared/market';
import { DEFAULT_SETTINGS, type UserSettings } from '../../shared/settings';

export interface User {
  id: string;
  username: string;
  isAdmin: boolean;
  settings: UserSettings;
}

interface State {
  session: 'loading' | 'out' | 'in';
  user: User | null;
  accountFilter: string[];
  quotes: Record<string, Quote>;
  flashes: Record<string, number>;
  streaming: boolean;
  toasts: { id: number; text: string; kind: 'info' | 'error' }[];
  dataVersion: number;
}

let state: State = {
  session: 'loading',
  user: null,
  accountFilter: [],
  quotes: {},
  flashes: {},
  streaming: false,
  toasts: [],
  dataVersion: 0
};
const listeners = new Set<() => void>();

// The account filter lasts for one visit in this tab; each visit starts on the default account.
const FILTER_KEY = 'll.accounts';

function readFilter(): string[] | null {
  try {
    return JSON.parse(sessionStorage.getItem(FILTER_KEY) ?? 'null');
  } catch {
    return null;
  }
}

export function getState() {
  return state;
}
export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const l of listeners) l();
}
export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => select(state)
  );
}

export const useSettings = () => useStore((s) => s.user?.settings ?? DEFAULT_SETTINGS);

export function setAccountFilter(ids: string[]) {
  try {
    sessionStorage.setItem(FILTER_KEY, JSON.stringify(ids));
  } catch {
    /* storage turned off */
  }
  setState({ accountFilter: ids });
}

export function signIn(user: User) {
  applyTheme(user.settings.theme);
  const fallback = user.settings.defaultAccount ? [user.settings.defaultAccount] : [];
  setState({ session: 'in', user, accountFilter: readFilter() ?? fallback });
}

export function signOut() {
  stopStream();
  try {
    sessionStorage.removeItem(FILTER_KEY);
  } catch {
    /* storage turned off */
  }
  setState({ session: 'out', user: null, accountFilter: [] });
}

let toastId = 0;
export function toast(text: string, kind: 'info' | 'error' = 'info') {
  const id = ++toastId;
  setState((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 7000 : 3500);
}

/** Tell every open view that portfolio data changed (after a save, import or fix). */
export function dataChanged() {
  setState((s) => ({ dataVersion: s.dataVersion + 1 }));
}

export function applyTheme(theme: UserSettings['theme']) {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
}

// ---- live quotes over server-sent events ------------------------------------------------------
let source: EventSource | null = null;
let extraKeys = '';

export function startStream(extra: string[] = []) {
  const want = [...new Set(extra)].sort().join(',');
  if (source && want === extraKeys) return;
  source?.close();
  extraKeys = want;
  source = new EventSource(`/api/market/stream${want ? `?extra=${encodeURIComponent(want)}` : ''}`);
  source.addEventListener('open', () => setState({ streaming: true }));
  source.addEventListener('error', () => setState({ streaming: false }));
  source.addEventListener('quotes', (e) => {
    const list = JSON.parse((e as MessageEvent).data) as Quote[];
    const now = Date.now();
    setState((s) => {
      const quotes = { ...s.quotes };
      const flashes = { ...s.flashes };
      for (const q of list) {
        const k = `${q.dataSource}:${q.symbol}`;
        if (quotes[k] && quotes[k].price !== q.price) flashes[k] = now;
        quotes[k] = q;
      }
      return { quotes, flashes, streaming: true };
    });
  });
}

export function stopStream() {
  source?.close();
  source = null;
  extraKeys = '';
  setState({ streaming: false });
}

// Browsers keep a page you left ready for the Back button, with its stream open, and allow only about
// six connections per site. Without this, a few page loads would leave none for the next one.
addEventListener('pagehide', () => source?.close());
addEventListener('pageshow', (e) => {
  if (!e.persisted || !source) return;
  const extra = extraKeys ? extraKeys.split(',') : [];
  source = null;
  startStream(extra);
});
