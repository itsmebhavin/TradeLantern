import { chmodSync, chownSync, mkdirSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

const dataDir = resolve(process.env.DATA_DIR || './data');
process.umask(0o077); // new files are readable only by the app's own user
mkdirSync(dataDir, { recursive: true });
dropPrivileges(dataDir);
keepPrivate(dataDir);

/** The folder holds financial data, password hashes and the encryption key, so no other user may open it. */
function keepPrivate(dir: string) {
  try {
    chmodSync(dir, 0o700);
  } catch {
    console.warn(`[tradelantern] could not restrict access to ${dir}`);
  }
}

/**
 * In Docker the container starts as root so it can take ownership of a mounted data folder
 * (CasaOS and Portainer usually create it as root), then runs as RUN_AS (the image sets "node").
 */
function dropPrivileges(dir: string) {
  const user = process.env.RUN_AS;
  if (!user || typeof process.getuid !== 'function' || process.getuid() !== 0) return;
  let uid: number;
  let gid: number;
  try {
    uid = Number(execFileSync('id', ['-u', user]).toString().trim());
    gid = Number(execFileSync('id', ['-g', user]).toString().trim());
  } catch {
    console.warn(`[tradelantern] user ${user} not found; running as root`);
    return;
  }
  const own = (p: string) => {
    try {
      chownSync(p, uid, gid);
    } catch {
      /* read-only file systems etc. */
    }
  };
  own(dir);
  for (const f of readdirSync(dir)) own(join(dir, f));
  process.setgid!(gid);
  process.setuid!(uid);
}

const mock = process.env.MOCK_API?.replace(/\/$/, '') || '';

export const env = {
  port: Number(process.env.PORT || 8080),
  /** Only this machine by default. Set to 0.0.0.0 to accept connections from the network (the Docker image does). */
  host: process.env.HOST || '127.0.0.1',
  dataDir,
  dbPath: resolve(dataDir, 'tradelantern.db'),
  isProd: process.env.NODE_ENV === 'production',
  /** Set to "true" to let anyone create an account after the first one. */
  allowSignup: bool(process.env.ALLOW_SIGNUP, false),
  /** Trust a header set by a reverse proxy (Authelia, Authentik, oauth2-proxy) as the username. */
  authProxyHeader: process.env.AUTH_PROXY_HEADER?.toLowerCase() || '',
  /** Seconds between price checks while someone has the app open, until one is chosen in Settings. */
  quoteInterval: Math.max(10, Number(process.env.QUOTE_INTERVAL) || 60),
  /** Hours between full price-history syncs. */
  syncHours: Math.max(1, Number(process.env.SYNC_HOURS || 4)),
  finnhubKey: process.env.FINNHUB_API_KEY || '',
  secureCookies: process.env.SECURE_COOKIES ? bool(process.env.SECURE_COOKIES, false) : null,
  urls: {
    yahoo1: mock ? `${mock}/yahoo` : 'https://query1.finance.yahoo.com',
    yahoo2: mock ? `${mock}/yahoo` : 'https://query2.finance.yahoo.com',
    yahooCookie: mock ? `${mock}/yahoo-fc` : 'https://fc.yahoo.com',
    cnbc: mock ? `${mock}/cnbc` : 'https://quote.cnbc.com',
    finnhub: mock ? `${mock}/finnhub/api/v1` : 'https://finnhub.io/api/v1',
    finnhubWs: mock ? mock.replace(/^http/, 'ws') + '/finnhub-ws' : 'wss://ws.finnhub.io'
  },
  mock: Boolean(mock)
};
