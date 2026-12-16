// Import from Ghostfolio's JSON export or any activities CSV; export back to Ghostfolio's format.
// Parsing is pure (see tests/importer.test.ts); `commitImport` writes to the database.

import { ACTIVITY_TYPES, type ActivityType } from '../shared/engine/types';
import { dateInZone, isIsoDate } from '../shared/engine/dates';
import { normalizeCurrency } from '../shared/settings';

export interface ImportRow {
  line: number;
  /** The activity id in the source file, kept when free so specific-lot choices still point at the right buys. */
  sourceId?: string | null;
  lotSelection?: { lotId: string; quantity: number }[] | null;
  accountRef: string | null;
  type: ActivityType;
  dataSource: string | null;
  symbol: string | null;
  date: string;
  time: string | null;
  quantity: number;
  unitPrice: number;
  fee: number;
  currency: string;
  fxRate: number | null;
  comment: string | null;
  tagRefs: string[];
  /** 'possible' looks like a saved entry but is not identical; the user decides. */
  status: 'new' | 'duplicate' | 'possible' | 'error';
  reason?: string;
  include: boolean;
}

export interface ImportAccount {
  ref: string;
  name: string;
  currency: string;
  comment: string | null;
  platform: string | null;
  platformUrl?: string | null;
  isExcluded: boolean;
  balances: { date: string; value: number }[];
  costBasisMethod?: string | null;
  cashMode?: string | null;
  /** Filled in by the preview: an existing account this maps to, or null to create one. */
  existingId: string | null;
}

export interface ImportPlan {
  format: 'ghostfolio-json' | 'csv' | 'robinhood-csv';
  baseCurrency: string | null;
  accounts: ImportAccount[];
  tags: { ref: string; name: string }[];
  manualAssets: {
    symbol: string;
    name: string;
    currency: string;
    assetClass: string | null;
    assetSubClass: string | null;
    prices: { date: string; close: number }[];
  }[];
  rows: ImportRow[];
  washSales?: { accountRef: string; dataSource: string; symbol: string; date: string; amount: number }[];
  warnings: string[];
}

// ---- symbol mapping -----------------------------------------------------------------------------

const COINGECKO: Record<string, string> = {
  bitcoin: 'BTC-USD',
  ethereum: 'ETH-USD',
  solana: 'SOL-USD',
  cardano: 'ADA-USD',
  ripple: 'XRP-USD',
  dogecoin: 'DOGE-USD',
  polkadot: 'DOT-USD',
  litecoin: 'LTC-USD',
  chainlink: 'LINK-USD',
  'avalanche-2': 'AVAX-USD',
  'matic-network': 'MATIC-USD',
  'polygon-ecosystem-token': 'POL28321-USD',
  binancecoin: 'BNB-USD',
  tether: 'USDT-USD',
  'usd-coin': 'USDC-USD',
  cosmos: 'ATOM-USD',
  stellar: 'XLM-USD',
  monero: 'XMR-USD',
  tron: 'TRX-USD',
  'bitcoin-cash': 'BCH-USD',
  'shiba-inu': 'SHIB-USD',
  near: 'NEAR-USD',
  algorand: 'ALGO-USD',
  'ethereum-classic': 'ETC-USD',
  tezos: 'XTZ-USD',
  aave: 'AAVE-USD',
  'internet-computer': 'ICP-USD',
  filecoin: 'FIL-USD',
  'hedera-hashgraph': 'HBAR-USD',
  'the-open-network': 'TON11419-USD',
  sui: 'SUI20947-USD',
  aptos: 'APT21794-USD'
};

const EOD_EXCHANGES: Record<string, string> = {
  US: '',
  LSE: '.L',
  XETRA: '.DE',
  F: '.F',
  PA: '.PA',
  AS: '.AS',
  SW: '.SW',
  TO: '.TO',
  MI: '.MI',
  MC: '.MC',
  ST: '.ST',
  CO: '.CO',
  OL: '.OL',
  HE: '.HE',
  BR: '.BR',
  VI: '.VI',
  AU: '.AX',
  HK: '.HK',
  KO: '.KS',
  SHG: '.SS',
  SHE: '.SZ',
  NSE: '.NS',
  BSE: '.BO',
  CC: '-USD'
};

