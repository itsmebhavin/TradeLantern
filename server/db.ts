import { DatabaseSync } from 'node:sqlite';
import { env } from './env';

export type Row = Record<string, any>;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    settings TEXT NOT NULL DEFAULT '{}',
    data_version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE platforms (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT
  );
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    currency TEXT NOT NULL,
    platform_id TEXT REFERENCES platforms(id) ON DELETE SET NULL,
    cost_basis_method TEXT NOT NULL DEFAULT 'FIFO',
    cash_mode TEXT NOT NULL DEFAULT 'BALANCES',
    is_excluded INTEGER NOT NULL DEFAULT 0,
    comment TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX accounts_user ON accounts(user_id);
  CREATE TABLE account_balances (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    value REAL NOT NULL,
    comment TEXT,
    UNIQUE(account_id, date)
  );
  CREATE TABLE tags (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    UNIQUE(user_id, name)
  );
  CREATE TABLE assets (
    data_source TEXT NOT NULL,
    symbol TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    name TEXT,
    currency TEXT NOT NULL,
    asset_class TEXT,
    asset_sub_class TEXT,
    sector TEXT,
    industry TEXT,
    country TEXT,
    sectors TEXT,
    countries TEXT,
    top_holdings TEXT,
    exchange TEXT,
    isin TEXT,
    url TEXT,
    comment TEXT,
    overrides TEXT NOT NULL DEFAULT '{}',
    profile_updated_at TEXT,
    PRIMARY KEY (data_source, symbol)
  );
  CREATE TABLE activities (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    data_source TEXT,
    symbol TEXT,
    date TEXT NOT NULL,
    time TEXT,
    quantity REAL NOT NULL DEFAULT 0,
    unit_price REAL NOT NULL DEFAULT 0,
    fee REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL,
    fx_rate REAL,
    comment TEXT,
    lot_selection TEXT,
    is_draft INTEGER NOT NULL DEFAULT 0,
    seq INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX activities_user_date ON activities(user_id, date);
  CREATE INDEX activities_symbol ON activities(data_source, symbol);
  CREATE INDEX activities_account ON activities(account_id);
  CREATE TABLE activity_tags (
    activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (activity_id, tag_id)
  );
  CREATE TABLE prices (
    data_source TEXT NOT NULL,
    symbol TEXT NOT NULL,
    date TEXT NOT NULL,
    close REAL NOT NULL,
    PRIMARY KEY (data_source, symbol, date)
  ) WITHOUT ROWID;
  CREATE TABLE price_sync (
    data_source TEXT NOT NULL,
    symbol TEXT NOT NULL,
    first_date TEXT,
    last_date TEXT,
    synced_at INTEGER,
    error TEXT,
    PRIMARY KEY (data_source, symbol)
  );
  CREATE TABLE splits (
    data_source TEXT NOT NULL,
    symbol TEXT NOT NULL,
    date TEXT NOT NULL,
    ratio REAL NOT NULL,
    source TEXT NOT NULL DEFAULT 'AUTO',
    PRIMARY KEY (data_source, symbol, date)
  );
  CREATE TABLE corporate_dividends (
    data_source TEXT NOT NULL,
    symbol TEXT NOT NULL,
    date TEXT NOT NULL,
    amount REAL NOT NULL,
    PRIMARY KEY (data_source, symbol, date)
  );
  CREATE TABLE watchlist (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data_source TEXT NOT NULL,
    symbol TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    PRIMARY KEY (user_id, data_source, symbol)
  );
  CREATE TABLE dismissed (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  CREATE TABLE cache (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE wash_sales (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    data_source TEXT NOT NULL,
    symbol TEXT NOT NULL,
    date TEXT NOT NULL,
    amount REAL NOT NULL
  );
  CREATE INDEX wash_sales_user ON wash_sales(user_id, data_source, symbol);
  `
];

export const db = new DatabaseSync(env.dbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

(function migrate() {
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
})();

export function all<T = Row>(sql: string, ...params: any[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
export function get<T = Row>(sql: string, ...params: any[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
export function run(sql: string, ...params: any[]) {
  return db.prepare(sql).run(...params);
}

/** Runs `fn` in a transaction. node:sqlite is synchronous, so nothing else interleaves. */
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function bumpDataVersion(userId: string) {
  run('UPDATE users SET data_version = data_version + 1 WHERE id = ?', userId);
}

// ---- small key/value cache in SQLite (survives restarts) ----
export function cacheGet<T>(key: string): T | null {
  const r = get<{ value: string; expires_at: number }>('SELECT value, expires_at FROM cache WHERE key = ?', key);
  if (!r || r.expires_at < Date.now()) return null;
  return JSON.parse(r.value) as T;
}
export function cacheSet(key: string, value: unknown, ttlMs: number) {
  run(
    'INSERT INTO cache(key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
    key,
    JSON.stringify(value),
    Date.now() + ttlMs
  );
}
export function cachePurge() {
  run('DELETE FROM cache WHERE expires_at < ?', Date.now() - 86_400_000);
}

export function appSetting<T>(key: string, def: T): T {
  const r = get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', key);
  return r ? (JSON.parse(r.value) as T) : def;
}
export function setAppSetting(key: string, value: unknown) {
  run(
    'INSERT INTO app_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    JSON.stringify(value)
  );
}
