// Offline stand-in for Yahoo Finance and Finnhub, answering with the same response shapes.
// Prices are a deterministic random walk per symbol. It includes the awkward cases:
// NVDA 10:1 (2024-06-10) and VGT 8:1 (2026-04-21) splits, quarterly dividends, a London ETF
// quoted in pence (VWRL.L, GBp), a euro stock (SAP.DE), crypto trading every day.
// Usage: node scripts/mock-api.mjs  (port 4010), then MOCK_API=http://localhost:4010 npm run dev

import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_PORT || 4010);
const DAY = 86_400_000;

const U = {
  AAPL: { name: 'Apple Inc.', type: 'EQUITY', p: 110, mu: 0.18, vol: 0.28, sector: 'Technology', industry: 'Consumer Electronics', country: 'United States', div: 0.25 },
  MSFT: { name: 'Microsoft Corporation', type: 'EQUITY', p: 160, mu: 0.2, vol: 0.25, sector: 'Technology', industry: 'Software', country: 'United States', div: 0.8 },
  NVDA: { name: 'NVIDIA Corporation', type: 'EQUITY', p: 250, mu: 0.45, vol: 0.5, sector: 'Technology', industry: 'Semiconductors', country: 'United States', div: 0.04, splits: [['2021-07-20', 4], ['2024-06-10', 10]] },
  AMZN: { name: 'Amazon.com, Inc.', type: 'EQUITY', p: 1800, mu: 0.15, vol: 0.32, sector: 'Consumer Cyclical', industry: 'Internet Retail', country: 'United States', splits: [['2022-06-06', 20]] },
  GOOGL: { name: 'Alphabet Inc.', type: 'EQUITY', p: 1300, mu: 0.16, vol: 0.28, sector: 'Communication Services', industry: 'Internet Content', country: 'United States', splits: [['2022-07-18', 20]] },
  TSLA: { name: 'Tesla, Inc.', type: 'EQUITY', p: 400, mu: 0.25, vol: 0.6, sector: 'Consumer Cyclical', industry: 'Auto Manufacturers', country: 'United States', splits: [['2020-08-31', 5], ['2022-08-25', 3]] },
  O: { name: 'Realty Income Corporation', type: 'EQUITY', p: 70, mu: 0.02, vol: 0.2, sector: 'Real Estate', industry: 'REIT', country: 'United States', div: 0.26, monthly: true },
  VTI: { name: 'Vanguard Total Stock Market ETF', type: 'ETF', p: 160, mu: 0.11, vol: 0.18, div: 0.9, etf: 'us' },
  VXUS: { name: 'Vanguard Total International Stock ETF', type: 'ETF', p: 52, mu: 0.04, vol: 0.17, div: 0.4, etf: 'intl', category: 'Foreign Large Blend' },
  BND: { name: 'Vanguard Total Bond Market ETF', type: 'ETF', p: 82, mu: 0.0, vol: 0.06, div: 0.22, monthly: true, etf: 'bond', category: 'Intermediate Core Bond' },
  VGT: { name: 'Vanguard Information Technology ETF', type: 'ETF', p: 230, mu: 0.19, vol: 0.24, div: 0.7, etf: 'tech', category: 'Technology', splits: [['2026-04-21', 8]] },
  SPY: { name: 'SPDR S&P 500 ETF Trust', type: 'ETF', p: 270, mu: 0.11, vol: 0.17, div: 1.5, etf: 'us' },
  SCHD: { name: 'Schwab U.S. Dividend Equity ETF', type: 'ETF', p: 50, mu: 0.08, vol: 0.15, div: 0.6, etf: 'us', splits: [['2024-10-11', 3]] },
  'VWRL.L': { name: 'Vanguard FTSE All-World UCITS ETF', type: 'ETF', p: 7000, mu: 0.08, vol: 0.15, currency: 'GBp', exchange: 'LSE', gmt: 0, etf: 'world', category: 'Global Large-Cap Blend Equity' },
  'SAP.DE': { name: 'SAP SE', type: 'EQUITY', p: 100, mu: 0.12, vol: 0.25, currency: 'EUR', exchange: 'XETRA', gmt: 3600, sector: 'Technology', industry: 'Software', country: 'Germany', div: 2.2, annual: true },
  'BTC-USD': { name: 'Bitcoin USD', type: 'CRYPTOCURRENCY', p: 7000, mu: 0.45, vol: 0.7, crypto: true },
  'ETH-USD': { name: 'Ethereum USD', type: 'CRYPTOCURRENCY', p: 150, mu: 0.4, vol: 0.85, crypto: true },
  '^GSPC': { name: 'S&P 500', type: 'INDEX', p: 3200, mu: 0.1, vol: 0.17 },
  '^IXIC': { name: 'NASDAQ Composite', type: 'INDEX', p: 9000, mu: 0.14, vol: 0.22 },
  '^DJI': { name: 'Dow Jones Industrial Average', type: 'INDEX', p: 28000, mu: 0.08, vol: 0.15 },
  '^RUT': { name: 'Russell 2000', type: 'INDEX', p: 1600, mu: 0.05, vol: 0.22 },
  '^VIX': { name: 'CBOE Volatility Index', type: 'INDEX', p: 15, mu: 0, vol: 0.9 },
  '^TNX': { name: 'CBOE Interest Rate 10 Year T No', type: 'INDEX', p: 1.8, mu: 0.08, vol: 0.3 },
  'GC=F': { name: 'Gold', type: 'FUTURE', p: 1500, mu: 0.1, vol: 0.14 },
  'CL=F': { name: 'Crude Oil', type: 'FUTURE', p: 60, mu: 0.0, vol: 0.4 },
  'EURUSD=X': { name: 'EUR/USD', type: 'CURRENCY', p: 1.12, mu: -0.005, vol: 0.07, fx: true },
  'GBPUSD=X': { name: 'GBP/USD', type: 'CURRENCY', p: 1.3, mu: -0.01, vol: 0.08, fx: true },
  'CHFUSD=X': { name: 'CHF/USD', type: 'CURRENCY', p: 1.02, mu: 0.01, vol: 0.06, fx: true },
  'CADUSD=X': { name: 'CAD/USD', type: 'CURRENCY', p: 0.76, mu: -0.005, vol: 0.06, fx: true },
  'JPYUSD=X': { name: 'JPY/USD', type: 'CURRENCY', p: 0.0092, mu: -0.03, vol: 0.09, fx: true },
  'INRUSD=X': { name: 'INR/USD', type: 'CURRENCY', p: 0.014, mu: -0.03, vol: 0.05, fx: true }
};

