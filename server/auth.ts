import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { Hono } from 'hono';
import { z } from 'zod';
import { all, get, run } from './db';
import { env } from './env';
import { allowLogin, loginSucceeded } from './loginLimit';
import { hashPassword, newId, randomToken, sha256, verifyPassword } from './crypto';
import { mergeSettings, type UserSettings } from '../shared/settings';

export const SESSION_COOKIE = 'll_session';
const SESSION_DAYS = 30;

export interface AuthUser {
  id: string;
  username: string;
  isAdmin: boolean;
  settings: UserSettings;
  dataVersion: number;
}

export type AppEnv = { Variables: { user: AuthUser } };

function loadUser(id: string): AuthUser | null {
  const r = get('SELECT id, username, is_admin, settings, data_version FROM users WHERE id = ?', id);
  if (!r) return null;
  return {
    id: r.id,
    username: r.username,
    isAdmin: !!r.is_admin,
    settings: mergeSettings(JSON.parse(r.settings || '{}')),
    dataVersion: r.data_version
  };
}

export function userCount(): number {
  return (get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0) as number;
}

function isSecure(c: Context): boolean {
  if (env.secureCookies !== null) return env.secureCookies;
  return c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:';
}

function startSession(c: Context, userId: string) {
  const token = randomToken();
  run('INSERT INTO sessions(id, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), userId, Date.now() + SESSION_DAYS * 86_400_000);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecure(c),
    path: '/',
    maxAge: SESSION_DAYS * 86_400
  });
}

async function createUser(username: string, password: string | null, settings: Partial<UserSettings> = {}) {
  const id = newId();
  const isAdmin = userCount() === 0 ? 1 : 0;
  const hash = password ? await hashPassword(password) : '!';
  run(
    'INSERT INTO users(id, username, password_hash, is_admin, settings, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    username,
    hash,
    isAdmin,
    JSON.stringify(settings),
    new Date().toISOString()
  );
  return id;
}

/** Who is really connected. X-Forwarded-For is not used: anyone connecting directly could make it up. */
const clientAddress = (c: Context) => getConnInfo(c).remote.address ?? 'unknown';

const credentials = z.object({
  username: z.string().trim().min(2).max(64).regex(/^[\w.@+-]+$/, 'Letters, numbers and . @ + - _ only'),
  password: z.string().min(8, 'Use at least 8 characters').max(200),
  timeZone: z.string().optional(),
  baseCurrency: z.string().length(3).optional()
});

export const authRoutes = new Hono<AppEnv>()
  .get('/status', (c) => {
    const n = userCount();
    return c.json({ hasUsers: n > 0, signupOpen: n === 0 || env.allowSignup, proxyAuth: !!env.authProxyHeader });
  })
  .post('/signup', async (c) => {
    if (userCount() > 0 && !env.allowSignup) return c.json({ error: 'Sign-up is closed. Ask the admin to set ALLOW_SIGNUP=true.' }, 403);
    const body = credentials.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'Invalid input' }, 400);
    if (get('SELECT 1 FROM users WHERE username = ?', body.data.username)) return c.json({ error: 'That username is taken.' }, 409);
    const settings: Partial<UserSettings> = {};
    if (body.data.timeZone) settings.timeZone = body.data.timeZone;
    if (body.data.baseCurrency) settings.baseCurrency = body.data.baseCurrency.toUpperCase();
    const id = await createUser(body.data.username, body.data.password, settings);
    startSession(c, id);
    return c.json({ user: publicUser(loadUser(id)!) });
  })
  .post('/login', async (c) => {
    const body: any = await c.req.json().catch(() => ({}));
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    const address = clientAddress(c);
    if (!allowLogin(address, username)) return c.json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429);
    const r = get<{ id: string; password_hash: string }>('SELECT id, password_hash FROM users WHERE username = ?', username);
    if (!r || !(await verifyPassword(password, r.password_hash))) return c.json({ error: 'Wrong username or password.' }, 401);
    loginSucceeded(address, username);
    startSession(c, r.id);
    return c.json({ user: publicUser(loadUser(r.id)!) });
  })
  .post('/logout', (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) run('DELETE FROM sessions WHERE id = ?', sha256(token));
    // Only our own cookie is removed; other cookies on the domain (e.g. an auth proxy's) are left alone.
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

export function publicUser(u: AuthUser) {
  return { id: u.id, username: u.username, isAdmin: u.isAdmin, settings: u.settings };
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  let user: AuthUser | null = null;
  if (env.authProxyHeader) {
    const name = c.req.header(env.authProxyHeader)?.trim();
    if (name) {
      const r = get<{ id: string }>('SELECT id FROM users WHERE username = ?', name);
      user = loadUser(r?.id ?? (await createUser(name, null)));
    }
  }
  if (!user) {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) {
      const s = get<{ user_id: string; expires_at: number }>('SELECT user_id, expires_at FROM sessions WHERE id = ?', sha256(token));
      if (s && s.expires_at > Date.now()) user = loadUser(s.user_id);
    }
  }
  if (!user) return c.json({ error: 'Not signed in' }, 401);
  c.set('user', user);
  await next();
};

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')?.isAdmin) return c.json({ error: 'Admins only' }, 403);
  await next();
};

export function purgeSessions() {
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
}

export function allUsers() {
  return all<{ id: string; settings: string }>('SELECT id, settings FROM users').map((u) => ({
    id: u.id,
    settings: mergeSettings(JSON.parse(u.settings || '{}'))
  }));
}
