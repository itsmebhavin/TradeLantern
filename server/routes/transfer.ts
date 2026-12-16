// Import (preview → commit) and export.

import { Hono } from 'hono';
import { all, bumpDataVersion, get, run, tx } from '../db';
import { newId } from '../crypto';
import type { AppEnv, AuthUser } from '../auth';
import { dupKey, markDuplicates, parseImport, type ImportPlan } from '../importer';
import { isRobinhoodCsv, markPossibleDuplicates, parseRobinhoodCsv } from '../robinhood';
import { toGhostfolio } from '../exporter';
import { ensureAsset } from '../market';
import { scheduleSync } from '../prices';
import { pool } from '../market/http';
import { isIsoDate } from '../../shared/engine/dates';
import { bad, jsonBody } from './util';

function accountIdFor(plan: ImportPlan) {
  const byRef = new Map<string, string | null>();
  for (const a of plan.accounts) byRef.set(a.ref, a.existingId);
  return (ref: string | null) => (ref === null ? null : (byRef.get(ref) ?? null));
}

/** Matches import accounts to existing ones: same id (re-import), then same name. */
function matchAccounts(u: AuthUser, plan: ImportPlan) {
  const existing = all<{ id: string; name: string }>('SELECT id, name FROM accounts WHERE user_id = ?', u.id);
  for (const a of plan.accounts) {
    const byId = existing.find((e) => e.id === a.ref);
    const byName = existing.find((e) => e.name.toLowerCase() === a.name.toLowerCase());
    a.existingId = byId?.id ?? byName?.id ?? null;
  }
}

function savedActivities(u: AuthUser) {
  return all('SELECT account_id, type, date, data_source, symbol, quantity, unit_price, fee FROM activities WHERE user_id = ?', u.id).map((r) => ({
    accountId: r.account_id,
    type: r.type,
    date: r.date,
    dataSource: r.data_source,
    symbol: r.symbol,
    quantity: r.quantity,
    unitPrice: r.unit_price,
    fee: r.fee
  }));
}

const existingKeys = (saved: ReturnType<typeof savedActivities>) => saved.map((a) => dupKey(a.accountId, a));