/** Maps a Ghostfolio data source + symbol to where TradeLantern will look it up. */
export function mapSymbol(dataSource: string | null | undefined, symbol: string): { dataSource: string; symbol: string; mapped: boolean } {
  const ds = (dataSource ?? 'YAHOO').toUpperCase();
  const sym = symbol.trim();
  if (ds === 'MANUAL') return { dataSource: 'MANUAL', symbol: sym, mapped: false };
  if (ds === 'COINGECKO') {
    const y = COINGECKO[sym.toLowerCase()];
    return { dataSource: 'YAHOO', symbol: y ?? `${sym.toUpperCase()}-USD`, mapped: true };
  }
  if (ds === 'EOD_HISTORICAL_DATA') {
    const m = sym.match(/^(.+)\.([A-Z]+)$/);
    if (m && m[2] in EOD_EXCHANGES) return { dataSource: 'YAHOO', symbol: m[1] + EOD_EXCHANGES[m[2]], mapped: true };
    return { dataSource: 'YAHOO', symbol: sym, mapped: true };
  }
  if (ds === 'YAHOO') return { dataSource: 'YAHOO', symbol: sym, mapped: false };
  // FINANCIAL_MODELING_PREP, ALPHA_VANTAGE, RAPID_API, GHOSTFOLIO, GOOGLE_SHEETS use mostly the same tickers.
  return { dataSource: 'YAHOO', symbol: sym, mapped: true };
}

// ---- numbers and dates --------------------------------------------------------------------------

/**
 * Which decimal separator a column uses, judged from all its values (Ghostfolio #7356).
 * "1.234,56" and "1,234.56" decide on their own; "12,5" can only be a decimal comma; "1,234,567"
 * can only be thousands commas; "1,234" alone is ambiguous and falls back to the file's style
 * (semicolon-separated files are European).
 */
export function detectDecimal(values: string[], delimiter = ','): ',' | '.' {
  let comma = 0;
  let dot = 0;
  for (const raw of values) {
    const v = raw.trim().replace(/[^\d.,]/g, '');
    if (!v) continue;
    const commas = (v.match(/,/g) ?? []).length;
    const dots = (v.match(/\./g) ?? []).length;
    if (commas && dots) {
      if (v.lastIndexOf(',') > v.lastIndexOf('.')) comma++;
      else dot++;
    } else if (commas) {
      if (commas > 1) dot++;
      else if (v.length - v.indexOf(',') - 1 !== 3 || v.startsWith('0,')) comma++;
    } else if (dots) {
      if (dots > 1) comma++;
      else if (v.length - v.indexOf('.') - 1 !== 3 || v.startsWith('0.')) dot++;
    }
  }
  if (comma > dot) return ',';
  if (dot > comma) return '.';
  return delimiter === ';' ? ',' : '.';
}

export function parseNumber(raw: unknown, decimal: ',' | '.' = '.'): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[^\d.,eE+-]/g, '');
  if (decimal === ',') s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

export type DateOrder = 'YMD' | 'MDY' | 'DMY';

export function detectDateOrder(values: string[], fallback: DateOrder = 'MDY'): DateOrder {
  let mdy = 0;
  let dmy = 0;
  for (const v of values) {
    const m = v.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12) dmy++;
    else if (b > 12) mdy++;
    if (v.includes('.')) dmy += 0.5; // 31.12.2024 is a European format
  }
  if (dmy > mdy) return 'DMY';
  if (mdy > dmy) return 'MDY';
  return fallback;
}