const ETF_SECTORS = {
  us: { technology: 0.31, healthcare: 0.12, financial_services: 0.13, consumer_cyclical: 0.1, communication_services: 0.09, industrials: 0.09, consumer_defensive: 0.06, energy: 0.04, utilities: 0.025, realestate: 0.025, basic_materials: 0.02 },
  intl: { financial_services: 0.21, industrials: 0.15, technology: 0.13, consumer_cyclical: 0.11, healthcare: 0.09, consumer_defensive: 0.07, basic_materials: 0.07, communication_services: 0.05, energy: 0.05, utilities: 0.03, realestate: 0.03 },
  tech: { technology: 0.99, communication_services: 0.01 },
  world: { technology: 0.25, financial_services: 0.16, healthcare: 0.1, consumer_cyclical: 0.11, industrials: 0.11, communication_services: 0.08, consumer_defensive: 0.06, energy: 0.04, basic_materials: 0.04, utilities: 0.03, realestate: 0.02 },
  bond: {}
};
const ETF_TOP = {
  us: [['AAPL', 'Apple Inc', 0.065], ['MSFT', 'Microsoft Corp', 0.06], ['NVDA', 'NVIDIA Corp', 0.058], ['AMZN', 'Amazon.com Inc', 0.036], ['GOOGL', 'Alphabet Inc', 0.035]],
  tech: [['NVDA', 'NVIDIA Corp', 0.17], ['AAPL', 'Apple Inc', 0.15], ['MSFT', 'Microsoft Corp', 0.13]],
  intl: [['TSM', 'Taiwan Semiconductor', 0.025], ['SAP.DE', 'SAP SE', 0.01]],
  world: [['AAPL', 'Apple Inc', 0.042], ['MSFT', 'Microsoft Corp', 0.039], ['NVDA', 'NVIDIA Corp', 0.038]],
  bond: []
};

