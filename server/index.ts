import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../shared/version';
import { env } from './env';
import { backUpIfDue } from './backup';
import { cachePurge } from './db';
import { authRoutes, purgeSessions, requireUser, type AppEnv } from './auth';
import { accountRoutes } from './routes/accounts';
import { activityRoutes } from './routes/activities';
import { marketRoutes } from './routes/market';
import { portfolioRoutes } from './routes/portfolio';
import { settingsRoutes } from './routes/settings';
import { transferRoutes } from './routes/transfer';
import { washSaleRoutes } from './routes/washSales';
import { syncPrices } from './prices';
import { UpstreamError } from './market/http';
import { refreshProfiles, restoreQuotes } from './market';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  c.header('X-Frame-Options', 'DENY');
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  if (c.req.header('x-forwarded-proto') === 'https') c.header('Strict-Transport-Security', 'max-age=15552000');
});

app.get('/api/health', (c) => c.json({ ok: true }));
app.route('/api/auth', authRoutes);

const api = new Hono<AppEnv>();
api.use('*', requireUser);
api.route('/', settingsRoutes);
api.route('/accounts', accountRoutes);
api.route('/activities', activityRoutes);
api.route('/market', marketRoutes);
api.route('/portfolio', portfolioRoutes);
api.route('/wash-sales', washSaleRoutes);
api.route('/', transferRoutes);
app.route('/api', api);

app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'Not found' }, 404) : c.text('Not found', 404)));
app.onError((err, c) => {
  if (err instanceof UpstreamError) return c.json({ error: err.message }, 502);
  console.error('[tradelantern]', err);
  return c.json({ error: 'Something went wrong on the server.' }, 500);
});

// Production: serve the built UI.
const here = dirname(fileURLToPath(import.meta.url));
const clientDir = [resolve(here, 'client'), resolve(here, '../dist/client')].find((d) => existsSync(resolve(d, 'index.html')));
if (clientDir) {
  const indexHtml = readFileSync(resolve(clientDir, 'index.html'), 'utf8');
  app.use(
    '/assets/*',
    serveStatic({
      root: clientDir,
      rewriteRequestPath: (p) => p,
      onFound: (_p, c) => {
        c.header('Cache-Control', 'public, max-age=31536000, immutable');
      }
    })
  );
  app.use('*', serveStatic({ root: clientDir }));
  app.get('*', (c) => c.html(indexHtml));
}

restoreQuotes();
serve({ fetch: app.fetch, port: env.port, hostname: env.host }, (info) => {
  const host = info.address === '127.0.0.1' ? 'localhost' : info.address;
  console.log(`[tradelantern] version ${VERSION} listening on http://${host}:${info.port}${env.mock ? ' (mock market data)' : ''}`);
});

// Background jobs.
const runSync = () =>
  refreshProfiles()
    .catch(() => 0)
    .then(() => syncPrices())
    .then((r) => {
      if (r.synced || r.failed.length) console.log(`[tradelantern] prices: ${r.synced} synced, ${r.failed.length} failed`);
    })
    .catch((e) => console.error('[tradelantern] price sync failed', e));
const runBackup = () => {
  try {
    if (backUpIfDue()) console.log('[tradelantern] backup saved');
  } catch (e) {
    console.error('[tradelantern] backup failed', e);
  }
};
setTimeout(runBackup, 10_000);
setInterval(runBackup, 3_600_000);
setTimeout(runSync, 3_000);
setInterval(runSync, env.syncHours * 3_600_000);
setInterval(() => {
  purgeSessions();
  cachePurge();
}, 6 * 3_600_000);

export default app;
