// Response shapes from the server, as the UI uses them.
import type { EngineWarning, Lot, PeriodSummary, RealizedEvent, IncomeEvent, AssetDay } from '../../shared/engine';
import type { AssetEvent, AssetProfileData, InsiderTransaction, NewsItem, Quote } from '../../shared/market';

export interface AssetLite {
  key: string;
  symbol: string;
  dataSource: string;
  name: string;
  currency: string;
  assetClass: string | null;
  assetSubClass: string | null;
}

export interface HoldingRow {
  assetKey: string;
  asset: AssetLite;
  quantity: number;
  price: number;
  priceDate: string | null;
  priceSource: 'LIVE' | 'MARKET' | 'TRADE' | 'NONE';
  previousClose: number | null;
  valueAsset: number;
  valueBase: number;
  costAsset: number;
  costBase: number;
  avgCostAsset: number;
  unrealizedAsset: number;
  unrealizedBase: number;
  realizedBase: number;
  incomeBase: number;
  feesBase: number;
  totalInvestedBase: number;
  totalReturnBase: number;
  totalReturnPct: number;
  twr: number;
  dayChangeBase: number;
  dayChangePct: number;
  firstBuyDate: string | null;
  accounts: { accountId: string; quantity: number; costBase: number; valueBase: number }[];
  isClosed: boolean;
  lotCount: number;
  fxToBase: number | null;
  contribution: number;
}

export interface Summary {
  baseCurrency: string;
  asOf: string;
  startDate: string | null;
  totals: {
    netWorth: number;
    holdingsValue: number;
    cash: number;
    liabilities: number;
    costBasis: number;
    unrealized: number;
    unrealizedPct: number;
    dayChange: number;
    dayChangePct: number;
    realized: number;
    income: number;
    fees: number;
    netGain: number;
    twr: number;
    mwrAnnualized: number | null;
  };
  period: PeriodSummary & { maxDrawdown: { drawdown: number; peak: string | null; trough: string | null }; volatility: number | null };
  holdings: HoldingRow[];
  closedHoldings: HoldingRow[];
  cash: { accountId: string; name: string; currency: string; balance: number; balanceBase: number }[];
  liabilities: { assetKey: string; name: string; valueBase: number }[];
  accounts: { id: string; name: string; holdingsValue: number; cash: number; value: number }[];
  warnings: EngineWarning[];
}

export interface ChartData {
  baseCurrency: string;
  baseline: string;
  dates: string[];
  value: number[];
  netWorth: number[];
  cost: number[];
  cash: number[];
  twr: number[];
  twrPrice: number[];
  deposits: number[];
  benchmarks: { symbol: string; values: (number | null)[] }[];
}

export interface Bucket {
  key: string;
  label: string;
  value: number;
}

export interface AllocationData {
  baseCurrency: string;
  holdingsValue: number;
  cash: number;
  total: number;
  liabilities: number;
  dims: Record<string, Bucket[]>;
}

export interface Activity {
  id: string;
  accountId: string;
  accountName: string | null;
  type: string;
  dataSource: string | null;
  symbol: string | null;
  assetName: string | null;
  date: string;
  time: string | null;
  quantity: number;
  unitPrice: number;
  fee: number;
  currency: string;
  fxRate: number | null;
  comment: string | null;
  lotSelection: { lotId: string; quantity: number }[] | null;
  isDraft: boolean;
  tags: string[];
  value: number;
}

export interface Account {
  id: string;
  name: string;
  currency: string;
  platformId: string | null;
  platformName: string | null;
  costBasisMethod: string;
  cashMode: string;
  isExcluded: boolean;
  comment: string | null;
  activityCount: number;
  balances: { id: string; date: string; value: number; comment: string | null }[];
}

export interface AssetDetail {
  asset: AssetLite & { sector: string | null; industry: string | null; country: string | null; sectors: { name: string; weight: number }[]; countries: { name: string; weight: number }[]; topHoldings: { symbol: string | null; name: string; weight: number }[]; exchange: string | null; url: string | null };
  overrides: Record<string, unknown>;
  quote: Quote | null;
  profile: AssetProfileData | null;
  holding: (HoldingRow & { lots: Lot[] }) | null;
  lots: (Lot & { accountName: string })[];
  realized: (RealizedEvent & { accountName: string })[];
  washSales: { id: string; accountId: string; accountName: string; date: string; amount: number }[];
  income: IncomeEvent[];
  days: AssetDay[];
  splits: { date: string; ratio: number; source: string }[];
  dividends: { date: string; amount: number }[];
  inWatchlist: boolean;
  warnings: EngineWarning[];
}

export type { NewsItem, InsiderTransaction, AssetEvent, Quote };