export function parseDate(raw: unknown, order: DateOrder, timeZone: string): { date: string; time: string | null } | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim();
  if (isIsoDate(s)) return { date: s, time: null };
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) {
    // Ghostfolio stores each activity at midnight UTC of its calendar day, so that is the date.
    if (/^\d{4}-\d{2}-\d{2}T00:00(:00(\.0+)?)?(Z|[+-]00:?00)$/.test(s)) return { date: s.slice(0, 10), time: null };
    // Any other timestamp: the calendar day in the user's time zone (older data stored local midnight).
    const hasZone = /([+-]\d{2}:?\d{2}|Z)$/.test(s);
    if (!hasZone) return { date: s.slice(0, 10), time: s.slice(11, 16) === '00:00' ? null : s.slice(11, 16) };
    const date = dateInZone(s, timeZone);
    const local = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(s));
    return { date, time: local === '00:00' ? null : local };
  }
  if (/^\d{8}$/.test(s)) return { date: `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`, time: null };
  const m = s.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) {
    let y: number, mo: number, d: number;
    if (m[1].length === 4) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    else if (order === 'DMY') [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    else [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += y < 70 ? 2000 : 1900;
    const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (!isIsoDate(iso)) return null;
    return { date: iso, time: m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : null };
  }
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return { date: dateInZone(t, timeZone), time: null };
  return null;
}

const TYPE_WORDS: [RegExp, ActivityType][] = [
  [/^(buy|b|bought|purchase|kauf|achat|compra|koop|reinvest(ment)?|dividend reinvest(ment)?|drip|item)$/i, 'BUY'],
  [/^(sell|s|sold|sale|verkauf|vente|venta|verkoop)$/i, 'SELL'],
  [/^(dividend|div|dividende|dividendo|cash dividend|qualified dividend|ordinary dividend)$/i, 'DIVIDEND'],
  [/^(interest|zinsen|int|interest income)$/i, 'INTEREST'],
  [/^(fee|fees|commission|gebühr|gebuehr|charge)$/i, 'FEE'],
  [/^(liability|loan|debt)$/i, 'LIABILITY'],
  [/^(deposit|transfer in|einzahlung|contribution|cash in)$/i, 'DEPOSIT'],
  [/^(withdrawal|withdraw|transfer out|auszahlung|cash out)$/i, 'WITHDRAWAL']
];

export function parseType(raw: unknown): ActivityType | null {
  const s = String(raw ?? '').trim();
  if ((ACTIVITY_TYPES as string[]).includes(s.toUpperCase())) return s.toUpperCase() as ActivityType;
  for (const [re, t] of TYPE_WORDS) if (re.test(s)) return t;
  return null;
}

// ---- CSV ------------------------------------------------------------------------------------------

export function detectDelimiter(text: string): string {
  const head = text.split(/\r?\n/).slice(0, 5).join('\n');
  const counts = [',', ';', '\t', '|'].map((d) => [d, head.split(d).length] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][0];
}

export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

// Column names in English, German, French, Spanish and Dutch, written without accents or spaces.
const ALIASES: Record<string, string[]> = {
  account: ['account', 'accountid', 'accountname', 'portfolio', 'konto', 'depot', 'compte', 'cuenta', 'rekening'],
  comment: ['comment', 'note', 'notes', 'description', 'memo', 'notiz', 'kommentar', 'bemerkung', 'commentaire', 'comentario', 'opmerking'],
  currency: ['ccy', 'currency', 'currencyprimary', 'tradecurrency', 'wahrung', 'waehrung', 'devise', 'moneda', 'valuta'],
  dataSource: ['datasource', 'source'],
  date: ['date', 'tradedate', 'datetime', 'transactiondate', 'settlementdate', 'datum', 'handelsdatum', 'fecha', 'time'],
  fee: ['commission', 'fee', 'fees', 'ibcommission', 'charges', 'gebuhr', 'gebuehr', 'gebuhren', 'provision', 'frais', 'comision', 'kosten'],
  quantity: ['qty', 'quantity', 'shares', 'units', 'anzahl', 'stuck', 'stueck', 'menge', 'quantite', 'cantidad', 'aantal', 'amount'],
  symbol: ['code', 'symbol', 'ticker', 'instrument', 'symbole', 'simbolo'],
  type: ['action', 'buy/sell', 'type', 'transactiontype', 'side', 'activity', 'typ', 'art', 'transaktion', 'tipo', 'soort'],
  unitPrice: ['price', 'tradeprice', 'unitprice', 'priceshare', 'pricepershare', 'kurs', 'preis', 'prix', 'precio', 'koers', 'prijs', 'value'],
  fxRate: ['fxrate', 'exchangerate', 'fxratetobase', 'wechselkurs', 'devisenkurs', 'tauxdechange', 'tipodecambio'],
  tags: ['tags', 'tag']
};

function columnMap(header: string[]): Record<string, number> {
  const norm = header.map((h) =>
    h
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[\s_().-]/g, '')
  );
  const map: Record<string, number> = {};
  for (const [field, names] of Object.entries(ALIASES)) {
    for (const n of names) {
      const i = norm.indexOf(n);
      if (i >= 0 && !Object.values(map).includes(i)) {
        map[field] = i;
        break;
      }
    }
  }
  return map;
}

