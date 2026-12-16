import { mkdtempSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';

const DAY = 86_400_000;
let dir: string;
let db: typeof import('../server/db');
let backup: typeof import('../server/backup');
const files = () => readdirSync(join(dir, 'backups')).sort();

/** Makes a backup as if it were `days` ago. */
function backUpDaysAgo(days: number) {
  const at = new Date(Date.now() - days * DAY);
  backup.backUp(at);
  const [newest] = files().filter((f) => f.startsWith('tradelantern-')).slice(-1);
  utimesSync(join(dir, 'backups', newest), at, at);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tl-'));
  process.env.DATA_DIR = dir;
  vi.resetModules();
  db = await import('../server/db');
  backup = await import('../server/backup');
});

it('saves a complete, private copy while the database is open', () => {
  db.run("INSERT INTO users(id, username, password_hash, created_at) VALUES ('u1', 'someone', '', '')");
  backup.backUp();
  const path = join(dir, 'backups', files()[0]);
  const copy = new DatabaseSync(path, { readOnly: true });
  expect(copy.prepare('SELECT username FROM users').get()).toMatchObject({ username: 'someone' });
  copy.close();
  expect(statSync(path).mode & 0o077).toBe(0);
});

it('runs weekly by default, and straight away when one was missed', () => {
  expect(backup.backUpIfDue()).toBe(true);
  expect(backup.backUpIfDue()).toBe(false);
  expect(backup.backUpIfDue(new Date(Date.now() + 8 * DAY))).toBe(true);
});

it('does nothing when switched off', () => {
  backup.saveBackupSettings({ schedule: 'off', keep: 3 });
  expect(backup.backUpIfDue()).toBe(false);
});

it('keeps the newest three and never touches other files', () => {
  backup.backUp();
  writeFileSync(join(dir, 'backups', 'mine.db'), '');
  for (const days of [40, 30, 20, 10]) backUpDaysAgo(days);
  expect(files()).toHaveLength(4);
  expect(files()).toContain('mine.db');
  backup.saveBackupSettings({ schedule: 'weekly', keep: 1 });
  expect(backup.backupStatus().backups).toHaveLength(1);
});

it('reports a failure and keeps the backups it has', () => {
  backup.backUp();
  const before = files();
  const broken = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementationOnce(() => {
    throw new Error('disk full');
  });
  expect(() => backup.backUp(new Date(Date.now() + DAY))).toThrow('disk full');
  broken.mockRestore();
  expect(files()).toEqual(before);
  expect(backup.backupError()).toBe('disk full');
});
