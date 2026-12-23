import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { api, useApi } from '../lib/api';
import { pct, price } from '../lib/format';
import { applyTheme, setAccountFilter, setState, signOut, toast, useSettings, useStore } from '../lib/store';
import { Icon } from './ui';
import type { Quote } from '../../shared/market';

const TAPE_NAMES: Record<string, string> = {
  '^GSPC': 'S&P 500',
  '^IXIC': 'Nasdaq',
  '^DJI': 'Dow',
  '^RUT': 'Russell 2000',
  '^VIX': 'VIX',
  '^TNX': '10Y yield',
  '^FTSE': 'FTSE 100',
  '^GDAXI': 'DAX',
  '^N225': 'Nikkei',
  'GC=F': 'Gold',
  'SI=F': 'Silver',
  'CL=F': 'Oil',
  'BTC-USD': 'Bitcoin',
  'ETH-USD': 'Ether',
  'EURUSD=X': 'EUR/USD',
  'GBPUSD=X': 'GBP/USD'
};

/** Seconds each ticker takes to pass, so the speed stays the same however many there are. */
const TAPE_SECONDS = { slow: 4, medium: 2, fast: 1 };

export function Tape() {
  const settings = useSettings();
  const quotes = useStore((s) => s.quotes);
  const flashes = useStore((s) => s.flashes);
  if (!settings.showTickerTape) return <div className="tape" style={{ height: 6 }} aria-hidden="true" />;
  const first = settings.tickerTape.map((s) => `YAHOO:${s}`);
  const rest = Object.keys(quotes).filter((k) => !first.includes(k) && !k.startsWith('FX:')).sort();
  const items = [...first, ...rest].map((k) => quotes[k]).filter(Boolean) as Quote[];
  if (!items.length) return <div className="tape" aria-hidden="true" />;
  const now = Date.now();
  const row = (dup: boolean) =>
    items.map((q) => {
      const k = `${q.dataSource}:${q.symbol}`;
      const flash = now - (flashes[k] ?? 0) < 1000;
      return (
        <Link key={`${dup ? 'b' : 'a'}${k}`} href={`/asset/${q.dataSource}/${encodeURIComponent(q.symbol)}`} className="tape-item" tabIndex={-1}>
          <b>{TAPE_NAMES[q.symbol] ?? q.symbol}</b>
          <span className={`num ${flash ? 'flash' : ''}`}>{price(q.price)}</span>
          {q.changePct !== null && (
            <span className={`num ${q.changePct >= 0 ? 'chg-up' : 'chg-down'}`}>
              {q.changePct >= 0 ? '▲' : '▼'} {pct(Math.abs(q.changePct), 2)}
            </span>
          )}
        </Link>
      );
    });
  return (
    <div className="tape" aria-label="Market ticker">
      <div className="tape-track" style={{ animationDuration: `${items.length * TAPE_SECONDS[settings.tickerSpeed]}s` }}>
        {row(false)}
        <span aria-hidden="true" style={{ display: 'contents' }}>
          {row(true)}
        </span>
      </div>
    </div>
  );
}

const NAV: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: 'Portfolio',
    links: [
      { href: '/', label: 'Overview' },
      { href: '/holdings', label: 'Holdings' },
      { href: '/activities', label: 'Activities' },
      { href: '/accounts', label: 'Accounts' }
    ]
  },
  {
    title: 'Analysis',
    links: [
      { href: '/performance', label: 'Performance' },
      { href: '/allocation', label: 'Allocation & X-ray' },
      { href: '/income', label: 'Income' },
      { href: '/taxes', label: 'Realized gains' }
    ]
  },
  {
    title: 'Markets',
    links: [
      { href: '/markets', label: 'Watchlist' },
      { href: '/calendar', label: 'Calendar' },
      { href: '/news', label: 'News & insiders' }
    ]
  },
  {
    title: 'Plan',
    links: [{ href: '/fire', label: 'FIRE calculator' }]
  }
];