export function parseActivitiesCsv(text: string, opts: { timeZone: string; dateOrder?: DateOrder; defaultCurrency: string }): ImportPlan {
  const delimiter = detectDelimiter(text);
  const table = parseCsv(text, delimiter);
  const plan: ImportPlan = { format: 'csv', baseCurrency: null, accounts: [], tags: [], manualAssets: [], rows: [], warnings: [] };
  if (table.length < 2) {
    plan.warnings.push('The file has no rows.');
    return plan;
  }
  const map = columnMap(table[0]);
  for (const f of ['date', 'type']) {
    if (map[f] === undefined) plan.warnings.push(`No "${f}" column found. Columns: ${table[0].join(', ')}`);
  }
  const body = table.slice(1);
  const col = (f: string) => body.map((r) => (map[f] !== undefined ? (r[map[f]] ?? '') : ''));
  const dec = {
    quantity: detectDecimal(col('quantity'), delimiter),
    unitPrice: detectDecimal(col('unitPrice'), delimiter),
    fee: detectDecimal(col('fee'), delimiter),
    fxRate: detectDecimal(col('fxRate'), delimiter)
  };
  const order = opts.dateOrder ?? detectDateOrder(col('date'), delimiter === ';' ? 'DMY' : 'MDY');
  const accountNames = new Set<string>();
  const tagNames = new Set<string>();
  const mappedFrom = new Set<string>();

  body.forEach((r, i) => {
    const get = (f: string) => (map[f] !== undefined ? (r[map[f]] ?? '').trim() : '');
    const line = i + 2;
    const type = parseType(get('type'));
    const d = parseDate(get('date'), order, opts.timeZone);
    const rawSym = get('symbol');
    const ms = rawSym ? mapSymbol(get('dataSource') || 'YAHOO', rawSym) : null;
    if (ms?.mapped) mappedFrom.add(get('dataSource'));
    const { currency, divisor } = normalizeCurrency(get('currency') || opts.defaultCurrency);
    const qty = parseNumber(get('quantity'), dec.quantity);
    const price = parseNumber(get('unitPrice'), dec.unitPrice);
    const fee = parseNumber(get('fee'), dec.fee) ?? 0;
    const acct = get('account') || null;
    if (acct) accountNames.add(acct);
    const tags = get('tags')
      .split(/[,|]/)
      .map((t) => t.trim())
      .filter(Boolean);
    tags.forEach((t) => tagNames.add(t));
    const row: ImportRow = {
      line,
      accountRef: acct,
      type: type ?? 'BUY',
      dataSource: ms?.dataSource ?? null,
      symbol: ms?.symbol ?? null,
      date: d?.date ?? '',
      time: d?.time ?? null,
      quantity: Math.abs(qty ?? 0),
      unitPrice: Math.abs(price ?? 0) / divisor,
      fee: Math.abs(fee) / divisor,
      currency,
      fxRate: parseNumber(get('fxRate'), dec.fxRate),
      comment: get('comment') || null,
      tagRefs: tags,
      status: 'new',
      include: true
    };
    const err = validateRow(row, !!type, !!d);
    if (err) {
      row.status = 'error';
      row.reason = err;
      row.include = false;
    }
    plan.rows.push(row);
  });
  for (const n of accountNames)
    plan.accounts.push({ ref: n, name: n, currency: opts.defaultCurrency, comment: null, platform: null, isExcluded: false, balances: [], existingId: null });
  for (const t of tagNames) plan.tags.push({ ref: t, name: t });
  if (mappedFrom.size) plan.warnings.push(`Symbols from ${[...mappedFrom].join(', ')} were mapped to Yahoo tickers. Check Data health after importing.`);
  plan.warnings.push(`Dates read as ${order === 'DMY' ? 'day/month/year' : order === 'MDY' ? 'month/day/year' : 'year-month-day'}; decimals with "${dec.unitPrice}".`);
  return plan;
}

