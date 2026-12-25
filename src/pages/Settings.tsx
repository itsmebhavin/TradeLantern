import { useState } from 'react';
import { Link } from 'wouter';
import { api, useApi } from '../lib/api';
import { ago } from '../lib/format';
import { dataChanged, setAccountFilter, setState, signOut, toast, useSettings, useStore } from '../lib/store';
import { Backups } from '../components/Backups';
import { AccountOptions, PageHead, useAccountChoices } from '../components/Layout';
import { Field, Notice } from '../components/ui';
import { CURRENCIES, type UserSettings } from '../../shared/settings';
import { VERSION } from '../../shared/version';
import { install, isInstalled, useInstallOffer } from '../lib/install';
import { COST_BASIS_METHODS } from '../../shared/engine/types';

interface MarketStatus {
  finnhubConfigured: boolean;
  finnhubFromEnv: boolean;
  quoteInterval: number;
  extendedHours: boolean;
  extendedHoursError: string | null;
  finnhubSymbols: number;
  live: { subscribers: number; symbols: number; streaming: boolean };
  sync: { symbol: string; synced_at: number; error: string | null; last_date: string }[];
  mock: boolean;
  isAdmin: boolean;
}

export default function Settings() {
  const settings = useSettings();
  const user = useStore((s) => s.user);
  const [s, setS] = useState<UserSettings>(settings);
  const [saving, setSaving] = useState(false);
  const market = useApi<MarketStatus>('/market');
  const accounts = useAccountChoices();
  const [key, setKey] = useState('');
  const [pw, setPw] = useState({ current: '', next: '' });
  const perMinute = market.data ? Math.ceil((market.data.finnhubSymbols * 60) / market.data.quoteInterval) : 0;
  const zones = (Intl as any).supportedValuesOf?.('timeZone') as string[] | undefined;

  const save = async (patch: Partial<UserSettings> = s) => {
    setSaving(true);
    try {
      const r = await api<{ settings: UserSettings }>('/settings', { method: 'PUT', body: patch });
      setState((st) => ({ user: st.user ? { ...st.user, settings: r.settings } : st.user }));
      setS(r.settings);
      if (r.settings.defaultAccount !== settings.defaultAccount) setAccountFilter(r.settings.defaultAccount ? [r.settings.defaultAccount] : []);
      toast('Settings saved');
      dataChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  };
  const saveKey = async () => {
    try {
      await api('/market', { method: 'PUT', body: { finnhubKey: key } });
      toast(key ? 'Finnhub key saved. Live trades start streaming for US tickers.' : 'Finnhub key removed');
      setKey('');
      market.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const saveMarket = async (patch: { quoteInterval: number } | { extendedHours: boolean }, message: string) => {
    try {
      await api('/market', { method: 'PUT', body: patch });
      toast(message);
      market.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const changePassword = async () => {
    try {
      await api('/password', { method: 'PUT', body: pw });
      setPw({ current: '', next: '' });
      toast('Password changed');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const deleteAccount = async () => {
    const confirmName = prompt(`This deletes your login and all your data. Type your username (${user?.username}) to confirm.`);
    if (!confirmName) return;
    try {
      await api('/account', { method: 'DELETE', body: { confirm: confirmName } });
      signOut();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const pctField = (label: string, k: keyof UserSettings['xray']) => (
    <Field label={label}>
      <input
        className="input num"
        inputMode="decimal"
        value={+((s.xray[k] as number) * 100).toFixed(2)}
        onChange={(e) => setS({ ...s, xray: { ...s.xray, [k]: (Number(e.target.value) || 0) / 100 } })}
      />
    </Field>
  );
  const failed = (market.data?.sync ?? []).filter((x) => x.error);

  return (
    <div className="page" style={{ maxWidth: 860 }}>
      <PageHead title="Settings" tools={<button className="btn primary" onClick={() => save()} disabled={saving}>Save settings</button>} />

      <section className="section">
        <h2>Portfolio</h2>
        <div className="form-grid">
          <Field label="Base currency" hint="Totals, gains and returns are shown in this currency.">
            <select className="select" value={s.baseCurrency} onChange={(e) => setS({ ...s, baseCurrency: e.target.value })}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Time zone" hint="Decides which day a trade falls on and when “today” starts.">
            {zones ? (
              <select className="select" value={s.timeZone} onChange={(e) => setS({ ...s, timeZone: e.target.value })}>
                {zones.map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            ) : (
              <input className="input" value={s.timeZone} onChange={(e) => setS({ ...s, timeZone: e.target.value })} />
            )}
          </Field>
          <Field label="Cost basis for new accounts">
            <select className="select" value={s.defaultCostBasisMethod} onChange={(e) => setS({ ...s, defaultCostBasisMethod: e.target.value as UserSettings['defaultCostBasisMethod'] })}>
              {COST_BASIS_METHODS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
          {accounts.length > 0 && (
            <Field label="Default account" hint="The account filter starts on this account each time you open TradeLantern.">
              <select className="select" value={s.defaultAccount ?? ''} onChange={(e) => setS({ ...s, defaultAccount: e.target.value || null })}>
                <AccountOptions accounts={accounts} />
              </select>
            </Field>
          )}
          <Field label="Benchmarks" hint="Up to four Yahoo symbols, e.g. SPY, VT, QQQ.">
            <input className="input" value={s.benchmarks.join(', ')} onChange={(e) => setS({ ...s, benchmarks: e.target.value.split(/[\s,]+/).filter(Boolean) })} />
          </Field>
        </div>
      </section>

      <section className="section">
        <h2>Display</h2>
        <div className="form-grid">
          <Field label="Theme">
            <select className="select" value={s.theme} onChange={(e) => setS({ ...s, theme: e.target.value as UserSettings['theme'] })}>
              <option value="system">Match my device</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </Field>
          <Field label="Number format">
            <select className="select" value={s.locale} onChange={(e) => setS({ ...s, locale: e.target.value })}>
              <option value="en-US">1,234.56 (US)</option>
              <option value="en-GB">1,234.56 (UK)</option>
              <option value="de-DE">1.234,56 (Germany)</option>
              <option value="fr-FR">1 234,56 (France)</option>
              <option value="de-CH">1’234.56 (Switzerland)</option>
              <option value="en-IN">1,23,456.78 (India)</option>
              <option value="ja-JP">1,234.56 (Japan)</option>
            </select>
          </Field>
          <label className="check span-2">
            <input type="checkbox" checked={s.showTickerTape} onChange={(e) => setS({ ...s, showTickerTape: e.target.checked })} />
            Show the ticker tape
          </label>
          <Field label="Ticker tape speed">
            <select className="select" value={s.tickerSpeed} disabled={!s.showTickerTape} onChange={(e) => setS({ ...s, tickerSpeed: e.target.value as UserSettings['tickerSpeed'] })}>
              <option value="slow">Slow</option>
              <option value="medium">Medium</option>
              <option value="fast">Fast</option>
            </select>
          </Field>
          <Field label="Ticker tape symbols" className="span-2" hint="Indices and anything else, as Yahoo symbols. Your holdings and watchlist follow them.">
            <input className="input" value={s.tickerTape.join(', ')} onChange={(e) => setS({ ...s, tickerTape: e.target.value.split(/[\s,]+/).filter(Boolean) })} />
          </Field>
        </div>
      </section>

      <section className="section">
        <h2>X-ray limits</h2>
        <div className="form-grid">
          {pctField('Largest holding, max %', 'maxHoldingPct')}
          {pctField('Top five holdings, max %', 'maxTop5Pct')}
          {pctField('Largest sector, max %', 'maxSectorPct')}
          {pctField('Largest country, max %', 'maxCountryPct')}
          {pctField('Largest account, max %', 'maxAccountPct')}
          {pctField('Largest currency, max %', 'maxCurrencyPct')}
          {pctField('Fees, max % of purchases', 'maxFeeRatioPct')}
          {pctField('Cash, max %', 'maxCashPct')}
          {pctField('Drift from target, max points', 'maxDriftPct')}
          <Field label="Monthly expenses" hint="For the emergency-fund check. 0 turns it off.">
            <input className="input num" inputMode="decimal" value={s.monthlyExpenses} onChange={(e) => setS({ ...s, monthlyExpenses: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Emergency fund, months">
            <input className="input num" inputMode="numeric" value={s.emergencyFundMonths} onChange={(e) => setS({ ...s, emergencyFundMonths: Number(e.target.value) || 0 })} />
          </Field>
        </div>
      </section>

      <section className="section">
        <h2>Market data</h2>
        <p className="muted">
          Prices, history, splits, dividends, profiles and news come from Yahoo Finance with no key. A free{' '}
          <a href="https://finnhub.io/register" target="_blank" rel="noreferrer">
            Finnhub key
          </a>{' '}
          adds live trade-by-trade prices for US tickers, company news and SEC insider filings (60 calls a minute).
        </p>
        {market.data && (
          <>
            <p className="small">
              Finnhub: <b>{market.data.finnhubConfigured ? (market.data.finnhubFromEnv ? 'set by FINNHUB_API_KEY' : 'connected') : 'not set'}</b>. Live stream:{' '}
              <b>{market.data.live.streaming ? 'on' : 'off'}</b>, {market.data.live.symbols} symbols.
              {market.data.mock && ' Running against the offline mock API.'}
            </p>
            {market.data.isAdmin && !market.data.finnhubFromEnv && (
              <div className="row">
                <input className="input" style={{ width: 320 }} type="password" autoComplete="off" placeholder={market.data.finnhubConfigured ? 'Paste a new key to replace it' : 'Finnhub API key'} value={key} onChange={(e) => setKey(e.target.value)} aria-label="Finnhub API key" />
                <button className="btn" onClick={saveKey} disabled={!key}>
                  Save key
                </button>
                {market.data.finnhubConfigured && (
                  <button className="btn ghost" onClick={() => { setKey(''); api('/market', { method: 'PUT', body: { finnhubKey: '' } }).then(() => market.reload()); }}>
                    Remove
                  </button>
                )}
              </div>
            )}
            <label className="row">
              <input
                type="checkbox"
                checked={market.data.extendedHours}
                disabled={!market.data.isAdmin}
                onChange={(e) => saveMarket({ extendedHours: e.target.checked }, `Pre-market and after-hours prices ${e.target.checked ? 'on' : 'off'}`)}
              />
              Pre-market and after-hours prices
            </label>
            <p className="small muted">
              Gets US prices from CNBC’s website, including trades before 9:30 am and after 4 pm Eastern. It needs no key, and one request covers up to 50 tickers. CNBC sees your
              tickers, but not your shares or accounts. This is not an official service and could stop working; Finnhub and Yahoo then take over.
            </p>
            {market.data.extendedHoursError && (
              <Notice kind="warn">CNBC is not answering, so prices come from Finnhub and Yahoo for now. {market.data.extendedHoursError}</Notice>
            )}
            <Field
              label="Check prices every"
              hint="How often the app asks for new prices while it is open. Shorter is fresher but uses more of Finnhub’s free limit of 60 requests a minute. Past that limit, Finnhub refuses requests and prices can go stale. Each ticker you hold or watch is one request; ones you have sold are checked every 15 minutes."
            >
              <select value={market.data.quoteInterval} disabled={!market.data.isAdmin} onChange={(e) => saveMarket({ quoteInterval: Number(e.target.value) }, 'Price check interval saved')}>
                {[...new Set([15, 30, 60, 90, 120, 300, 900, market.data.quoteInterval])]
                  .sort((a, b) => a - b)
                  .map((n) => (
                    <option key={n} value={n}>
                      {n < 60 ? `${n} seconds` : n % 60 ? `${n / 60} minutes` : `${n / 60} minute${n === 60 ? '' : 's'}`}
                    </option>
                  ))}
              </select>
            </Field>
            {market.data.finnhubConfigured && !market.data.extendedHours && (
              <p className="small">
                {market.data.finnhubSymbols} tickers at this setting is about <b>{perMinute} requests a minute</b>
                {perMinute > 60 ? ', over the free limit of 60. Choose a longer interval.' : ', within the free limit of 60.'}
              </p>
            )}
            {failed.length > 0 && (
              <Notice kind="warn">
                Price history failed for {failed.map((f) => f.symbol).join(', ')}. {failed[0].error}
              </Notice>
            )}
            <p className="small faint">
              {market.data.sync.length} symbols tracked
              {market.data.sync.length ? `, last updated ${ago(Math.max(...market.data.sync.map((x) => x.synced_at || 0)))}` : ''}.
            </p>
          </>
        )}
      </section>

      <InstallApp />

      <section className="section">
        <h2>Your data</h2>
        <p className="muted">Export one account or all of them in Ghostfolio’s format, download CSV files, or import more activities.</p>
        <Link className="btn" href="/import">
          Import & export
        </Link>
      </section>

      {user?.isAdmin && <Backups />}

      <section className="section">
        <h2>Your login</h2>
        <div className="row form-row">
          <Field label="Current password">
            <input className="input" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <Field label="New password">
            <input className="input" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </Field>
          <button className="btn" onClick={changePassword} disabled={pw.next.length < 8}>
            Change password
          </button>
        </div>
        <div>
          <button className="btn danger" onClick={deleteAccount}>
            Delete my account and data
          </button>
        </div>
      </section>

      <p className="small faint">TradeLantern {VERSION}</p>
    </div>
  );
}

const HTTPS_DOCS = 'https://github.com/itsmebhavin/TradeLantern/blob/main/docs/installing.md#installing-it-as-an-app';

function InstallApp() {
  const offer = useInstallOffer();
  return (
    <section className="section">
      <h2>Install as an app</h2>
      {isInstalled() ? (
        <p className="muted">TradeLantern is installed on this device.</p>
      ) : !window.isSecureContext ? (
        <Notice>
          Browsers only install apps from https addresses, and this one is plain http. To install TradeLantern, open it through HTTPS, for example with Tailscale or a reverse proxy.{' '}
          <a href={HTTPS_DOCS} target="_blank" rel="noreferrer">
            How to set it up
          </a>
        </Notice>
      ) : offer ? (
        <>
          <p className="muted">Open TradeLantern in its own window, with an icon in your dock, taskbar or home screen.</p>
          <div>
            <button className="btn" onClick={install}>
              Install TradeLantern
            </button>
          </div>
        </>
      ) : (
        <p className="muted">
          Use your browser’s menu. Edge: <b>Apps</b> &gt; <b>Install TradeLantern</b>. Chrome: <b>Cast, save and share</b> &gt; <b>Install page as app</b>. Safari on a Mac:{' '}
          <b>File</b> &gt; <b>Add to Dock</b>. iPhone or iPad: <b>Share</b> &gt; <b>Add to Home Screen</b>.
        </p>
      )}
    </section>
  );
}