export function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const settings = useSettings();
  const user = useStore((s) => s.user);
  const streaming = useStore((s) => s.streaming);
  const health = useApi<{ severity: string }[]>('/portfolio/health');
  const problems = (health.data ?? []).filter((h) => h.severity !== 'info').length;

  useEffect(() => setOpen(false), [location]);
  useEffect(() => applyTheme(settings.theme), [settings.theme]);

  const togglePrivacy = async () => {
    try {
      const r = await api<{ settings: any }>('/settings', { method: 'PUT', body: { privacy: !settings.privacy } });
      setState((s) => ({ user: s.user ? { ...s.user, settings: r.settings } : s.user }));
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    signOut();
  };

  const isActive = (href: string) => (href === '/' ? location === '/' : location.startsWith(href));
  const link = (href: string, label: string, badge?: number) => (
    <Link key={href} href={href} className="nav-link" aria-current={isActive(href) ? 'page' : undefined}>
      <span>{label}</span>
      {badge ? <span className="nav-badge">{badge}</span> : null}
    </Link>
  );

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Tape />
      <div className="mobile-bar">
        <Brand />
        <button className="btn ghost" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Menu">
          <Icon name={open ? 'close' : 'menu'} />
        </button>
      </div>
      <nav className={`side ${open ? 'open' : ''}`} aria-label="Main">
        <Brand />
        {NAV.map((g) => (
          <div className="nav-group" key={g.title}>
            <div className="nav-group-title">{g.title}</div>
            {g.links.map((l) => link(l.href, l.label))}
          </div>
        ))}
        <div className="nav-group">
          <div className="nav-group-title">Data</div>
          {link('/import', 'Import & export')}
          {link('/health', 'Data health', problems)}
          {link('/settings', 'Settings')}
        </div>
        <div className="side-foot">
          <span className="live" title={streaming ? 'Prices are updating live' : 'Live prices are paused'}>
            <span className={`live-dot ${streaming ? 'on' : ''}`} />
            {streaming ? 'Live prices' : 'Prices paused'}
          </span>
          <div className="row" style={{ gap: '0.25rem' }}>
            <button className="btn ghost sm" onClick={togglePrivacy} aria-pressed={settings.privacy} title="Hide amounts">
              <Icon name={settings.privacy ? 'eyeOff' : 'eye'} size={16} />
              {settings.privacy ? 'Amounts hidden' : 'Hide amounts'}
            </button>
          </div>
          <div className="spread">
            <span>{user?.username}</span>
            <button className="btn ghost sm" onClick={logout}>
              Log out
            </button>
          </div>
        </div>
      </nav>
      <main className="main" id="main">
        {children}
      </main>
    </div>
  );
}

export function Brand() {
  return (
    <Link href="/" className="brand">
      <img src="/favicon.svg" width="30" height="30" alt="" />
      TradeLantern
    </Link>
  );
}

export function PageHead({ title, intro, tools }: { title: string; intro?: ReactNode; tools?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · TradeLantern`;
  }, [title]);
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {intro && <p>{intro}</p>}
      </div>
      {tools && <div className="page-tools">{tools}</div>}
    </header>
  );
}

type AccountChoice = { id: string; name: string; isExcluded: boolean };

/** The accounts to choose from, or none when there is only one. */
export function useAccountChoices(): AccountChoice[] {
  const { data } = useApi<{ accounts: AccountChoice[] }>('/accounts');
  return data && data.accounts.length > 1 ? data.accounts : [];
}

export function AccountOptions({ accounts }: { accounts: AccountChoice[] }) {
  return (
    <>
      <option value="">All accounts</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
          {a.isExcluded ? ' (excluded)' : ''}
        </option>
      ))}
    </>
  );
}

/** Account filter used by the portfolio pages. */
export function AccountFilter() {
  const selected = useStore((s) => s.accountFilter);
  const accounts = useAccountChoices();
  if (!accounts.length) return null;
  return (
    <select
      className="select"
      style={{ width: 'auto' }}
      aria-label="Accounts"
      value={selected.length === 1 ? selected[0] : ''}
      onChange={(e) => setAccountFilter(e.target.value ? [e.target.value] : [])}
    >
      <AccountOptions accounts={accounts} />
    </select>
  );
}