function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const iso = (t) => new Date(t).toISOString().slice(0, 10);

const seriesCache = new Map();
/** Daily as-traded closes from 2018-01-02 to today: [{t (ms, day start UTC), close}] */
function series(sym) {
  if (seriesCache.has(sym)) return seriesCache.get(sym);
  const u = U[sym];
  const r = rng(hash(sym));
  const out = [];
  let p = u.p;
  const splits = new Map((u.splits ?? []).map(([d, x]) => [d, x]));
  const todayStart = Math.floor(Date.now() / DAY) * DAY;
  for (let t = Date.UTC(2018, 0, 2); t <= todayStart; t += DAY) {
    const dow = new Date(t).getUTCDay();
    if (!u.crypto && (dow === 0 || dow === 6)) continue;
    const z = Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    const dt = u.crypto ? 1 / 365 : 1 / 252;
    p *= Math.exp((u.mu - 0.5 * u.vol * u.vol) * dt + u.vol * Math.sqrt(dt) * z);
    const sp = splits.get(iso(t));
    if (sp) p /= sp;
    out.push({ t, close: p });
  }
  seriesCache.set(sym, out);
  return out;
}

function dividendsOf(sym) {
  const u = U[sym];
  if (!u.div) return [];
  const s = series(sym);
  const out = [];
  let lastMonth = '';
  for (const pt of s) {
    const d = iso(pt.t);
    const m = d.slice(0, 7);
    const mon = Number(d.slice(5, 7));
    const want = u.monthly ? true : u.annual ? mon === 5 : [3, 6, 9, 12].includes(mon);
    if (want && m !== lastMonth && Number(d.slice(8, 10)) >= 15) {
      lastMonth = m;
      // amount as paid, as-traded
      const scale = (u.splits ?? []).filter(([sd]) => sd > d).reduce((f, [, x]) => f * x, 1);
      out.push({ t: pt.t, amount: (u.monthly ? u.div / 3 : u.annual ? u.div * 4 : u.div) * (pt.close / u.p) ** 0.3 / Math.max(1, scale) * scale });
    }
  }
  return out;
}

const factorAfter = (sym, d) => (U[sym].splits ?? []).filter(([sd]) => sd > d).reduce((f, [, x]) => f * x, 1);