export const transferRoutes = new Hono<AppEnv>()
  .post('/import/preview', async (c) => {
    const u = c.get('user');
    const b = await jsonBody(c);
    const content = String(b.content ?? '');
    if (!content.trim()) return bad(c, 'The file is empty');
    if (content.length > 20_000_000) return bad(c, 'The file is too large (20 MB limit)');
    let plan: ImportPlan;
    try {
      plan = isRobinhoodCsv(content)
        ? parseRobinhoodCsv(content)
        : parseImport(content, {
            timeZone: b.timeZone || u.settings.timeZone,
            defaultCurrency: u.settings.baseCurrency,
            dateOrder: b.dateOrder || undefined
          });
    } catch (e: any) {
      return bad(c, e.message);
    }
    matchAccounts(u, plan);
    if (b.defaultAccountId && !get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', b.defaultAccountId, u.id)) return bad(c, 'Account not found');
    if (plan.format === 'robinhood-csv' && b.defaultAccountId) plan.accounts[0].existingId = b.defaultAccountId;
    // CSV rows without an account column go to the account the user picked.
    if (plan.format === 'csv' && b.defaultAccountId) {
      if (plan.rows.some((r) => !r.accountRef)) {
        plan.accounts.push({ ref: '__default__', name: '', currency: '', comment: null, platform: null, isExcluded: false, balances: [], existingId: b.defaultAccountId });
        for (const r of plan.rows) if (!r.accountRef) r.accountRef = '__default__';
      }
    }
    if (plan.format === 'csv' && plan.rows.some((r) => !r.accountRef)) {
      plan.accounts.push({ ref: '__none__', name: 'Imported', currency: u.settings.baseCurrency, comment: null, platform: null, isExcluded: false, balances: [], existingId: null });
      for (const r of plan.rows) if (!r.accountRef) r.accountRef = '__none__';
    }
    const saved = savedActivities(u);
    markDuplicates(plan, existingKeys(saved), accountIdFor(plan));
    if (plan.format === 'robinhood-csv') markPossibleDuplicates(plan, saved.filter((a) => a.accountId === plan.accounts[0].existingId));
    return c.json(plan);
  })
  .post('/import/commit', async (c) => {
    const u = c.get('user');
    const plan = (await jsonBody(c)) as ImportPlan;
    if (!plan || !Array.isArray(plan.rows)) return bad(c, 'Nothing to import');
    // Re-check accounts and duplicates on the server: the plan came back from the browser.
    for (const a of plan.accounts) {
      if (a.existingId && !get('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?', a.existingId, u.id)) a.existingId = null;
    }
    const chosen = new Map(plan.rows.map((r) => [r.line, r.include]));
    markDuplicates(plan, existingKeys(savedActivities(u)), accountIdFor(plan));
    // A row the user explicitly ticked stays in, even if it looks like a duplicate.
    for (const r of plan.rows) if (chosen.get(r.line) && r.status !== 'error') r.include = true;
    for (const r of plan.rows) if (chosen.get(r.line) === false) r.include = false;
    const rows = plan.rows.filter((r) => r.include && r.status !== 'error');
    const usedRefs = new Set(rows.map((r) => r.accountRef));

    // Make asset rows first (network), outside the transaction.
    const yahooSymbols = [...new Set(rows.filter((r) => r.dataSource === 'YAHOO' && r.symbol).map((r) => r.symbol!))];
    const currencyHint = new Map(rows.filter((r) => r.symbol).map((r) => [r.symbol!, r.currency]));
    await pool(yahooSymbols, 4, (s) => ensureAsset('YAHOO', s, { currency: currencyHint.get(s) }));

    const result = tx(() => {
      const now = new Date().toISOString();
      const accountIds = new Map<string, string>();
      let createdAccounts = 0;
      for (const a of plan.accounts) {
        if (a.existingId) {
          accountIds.set(a.ref, a.existingId);
          continue;
        }
        if (!usedRefs.has(a.ref) && !a.balances.length) continue;
        let platformId: string | null = null;
        if (a.platform) {
          platformId = get<{ id: string }>('SELECT id FROM platforms WHERE user_id = ? AND name = ? COLLATE NOCASE', u.id, a.platform)?.id ?? null;
          if (!platformId) {
            platformId = newId();
            run('INSERT INTO platforms(id, user_id, name, url) VALUES (?, ?, ?, ?)', platformId, u.id, a.platform, a.platformUrl ?? null);
          }
        }
        const id = newId();
        run(
          `INSERT INTO accounts(id, user_id, name, currency, platform_id, cost_basis_method, cash_mode, is_excluded, comment, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          u.id,
          a.name,
          a.currency || u.settings.baseCurrency,
          platformId,
          ['FIFO', 'LIFO', 'HIFO', 'AVERAGE', 'SPECIFIC'].includes(a.costBasisMethod ?? '') ? a.costBasisMethod : u.settings.defaultCostBasisMethod,
          a.cashMode === 'LEDGER' ? 'LEDGER' : 'BALANCES',
          a.isExcluded ? 1 : 0,
          a.comment,
          now
        );
        for (const bal of a.balances) {
          run('INSERT OR REPLACE INTO account_balances(id, account_id, date, value) VALUES (?, ?, ?, ?)', newId(), id, bal.date, bal.value);
        }
        accountIds.set(a.ref, id);
        createdAccounts++;
      }
      const tagIds = new Map<string, string>();
      for (const t of plan.tags) {
        let id = get<{ id: string }>('SELECT id FROM tags WHERE user_id = ? AND name = ?', u.id, t.name)?.id;
        if (!id) {
          id = newId();
          run('INSERT INTO tags(id, user_id, name) VALUES (?, ?, ?)', id, u.id, t.name);
        }
        tagIds.set(t.ref, id);
      }
      for (const m of plan.manualAssets) {
        run(
          `INSERT INTO assets(data_source, symbol, user_id, name, currency, asset_class, asset_sub_class, profile_updated_at)
           VALUES ('MANUAL', ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
          m.symbol,
          u.id,
          m.name,
          m.currency,
          m.assetClass,
          m.assetSubClass,
          now
        );
        for (const p of m.prices) {
          run("INSERT INTO prices(data_source, symbol, date, close) VALUES ('MANUAL', ?, ?, ?) ON CONFLICT DO UPDATE SET close = excluded.close", m.symbol, p.date, p.close);
        }
      }
      let seq = (get<{ m: number | null }>('SELECT MAX(seq) AS m FROM activities')?.m ?? 0) + 1;
      let imported = 0;
      for (const r of rows) {
        const accountId = accountIds.get(r.accountRef ?? '');
        if (!accountId) continue;
        if (r.dataSource && r.symbol) {
          run(
            'INSERT INTO assets(data_source, symbol, user_id, name, currency) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
            r.dataSource,
            r.symbol,
            r.dataSource === 'MANUAL' ? u.id : null,
            r.symbol,
            r.currency
          );
        }
        const keep = r.sourceId && /^[\w-]{8,64}$/.test(r.sourceId) && !get('SELECT 1 FROM activities WHERE id = ?', r.sourceId);
        const id = keep ? r.sourceId! : newId();
        run(
          `INSERT INTO activities(id, user_id, account_id, type, data_source, symbol, date, time, quantity, unit_price, fee, currency, fx_rate,
             comment, lot_selection, seq, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          id,
          u.id,
          accountId,
          r.type,
          r.dataSource,
          r.symbol,
          r.date,
          r.time,
          r.quantity,
          r.unitPrice,
          r.fee,
          r.currency,
          r.fxRate,
          r.comment,
          r.lotSelection?.length ? JSON.stringify(r.lotSelection) : null,
          seq++,
          now,
          now
        );
        for (const t of r.tagRefs) {
          const tid = tagIds.get(t);
          if (tid) run('INSERT OR IGNORE INTO activity_tags(activity_id, tag_id) VALUES (?, ?)', id, tid);
        }
        imported++;
      }
      for (const w of plan.washSales ?? []) {
        const accountId = accountIds.get(w.accountRef);
        if (!accountId || !isIsoDate(w.date) || !(w.amount > 0)) continue;
        const fields = [accountId, w.dataSource, w.symbol, w.date, w.amount];
        run(
          `INSERT INTO wash_sales(id, user_id, account_id, data_source, symbol, date, amount) SELECT ?, ?, ?, ?, ?, ?, ?
           WHERE NOT EXISTS (SELECT 1 FROM wash_sales WHERE account_id = ? AND data_source = ? AND symbol = ? AND date = ? AND amount = ?)`,
          newId(),
          u.id,
          ...fields,
          ...fields
        );
      }
      if (plan.baseCurrency && /^[A-Z]{3}$/.test(plan.baseCurrency) && !get('SELECT 1 FROM activities WHERE user_id = ? LIMIT 1 OFFSET ?', u.id, imported)) {
        // First import into an empty portfolio: adopt Ghostfolio's base currency.
        const s = { ...u.settings, baseCurrency: plan.baseCurrency };
        run('UPDATE users SET settings = ? WHERE id = ?', JSON.stringify(s), u.id);
      }
      bumpDataVersion(u.id);
      return { imported, createdAccounts, skipped: plan.rows.length - imported };
    });
    scheduleSync();
    return c.json(result);
  })
  .get('/export', (c) => {
    // Ghostfolio's export format, so data can go back to Ghostfolio. ?account= limits it to one account.
    const u = c.get('user');
    const only = c.req.query('account');
    const accounts = all('SELECT * FROM accounts WHERE user_id = ? ORDER BY name', u.id).filter((a) => !only || a.id === only);
    if (only && !accounts.length) return bad(c, 'Account not found');
    const tagMap = new Map<string, string[]>();
    for (const t of all<{ activity_id: string; tag_id: string }>(
      'SELECT activity_id, tag_id FROM activity_tags WHERE activity_id IN (SELECT id FROM activities WHERE user_id = ?)',
      u.id
    ))
      tagMap.set(t.activity_id, [...(tagMap.get(t.activity_id) ?? []), t.tag_id]);
    const body = toGhostfolio({
      accounts,
      balances: (id) => all('SELECT date, value FROM account_balances WHERE account_id = ? ORDER BY date', id),
      platforms: all('SELECT id, name, url FROM platforms WHERE user_id = ?', u.id),
      tags: all('SELECT id, name FROM tags WHERE user_id = ?', u.id),
      activities: all('SELECT * FROM activities WHERE user_id = ? ORDER BY date, seq', u.id).filter((a) => !only || a.account_id === only),
      washSales: all('SELECT * FROM wash_sales WHERE user_id = ? ORDER BY date', u.id).filter((w) => !only || w.account_id === only),
      tagsOf: (id) => tagMap.get(id) ?? [],
      manualAssets: all("SELECT * FROM assets WHERE data_source = 'MANUAL' AND user_id = ?", u.id),
      prices: (symbol) => all("SELECT date, close FROM prices WHERE data_source = 'MANUAL' AND symbol = ? ORDER BY date", symbol),
      splits: (ds, symbol) => all('SELECT date, ratio FROM splits WHERE data_source = ? AND symbol = ?', ds, symbol),
      baseCurrency: u.settings.baseCurrency,
      timeZone: u.settings.timeZone
    });
    const slug = only ? `-${accounts[0].name.trim().replace(/[^A-Za-z0-9]+/g, '-')}` : '';
    return c.body(JSON.stringify(body, null, 2), 200, {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="tradelantern-export${slug}-${new Date().toISOString().slice(0, 10)}.json"`
    });
  });
