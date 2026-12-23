import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { get, run, setAppSetting } from '../db';
import { backUp, backupPath, backupSettings, backupStatus, saveBackupSettings } from '../backup';
import { encrypt, hashPassword, verifyPassword } from '../crypto';
import { publicUser, requireAdmin, SESSION_COOKIE, type AppEnv } from '../auth';
import { mergeSettings, type UserSettings } from '../../shared/settings';
import { BACKUP_SCHEDULES, MAX_BACKUPS } from '../../shared/backup';
import { env } from '../env';
import { cnbc, expireQuotes, extendedHours, finnhub, finnhubKey } from '../market';
import { finnhubSymbolCount, liveStatus, quoteInterval, restartPolling } from '../live';
import { scheduleSync, syncStatus } from '../prices';
import { bad, jsonBody } from './util';
import { deleteCookie } from 'hono/cookie';

const backupBody = z.object({
  schedule: z.enum(BACKUP_SCHEDULES.map((s) => s.id)),
  keep: z.number().int().min(1, 'Keep at least one backup').max(MAX_BACKUPS, `Keep at most ${MAX_BACKUPS} backups`)
});

export const settingsRoutes = new Hono<AppEnv>()
  .get('/me', (c) => c.json({ user: publicUser(c.get('user')) }))
  .put('/settings', async (c) => {
    const u = c.get('user');
    const patch = (await jsonBody(c)) as Partial<UserSettings>;
    const next = mergeSettings({ ...u.settings, ...patch, fire: { ...u.settings.fire, ...(patch.fire ?? {}) }, xray: { ...u.settings.xray, ...(patch.xray ?? {}) } });
    if (!/^[A-Z]{3}$/.test(next.baseCurrency)) return bad(c, 'Base currency must be a 3-letter code');
    try {
      new Intl.DateTimeFormat('en', { timeZone: next.timeZone });
    } catch {
      return bad(c, 'Unknown time zone');
    }
    if (!['slow', 'medium', 'fast'].includes(next.tickerSpeed)) return bad(c, 'Unknown ticker speed');
    next.defaultAccount = next.defaultAccount || null;
    if (next.defaultAccount && !get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', next.defaultAccount, u.id)) return bad(c, 'Unknown account');
    if (patch.targets) {
      const t: Record<string, number> = {};
      for (const [k, v] of Object.entries(patch.targets)) if (Number(v) > 0 && Number(v) <= 1) t[k] = Number(v);
      if (Object.values(t).reduce((a, b) => a + b, 0) > 1.0001) return bad(c, 'Targets add up to more than 100%');
      next.targets = t;
    }
    next.benchmarks = next.benchmarks.map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 4);
    next.tickerTape = next.tickerTape.map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 30);
    run('UPDATE users SET settings = ?, data_version = data_version + 1 WHERE id = ?', JSON.stringify(next), u.id);
    if (patch.baseCurrency || patch.benchmarks) scheduleSync();
    return c.json({ settings: next });
  })
  .put('/password', async (c) => {
    const u = c.get('user');
    const b = await jsonBody(c);
    const r = get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', u.id)!;
    if (r.password_hash !== '!' && !(await verifyPassword(String(b.current ?? ''), r.password_hash))) return bad(c, 'Current password is wrong', 403);
    if (String(b.next ?? '').length < 8) return bad(c, 'Use at least 8 characters');
    run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(String(b.next)), u.id);
    return c.json({ ok: true });
  })
  .delete('/account', async (c) => {
    const u = c.get('user');
    const b = await jsonBody(c);
    if (b.confirm !== u.username) return bad(c, 'Type your username to confirm');
    run('DELETE FROM users WHERE id = ?', u.id);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  })
  .get('/market', (c) => {
    const u = c.get('user');
    return c.json({
      finnhubConfigured: !!finnhubKey(),
      finnhubFromEnv: !!env.finnhubKey,
      quoteInterval: quoteInterval(),
      extendedHours: extendedHours(),
      extendedHoursError: extendedHours() ? cnbc.cnbcError() : null,
      finnhubSymbols: finnhubSymbolCount(u.id, u.settings),
      live: liveStatus(),
      sync: syncStatus(),
      mock: env.mock,
      isAdmin: c.get('user').isAdmin
    });
  })
  .put('/market', requireAdmin, async (c) => {
    const b = await jsonBody(c);
    if (typeof b.finnhubKey === 'string') {
      const key = b.finnhubKey.trim();
      if (!key) setAppSetting('finnhubKey', null);
      else {
        if (!(await finnhub.checkKey(key))) return bad(c, 'Finnhub refused that key');
        setAppSetting('finnhubKey', encrypt(key));
      }
    }
    if (b.quoteInterval !== undefined) {
      const n = Number(b.quoteInterval);
      if (!Number.isInteger(n) || n < 10 || n > 3600) return bad(c, 'Choose between 10 and 3600 seconds');
      setAppSetting('quoteInterval', n);
      restartPolling();
    }
    if (typeof b.extendedHours === 'boolean') {
      setAppSetting('extendedHours', b.extendedHours);
      expireQuotes();
      restartPolling();
    }
    return c.json({ ok: true, finnhubConfigured: !!finnhubKey() });
  })
  .get('/backup', requireAdmin, (c) => c.json(backupStatus()))
  .put('/backup', requireAdmin, async (c) => {
    const b = backupBody.safeParse({ ...backupSettings(), ...(await jsonBody(c)) });
    if (!b.success) return bad(c, b.error.issues[0].message);
    saveBackupSettings(b.data);
    return c.json(backupStatus());
  })
  .post('/backup', requireAdmin, (c) => {
    try {
      backUp();
    } catch (e) {
      return bad(c, `The backup failed. ${(e as Error).message}`);
    }
    return c.json(backupStatus());
  })
  .get('/backup/latest', requireAdmin, (c) => {
    const [newest] = backupStatus().backups;
    if (!newest) return bad(c, 'No backups yet', 404);
    return c.body(readFileSync(backupPath(newest.name)), 200, {
      'Content-Type': 'application/vnd.sqlite3',
      'Content-Disposition': `attachment; filename="${newest.name}"`,
      'Cache-Control': 'no-store'
    });
  });