function chart(sym, q) {
  const u = U[sym];
  if (!u) return { chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } };
  const s = series(sym);
  const gmt = u.gmt ?? (u.crypto || u.fx ? 0 : -18000);
  const openOffset = u.crypto || u.fx ? 0 : 14.5 * 3600 * 1000;
  const now = Date.now();
  const last = s[s.length - 1];
  const wiggle = 1 + Math.sin(now / 600000 + hash(sym)) * 0.004;
  const price = last.close * wiggle;
  const prev = s[s.length - 2].close;
  const meta = {
    currency: u.currency ?? 'USD',
    symbol: sym,
    exchangeName: u.exchange ?? (u.crypto ? 'CCC' : 'NMS'),
    fullExchangeName: u.exchange ?? (u.crypto ? 'CCC' : 'NasdaqGS'),
    instrumentType: u.type,
    gmtoffset: gmt,
    regularMarketTime: Math.floor(now / 1000),
    regularMarketPrice: +price.toFixed(4),
    chartPreviousClose: +prev.toFixed(4),
    previousClose: +prev.toFixed(4),
    regularMarketDayHigh: +(Math.max(price, prev) * 1.006).toFixed(4),
    regularMarketDayLow: +(Math.min(price, prev) * 0.994).toFixed(4),
    regularMarketVolume: 1000000 + (hash(sym) % 5000000),
    fiftyTwoWeekHigh: Math.max(...s.slice(-252).map((x) => x.close / factorAfter(sym, iso(x.t)))),
    fiftyTwoWeekLow: Math.min(...s.slice(-252).map((x) => x.close / factorAfter(sym, iso(x.t)))),
    longName: u.name,
    shortName: u.name,
    marketState: 'REGULAR'
  };
  if (q.range === '1d' && q.interval && q.interval !== '1d') {
    const pts = [];
    const start = Math.floor(now / DAY) * DAY + openOffset;
    for (let t = start, i = 0; t <= Math.min(now, start + 6.5 * 3600 * 1000); t += 5 * 60000, i++) {
      pts.push([Math.floor(t / 1000), prev * (1 + Math.sin(i / 7 + hash(sym)) * 0.006 + (i / 78) * (price / prev - 1))]);
    }
    return { chart: { result: [{ meta, timestamp: pts.map((p) => p[0]), indicators: { quote: [{ close: pts.map((p) => p[1]) }] } }], error: null } };
  }
  let from = 0;
  let to = now + DAY;
  if (q.period1) from = Number(q.period1) * 1000;
  if (q.period2) to = Number(q.period2) * 1000;
  if (q.range) {
    const days = { '1d': 1, '5d': 5, '1mo': 31, '3mo': 92, '6mo': 183, '1y': 366, '5y': 1830, max: 99999 }[q.range] ?? 366;
    from = now - days * DAY;
  }
  const pts = s.filter((p) => p.t >= from - DAY && p.t < to);
  // Yahoo's close is split-adjusted: divide by every later split.
  const close = pts.map((p) => +(p.close / factorAfter(sym, iso(p.t))).toFixed(6));
  const events = {};
  if ((q.events ?? '').includes('split') && u.splits) {
    events.splits = {};
    for (const [d, x] of u.splits) {
      const t = Date.parse(d + 'T00:00:00Z') + openOffset;
      if (t >= from && t < to) events.splits[Math.floor(t / 1000)] = { date: Math.floor(t / 1000), numerator: x, denominator: 1, splitRatio: `${x}:1` };
    }
  }
  if ((q.events ?? '').includes('div')) {
    events.dividends = {};
    for (const dv of dividendsOf(sym)) {
      if (dv.t >= from && dv.t < to) {
        const t = Math.floor((dv.t + openOffset) / 1000);
        events.dividends[t] = { amount: +(dv.amount / factorAfter(sym, iso(dv.t))).toFixed(6), date: t };
      }
    }
  }
  return {
    chart: {
      result: [{ meta, timestamp: pts.map((p) => Math.floor((p.t + openOffset) / 1000)), events, indicators: { quote: [{ close }] } }],
      error: null
    }
  };
}

const HEADLINES = [
  '%s shares move as analysts weigh outlook',
  'What to watch for in %s earnings',
  '%s announces new product lineup',
  'Investors rotate into %s after strong quarter',
  'Is %s still a buy after its run?',
  '%s faces questions over margins'
];

function news(q, count) {
  const syms = Object.keys(U).filter((s) => s.toLowerCase() === q.toLowerCase() || U[s].name.toLowerCase().includes(q.toLowerCase()));
  const tag = syms[0] ?? q;
  const r = rng(hash(q + Math.floor(Date.now() / 3600000)));
  return Array.from({ length: Math.min(count, 6) }, (_, i) => ({
    uuid: `${tag}-${i}-${Math.floor(Date.now() / 3600000)}`,
    title: HEADLINES[i % HEADLINES.length].replace('%s', U[tag]?.name ?? tag),
    publisher: ['Reuters', 'Bloomberg', 'Barron’s', 'MarketWatch', 'Yahoo Finance'][i % 5],
    link: `https://example.com/news/${encodeURIComponent(tag)}/${i}`,
    providerPublishTime: Math.floor((Date.now() - (i * 5 + r() * 4) * 3600000) / 1000),
    relatedTickers: syms.length ? [syms[0]] : []
  }));
}