function validateRow(row: ImportRow, typeOk: boolean, dateOk: boolean): string | null {
  if (!typeOk) return 'Unknown activity type';
  if (!dateOk || !row.date) return 'Unreadable date';
  if (!row.currency || !/^[A-Z]{3}$/.test(row.currency)) return 'Missing or unknown currency';
  if ((row.type === 'BUY' || row.type === 'SELL') && !row.symbol) return 'Buy/sell needs a symbol';
  if ((row.type === 'BUY' || row.type === 'SELL') && !(row.quantity > 0)) return 'Quantity must be more than 0';
  if (row.type === 'BUY' || row.type === 'SELL' || row.type === 'DIVIDEND') {
    if (!(row.unitPrice >= 0)) return 'Price must be 0 or more';
  }
  return null;
}

// ---- Ghostfolio JSON -----------------------------------------------------------------------------------

export function parseGhostfolioJson(data: any, opts: { timeZone: string }): ImportPlan {
  const plan: ImportPlan = {
    format: 'ghostfolio-json',
    baseCurrency: data?.user?.settings?.currency ?? data?.user?.settings?.baseCurrency ?? null,
    accounts: [],
    tags: [],
    manualAssets: [],
    rows: [],
    warnings: []
  };
  const platforms = new Map<string, string>((data.platforms ?? []).map((p: any) => [p.id, p.name ?? p.url ?? 'Platform']));
  const platformUrls = new Map<string, string | null>((data.platforms ?? []).map((p: any) => [p.id, p.url ?? null]));
  // Ghostfolio used to export `isExcluded`; newer versions tag the account instead.
  const excludeTags = new Set<string>(['EXCLUDE_FROM_ANALYSIS']);
  for (const t of data.tags ?? []) if (t.name === 'EXCLUDE_FROM_ANALYSIS') excludeTags.add(t.id);
  const taggedExcluded = (a: any) =>
    (a.tags ?? []).some((t: any) => (typeof t === 'string' ? excludeTags.has(t) : excludeTags.has(t?.id) || excludeTags.has(t?.name)));
  for (const a of data.accounts ?? []) {
    plan.accounts.push({
      ref: a.id,
      name: a.name ?? 'Account',
      currency: normalizeCurrency(a.currency || plan.baseCurrency || 'USD').currency,
      comment: a.comment ?? null,
      platform: a.platformId ? (platforms.get(a.platformId) ?? null) : null,
      platformUrl: platformUrls.get(a.platformId) ?? null,
      isExcluded: !!a.isExcluded || taggedExcluded(a),
      balances: (a.balances ?? [])
        .map((b: any) => ({ date: parseDate(b.date, 'YMD', opts.timeZone)?.date ?? '', value: Number(b.value) }))
        .filter((b: any) => b.date && Number.isFinite(b.value)),
      existingId: null
    });
  }
  const ll = data.tradelantern ?? {};
  for (const st of ll.accountSettings ?? []) {
    const a = plan.accounts.find((x) => x.ref === st.id);
    if (a) {
      a.costBasisMethod = st.costBasisMethod ?? null;
      a.cashMode = st.cashMode ?? null;
    }
  }
  for (const n of ll.platformNames ?? []) {
    const a = plan.accounts.find((x) => x.ref === n.id);
    if (a) a.platform ??= n.platform ?? null;
  }
  // What our own export changed to suit Ghostfolio (see exporter.ts), by activity id.
  const originals = new Map<string, any>((ll.originals ?? []).map((x: any) => [x.id, x]));
  const lotSel = new Map<string, any>((ll.lotSelections ?? []).map((x: any) => [x.id, x.lotSelection]));
  const fxRates = new Map<string, number>((ll.fxRates ?? []).map((x: any) => [x.id, Number(x.fxRate)]));
  for (const t of data.tags ?? []) plan.tags.push({ ref: t.id, name: t.name });
  plan.washSales = (ll.washSales ?? [])
    .filter((w: any) => isIsoDate(w.date) && Number(w.amount) > 0 && w.dataSource && w.symbol)
    .map((w: any) => ({ accountRef: w.accountId, dataSource: w.dataSource, symbol: w.symbol, date: w.date, amount: Number(w.amount) }));

  const profiles = new Map<string, any>();
  const manualNames = new Map<string, string>((ll.manualNames ?? []).map((x: any) => [x.exported, x.symbol]));
  for (const p of data.assetProfiles ?? []) profiles.set(`${p.dataSource}:${p.dataSource === 'MANUAL' ? (manualNames.get(p.symbol) ?? p.symbol) : p.symbol}`, p);

  const acts: any[] = (data.activities ?? []).map((a: any) => {
    const o = originals.get(a.id);
    return o ? { ...a, ...o, date: o.time ? `${o.date}T${o.time}` : o.date } : a;
  });
  // A MANUAL symbol used only by FEE / INTEREST activities is Ghostfolio's placeholder, not a holding.
  const traded = new Set(acts.filter((a) => ['BUY', 'SELL', 'ITEM'].includes(a.type)).map((a) => `${a.dataSource}:${a.symbol}`));
  const mappedFrom = new Set<string>();
  const manualNeeded = new Set<string>();
  let noAccount = false;

  acts.forEach((a, i) => {
    const rawType = String(a.type ?? '').toUpperCase();
    const type: ActivityType | null = rawType === 'ITEM' ? 'BUY' : parseType(rawType);
    const d = parseDate(a.date, 'YMD', opts.timeZone);
    const key = `${a.dataSource}:${a.symbol}`;
    let ds: string | null = null;
    let sym: string | null = null;
    if (a.symbol) {
      const isPlaceholder = (a.dataSource === 'MANUAL' || !a.dataSource) && (type === 'FEE' || type === 'INTEREST') && !traded.has(key);
      if (!isPlaceholder) {
        const m = mapSymbol(a.dataSource, String(a.symbol));
        if (m.mapped) mappedFrom.add(a.dataSource);
        ds = m.dataSource;
        sym = m.symbol;
        if (ds === 'MANUAL') manualNeeded.add(sym);
      }
    }
    const profile = profiles.get(key);
    const { currency, divisor } = normalizeCurrency(a.currency || profile?.currency || plan.baseCurrency || 'USD');
    if (!a.accountId) noAccount = true;
    const row: ImportRow = {
      line: i + 1,
      sourceId: typeof a.id === 'string' ? a.id : null,
      lotSelection: Array.isArray(lotSel.get(a.id)) ? lotSel.get(a.id) : null,
      accountRef: a.accountId ?? '__none__',
      type: type ?? 'BUY',
      dataSource: ds,
      symbol: sym,
      date: d?.date ?? '',
      time: d?.time ?? null,
      quantity: Math.abs(Number(a.quantity) || 0),
      unitPrice: (Number(a.unitPrice) || 0) / divisor,
      fee: (Number(a.fee) || 0) / divisor,
      currency,
      fxRate: fxRates.get(a.id) ?? null,
      comment: a.comment ?? null,
      tagRefs: (a.tags ?? []).map((t: any) => (typeof t === 'string' ? t : t.id)),
      status: 'new',
      include: true
    };
    const err = validateRow(row, !!type, !!d);
    if (err) {
      row.status = 'error';
      row.reason = err;
      row.include = false;
    }
    plan.rows.push(row);
  });
  for (const x of ll.cashActivities ?? []) {
    const type = parseType(x.type);
    if (type !== 'DEPOSIT' && type !== 'WITHDRAWAL') continue;
    const d = parseDate(x.date, 'YMD', opts.timeZone);
    plan.rows.push({
      line: plan.rows.length + 1,
      sourceId: x.id ?? null,
      accountRef: x.accountId ?? '__none__',
      type,
      dataSource: null,
      symbol: null,
      date: d?.date ?? '',
      time: null,
      quantity: 1,
      unitPrice: Number(x.amount) || 0,
      fee: 0,
      currency: normalizeCurrency(x.currency).currency,
      fxRate: null,
      comment: x.comment ?? null,
      tagRefs: [],
      status: d ? 'new' : 'error',
      reason: d ? undefined : 'Unreadable date',
      include: !!d
    });
  }
  if (noAccount)
    plan.accounts.push({
      ref: '__none__',
      name: 'Imported (no account)',
      currency: plan.baseCurrency ?? 'USD',
      comment: null,
      platform: null,
      isExcluded: false,
      balances: [],
      existingId: null
    });

  for (const sym of manualNeeded) {
    const p = profiles.get(`MANUAL:${sym}`);
    const firstAct = acts.find((a) => a.dataSource === 'MANUAL' && a.symbol === sym);
    plan.manualAssets.push({
      symbol: sym,
      name: p?.name ?? firstAct?.comment ?? sym,
      currency: normalizeCurrency(p?.currency || firstAct?.currency || plan.baseCurrency || 'USD').currency,
      assetClass: p?.assetClass ?? null,
      assetSubClass: p?.assetSubClass ?? null,
      prices: (p?.marketData ?? [])
        .map((m: any) => ({ date: parseDate(m.date, 'YMD', opts.timeZone)?.date ?? '', close: Number(m.marketPrice) }))
        .filter((m: any) => m.date && m.close > 0)
    });
  }
  if (mappedFrom.size) plan.warnings.push(`Symbols from ${[...mappedFrom].join(', ')} were mapped to Yahoo tickers. Check Data health after importing.`);
  return plan;
}

