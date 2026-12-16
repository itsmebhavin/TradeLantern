import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Route, Switch } from 'wouter';
import { api } from './lib/api';
import { applyTheme, setState, startStream, useStore, type User } from './lib/store';
import { Brand, Shell } from './components/Layout';
import { Field, Loading, Notice, Toasts } from './components/ui';
import { CURRENCIES } from '../shared/settings';
import Overview from './pages/Overview';

// The overview loads with the app; other pages load when first opened.
const Holdings = lazy(() => import('./pages/Holdings'));
const Activities = lazy(() => import('./pages/Activities'));
const Accounts = lazy(() => import('./pages/Accounts'));
const Asset = lazy(() => import('./pages/Asset'));
const Performance = lazy(() => import('./pages/Performance'));
const Allocation = lazy(() => import('./pages/Allocation'));
const Income = lazy(() => import('./pages/Income'));
const Taxes = lazy(() => import('./pages/Taxes'));
const Markets = lazy(() => import('./pages/Markets'));
const Calendar = lazy(() => import('./pages/Calendar'));
const News = lazy(() => import('./pages/News'));
const Fire = lazy(() => import('./pages/Fire'));
const ImportPage = lazy(() => import('./pages/Import'));
const Health = lazy(() => import('./pages/Health'));
const Settings = lazy(() => import('./pages/Settings'));

export function App() {
  const session = useStore((s) => s.session);
  useEffect(() => {
    api<{ user: User }>('/me')
      .then((r) => {
        applyTheme(r.user.settings.theme);
        setState({ session: 'in', user: r.user });
      })
      .catch(() => setState({ session: 'out', user: null }));
  }, []);
  useEffect(() => {
    if (session === 'in') startStream();
  }, [session]);

  if (session === 'loading') return <div className="auth" aria-busy="true" />;
  if (session === 'out') return <Auth />;
  return (
    <>
      <Shell>
        <Suspense fallback={<Loading rows={6} />}>
          <Switch>
            <Route path="/" component={Overview} />
            <Route path="/holdings" component={Holdings} />
            <Route path="/activities" component={Activities} />
            <Route path="/accounts" component={Accounts} />
            <Route path="/asset/:ds/:symbol" component={Asset} />
            <Route path="/performance" component={Performance} />
            <Route path="/allocation" component={Allocation} />
            <Route path="/income" component={Income} />
            <Route path="/taxes" component={Taxes} />
            <Route path="/markets" component={Markets} />
            <Route path="/calendar" component={Calendar} />
            <Route path="/news" component={News} />
            <Route path="/fire" component={Fire} />
            <Route path="/import" component={ImportPage} />
            <Route path="/health" component={Health} />
            <Route path="/settings" component={Settings} />
            <Route>
              <p>This page does not exist.</p>
            </Route>
          </Switch>
        </Suspense>
      </Shell>
      <Toasts />
    </>
  );
}

function Auth() {
  const [status, setStatus] = useState<{ hasUsers: boolean; signupOpen: boolean } | null>(null);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ hasUsers: boolean; signupOpen: boolean }>('/auth/status').then((s) => {
      setStatus(s);
      if (!s.hasUsers) setMode('signup');
    });
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body =
        mode === 'signup'
          ? { username, password, baseCurrency: currency, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
          : { username, password };
      const r = await api<{ user: User }>(`/auth/${mode}`, { body });
      applyTheme(r.user.settings.theme);
      setState({ session: 'in', user: r.user });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const first = status && !status.hasUsers;
  return (
    <div className="auth">
      <div className="tape" aria-hidden="true" />
      <div className="auth-body">
        <form className="auth-card" onSubmit={submit}>
          <Brand />
          <h1>{first ? 'Set up your ledger' : mode === 'login' ? 'Log in' : 'Create an account'}</h1>
          {first && <p className="muted">You are the first person here, so this account will be the admin.</p>}
          {error && <Notice kind="error">{error}</Notice>}
          <Field label="Username">
            <input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required minLength={2} />
          </Field>
          <Field label="Password" hint={mode === 'signup' ? 'At least 8 characters.' : undefined}>
            <input
              className="input"
              type="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === 'signup' ? 8 : 1}
            />
          </Field>
          {mode === 'signup' && (
            <Field label="Base currency" hint="Totals and returns are shown in this currency. You can change it later.">
              <select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
          )}
          <button className="btn primary" disabled={busy} type="submit" style={{ padding: '0.6rem' }}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
          {status?.hasUsers && status.signupOpen && (
            <button type="button" className="btn ghost" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
              {mode === 'login' ? 'Create an account instead' : 'I already have an account'}
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