function quoteSummary(sym) {
  const u = U[sym];
  if (!u) return { quoteSummary: { result: null, error: { code: 'Not Found' } } };
  const r = {
    price: { longName: u.name, shortName: u.name, currency: u.currency ?? 'USD', exchangeName: u.exchange ?? (u.type === 'ETF' ? 'NYSEArca' : 'NasdaqGS'), quoteType: u.type },
    quoteType: { quoteType: u.type, longName: u.name },
    summaryDetail: {
      dividendYield: u.div ? { raw: (u.div * 4) / u.p } : {},
      dividendRate: u.div ? { raw: u.div * 4 } : {},
      trailingPE: u.type === 'EQUITY' ? { raw: 28.4 } : {},
      beta: u.type === 'EQUITY' ? { raw: 1.1 } : {},
      marketCap: { raw: 1e12 }
    },
    calendarEvents: {
      // Unconfirmed dates come as the first and last possible day. Funds have none.
      earnings: { earningsDate: u.type !== 'EQUITY' ? [] : (sym === 'NVDA' ? [18, 22] : [18]).map((d) => ({ raw: Math.floor((Date.now() + d * DAY) / 1000) })) },
      exDividendDate: u.div ? { raw: Math.floor((Date.now() + 9 * DAY) / 1000) } : {},
      dividendDate: u.div ? { raw: Math.floor((Date.now() + 23 * DAY) / 1000) } : {}
    }
  };
  if (u.type === 'EQUITY') {
    r.assetProfile = { sector: u.sector, industry: u.industry, country: u.country, website: `https://example.com/${sym}`, longBusinessSummary: `${u.name} is a company.` };
  }
  if (u.etf) {
    r.topHoldings = {
      stockPosition: { raw: u.etf === 'bond' ? 0 : 0.99 },
      bondPosition: { raw: u.etf === 'bond' ? 0.98 : 0 },
      holdings: ETF_TOP[u.etf].map(([s, n, w]) => ({ symbol: s, holdingName: n, holdingPercent: { raw: w } })),
      sectorWeightings: Object.entries(ETF_SECTORS[u.etf]).map(([k, v]) => ({ [k]: { raw: v } }))
    };
    r.fundProfile = { categoryName: u.category ?? 'Large Blend', feesExpensesInvestment: { annualReportExpenseRatio: { raw: 0.0003 } } };
  }
  r.insiderTransactions = {
    transactions:
      u.type === 'EQUITY'
        ? [
            { filerName: 'COOK TIMOTHY D', filerRelation: 'Chief Executive Officer', transactionText: 'Sale at price 190.12 - 192.40 per share.', startDate: { raw: Math.floor((Date.now() - 12 * DAY) / 1000) }, shares: { raw: 120000 }, value: { raw: 23000000 } },
            { filerName: 'LEVINSON ARTHUR D', filerRelation: 'Director', transactionText: 'Purchase at price 180.00 per share.', startDate: { raw: Math.floor((Date.now() - 40 * DAY) / 1000) }, shares: { raw: 5000 }, value: { raw: 900000 } },
            { filerName: 'ADAMS KATHERINE L', filerRelation: 'General Counsel', transactionText: 'Stock Award(Grant) at price 0.00 per share.', startDate: { raw: Math.floor((Date.now() - 70 * DAY) / 1000) }, shares: { raw: 20000 }, value: {} }
          ]
        : []
  };
  return { quoteSummary: { result: [r], error: null } };
}