export function parseImport(content: string, opts: { timeZone: string; defaultCurrency: string; dateOrder?: DateOrder }): ImportPlan {
  const trimmed = content.trim();
  if (trimmed.startsWith('{')) {
    let data: any;
    try {
      data = JSON.parse(trimmed);
    } catch {
      throw new Error('This looks like JSON but could not be read.');
    }
    if (!Array.isArray(data.activities)) throw new Error('This JSON has no "activities" list. Export it from Ghostfolio under Account → Export data.');
    return parseGhostfolioJson(data, opts);
  }
  return parseActivitiesCsv(content, opts);
}

/** Key that identifies "the same" activity in the same account. */
export function dupKey(accountId: string, r: { type: string; date: string; dataSource: string | null; symbol: string | null; quantity: number; unitPrice: number; fee: number }) {
  return [accountId, r.type, r.date, r.dataSource ?? '', r.symbol ?? '', r.quantity.toFixed(8), r.unitPrice.toFixed(8), r.fee.toFixed(8)].join('|');
}

/**
 * Marks rows that already exist. Counting, not set membership: two identical trades in the file
 * against one in the database means one is new (people do buy the same thing twice in a day).
 */
export function markDuplicates(plan: ImportPlan, existingKeys: string[], accountIdFor: (ref: string | null) => string | null) {
  const counts = new Map<string, number>();
  for (const k of existingKeys) counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const r of plan.rows) {
    if (r.status === 'error') continue;
    const acc = accountIdFor(r.accountRef);
    if (!acc) continue;
    const k = dupKey(acc, r);
    const n = counts.get(k) ?? 0;
    if (n > 0) {
      r.status = 'duplicate';
      r.reason = 'Already in this account';
      r.include = false;
      counts.set(k, n - 1);
    } else {
      r.status = 'new';
      r.include = true;
    }
  }
}
