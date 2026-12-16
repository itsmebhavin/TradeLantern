// Scheduled copies of the database, kept in DATA_DIR/backups. SQLite writes a complete copy while
// the app keeps running; copying the database file by hand can miss its newest changes.

import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { BACKUP_SCHEDULES, DEFAULT_BACKUP, type BackupSettings, type BackupStatus } from '../shared/backup';
import { appSetting, run, setAppSetting } from './db';
import { env } from './env';

const folder = resolve(env.dataDir, 'backups');
/** Only files named like this are listed or deleted, so anything else in the folder is safe. */
const NAME = /^tradelantern-\d{4}-\d{2}-\d{2}-\d{6}\.db$/;
const DAY = 86_400_000;

export const backupPath = (name: string) => resolve(folder, name);
export const backupSettings = (): BackupSettings => ({ ...DEFAULT_BACKUP, ...appSetting<Partial<BackupSettings>>('backup', {}) });
export const backupError = () => appSetting<string | null>('backupError', null);

function listBackups(): BackupStatus['backups'] {
  mkdirSync(folder, { recursive: true });
  return readdirSync(folder)
    .filter((name) => NAME.test(name))
    .sort()
    .reverse()
    .map((name) => {
      const { size, mtime } = statSync(backupPath(name));
      return { name, size, createdAt: mtime.toISOString() };
    });
}

export function backupStatus(): BackupStatus {
  return { ...backupSettings(), backups: listBackups(), error: backupError() };
}

function deleteOld(keep: number) {
  for (const { name } of listBackups().slice(keep)) rmSync(backupPath(name));
}

export function saveBackupSettings(next: BackupSettings) {
  setAppSetting('backup', next);
  deleteOld(next.keep);
}

function fileName(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `tradelantern-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.db`;
}

function check(path: string) {
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    const { integrity_check } = copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    if (integrity_check !== 'ok') throw new Error(`The copy is damaged: ${integrity_check}`);
  } finally {
    copy.close();
  }
}

/** Makes a backup now. Older ones are deleted only after the new one has been checked. */
export function backUp(now = new Date()) {
  const path = backupPath(fileName(now));
  const partial = `${path}.partial`;
  try {
    mkdirSync(folder, { recursive: true });
    rmSync(partial, { force: true });
    run('VACUUM INTO ?', partial);
    check(partial);
    renameSync(partial, path);
    deleteOld(backupSettings().keep);
    setAppSetting('backupError', null);
  } catch (e) {
    rmSync(partial, { force: true });
    setAppSetting('backupError', (e as Error).message);
    throw e;
  }
}

/** Backs up if the newest backup is older than the schedule allows, so time spent switched off is caught up. */
export function backUpIfDue(now = new Date()): boolean {
  const days = BACKUP_SCHEDULES.find((s) => s.id === backupSettings().schedule)?.days;
  if (!days) return false;
  const [newest] = listBackups();
  if (newest && now.getTime() - Date.parse(newest.createdAt) < days * DAY) return false;
  backUp(now);
  return true;
}