function finnhub(path, q) {
  if (q.token === 'badkey') return [401, { error: 'Invalid API key' }];
  const sym = q.symbol;
  if (path === '/quote') {
    const u = U[sym];
    if (!u) return [200, { c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 }];
    const c = chart(sym, { range: '1d' }).chart.result[0].meta;
    return [200, { c: c.regularMarketPrice, pc: c.chartPreviousClose, d: c.regularMarketPrice - c.chartPreviousClose, dp: (c.regularMarketPrice / c.chartPreviousClose - 1) * 100, h: c.regularMarketDayHigh, l: c.regularMarketDayLow, o: c.chartPreviousClose, t: c.regularMarketTime }];
  }
  if (path === '/search') return [200, { result: Object.keys(U).filter((s) => s.includes(String(q.q).toUpperCase())).map((s) => ({ symbol: s, description: U[s].name, type: 'Common Stock' })) }];
  if (path === '/company-news') return [200, news(sym, 6).map((n, i) => ({ id: hash(n.uuid), headline: n.title, source: n.publisher, url: n.link, datetime: n.providerPublishTime, related: sym, summary: 'Summary.', image: '' }))];
  if (path === '/news') return [200, news('market', 6).map((n) => ({ id: hash(n.uuid), headline: n.title.replace('market', 'Markets'), source: n.publisher, url: n.link, datetime: n.providerPublishTime, related: '', summary: '' }))];
  if (path === '/stock/insider-transactions') {
    return [200, { symbol: sym, data: [
      { name: 'Doe Jane', share: 100000, change: -15000, filingDate: iso(Date.now() - 8 * DAY), transactionDate: iso(Date.now() - 10 * DAY), transactionCode: 'S', transactionPrice: 190.5 },
      { name: 'Roe Richard', share: 40000, change: 2500, filingDate: iso(Date.now() - 30 * DAY), transactionDate: iso(Date.now() - 32 * DAY), transactionCode: 'P', transactionPrice: 175.2 },
      { name: 'Poe Edgar', share: 9000, change: 3000, filingDate: iso(Date.now() - 50 * DAY), transactionDate: iso(Date.now() - 52 * DAY), transactionCode: 'A', transactionPrice: 0 }
    ] }];
  }
  return [404, { error: 'Not found' }];
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const q = Object.fromEntries(url.searchParams);
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const p = url.pathname;
  try {
    if (p.startsWith('/yahoo-fc')) return send(404, 'Not found', { 'Set-Cookie': 'A3=mock-cookie; Path=/; HttpOnly' });
    if (p === '/yahoo/v1/test/getcrumb') return (req.headers.cookie ?? '').includes('A3=') ? send(200, 'mockcrumb') : send(401, 'Unauthorized');
    let m = p.match(/^\/yahoo\/v8\/finance\/chart\/(.+)$/);
    if (m) {
      const body = chart(decodeURIComponent(m[1]), q);
      return send(body.chart.result ? 200 : 404, body);
    }
    if (p === '/yahoo/v1/finance/search') {
      const term = String(q.q ?? '');
      const quotes = Object.keys(U)
        .filter((s) => s.toLowerCase().startsWith(term.toLowerCase()) || U[s].name.toLowerCase().includes(term.toLowerCase()))
        .slice(0, Number(q.quotesCount ?? 8))
        .map((s) => ({ symbol: s, shortname: U[s].name, longname: U[s].name, quoteType: U[s].type, exchDisp: U[s].exchange ?? (U[s].crypto ? 'CCC' : 'NASDAQ') }));
      return send(200, { quotes: Number(q.quotesCount) === 0 ? [] : quotes, news: Number(q.newsCount) ? news(term, Number(q.newsCount)) : [] });
    }
    m = p.match(/^\/yahoo\/v10\/finance\/quoteSummary\/(.+)$/);
    if (m) {
      if (q.crumb !== 'mockcrumb') return send(401, { finance: { error: { code: 'Unauthorized' } } });
      const body = quoteSummary(decodeURIComponent(m[1]));
      return send(body.quoteSummary.result ? 200 : 404, body);
    }
    m = p.match(/^\/finnhub\/api\/v1(\/.*)$/);
    if (m) {
      const [status, body] = finnhub(m[1], q);
      return send(status, body);
    }
    send(404, { error: 'unknown mock route ' + p });
  } catch (e) {
    send(500, { error: String(e) });
  }
}).listen(PORT, () => console.log(`[mock] Yahoo + Finnhub stand-in on http://localhost:${PORT}`));
