// Types shared by the calculation engine, the server and the UI.

export type ActivityType =
  | 'BUY'
  | 'SELL'
  | 'DIVIDEND'
  | 'INTEREST'
  | 'FEE'
  | 'LIABILITY'
  | 'DEPOSIT'
  | 'WITHDRAWAL';

export const ACTIVITY_TYPES: ActivityType[] = [
  'BUY',
  'SELL',
  'DIVIDEND',
  'INTEREST',
  'FEE',
  'LIABILITY',
  'DEPOSIT',
  'WITHDRAWAL'
];

/** How a sell picks which shares it sold. */
export type CostBasisMethod = 'FIFO' | 'LIFO' | 'HIFO' | 'AVERAGE' | 'SPECIFIC';

export const COST_BASIS_METHODS: { id: CostBasisMethod; label: string; help: string }[] = [
  { id: 'FIFO', label: 'FIFO', help: 'First in, first out. The oldest shares are sold first. The US default.' },
  { id: 'LIFO', label: 'LIFO', help: 'Last in, first out. The newest shares are sold first.' },
  { id: 'HIFO', label: 'Highest cost first', help: 'The most expensive shares are sold first, which usually gives the smallest taxable gain.' },
  { id: 'AVERAGE', label: 'Average cost', help: 'Every share costs the average price paid. What Ghostfolio uses; common for mutual funds and outside the US.' },
  { id: 'SPECIFIC', label: 'Specific lots', help: 'You choose the lots on each sell. Anything you leave unchosen is sold FIFO.' }
];

/**
 * BALANCES: cash is whatever balance you last recorded (Ghostfolio's model).
 * LEDGER: cash is your last recorded balance plus every deposit, buy, sell,
 * dividend, fee and withdrawal since then.
 */
export type CashMode = 'BALANCES' | 'LEDGER';

export type AssetClass =
  | 'EQUITY'
  | 'FIXED_INCOME'
  | 'REAL_ESTATE'
  | 'COMMODITY'
  | 'LIQUIDITY'
  | 'ALTERNATIVE_INVESTMENT';

export type AssetSubClass =
  | 'STOCK'
  | 'ETF'
  | 'MUTUALFUND'
  | 'BOND'
  | 'CRYPTOCURRENCY'
  | 'PRECIOUS_METAL'
  | 'COMMODITY'
  | 'PRIVATE_EQUITY'
  | 'COLLECTIBLE'
  | 'CASH'
  | 'LOAN';

export interface EngineActivity {
  id: string;
  accountId: string;
  type: ActivityType;
  /** `${dataSource}:${symbol}`; null for cash-only activities (deposits, account fees, account interest). */
  assetKey: string | null;
  /** Trade date, YYYY-MM-DD, in the user's time zone. */
  date: string;
  /** Sort key within a day (time of day, then entry order). */
  order: number;
  /** True when the time of day was recorded, so `order` is the real order of trades that day. */
  timed?: boolean;
  quantity: number;
  unitPrice: number;
  fee: number;
  /** Currency the price and fee are in (major unit, e.g. GBP not GBp). */
  currency: string;
  /** Optional exact rate from the activity currency to the base currency (e.g. your broker's rate). */
  fxRate?: number | null;
  /** For SPECIFIC cost basis: which lots this sell closes, by buy-activity id. */
  lotSelection?: { lotId: string; quantity: number }[] | null;
}

/** A loss the broker did not allow under the wash-sale rule, added to the cost of the shares held on `date`. */
export interface WashSale {
  id: string;
  accountId: string;
  assetKey: string;
  date: string;
  /** In the asset currency. */
  amount: number;
}

export interface EngineAccount {
  id: string;
  name: string;
  currency: string;
  costBasisMethod: CostBasisMethod;
  cashMode: CashMode;
  /** Recorded cash balances in the account currency. */
  balances: { date: string; value: number }[];
}

export interface EngineAsset {
  key: string;
  symbol: string;
  dataSource: string;
  name: string;
  currency: string;
  assetClass: AssetClass | null;
  assetSubClass: AssetSubClass | null;
}

/** A stock split: `ratio` new shares for every old share (8 for an 8-for-1 split, 0.1 for a 1-for-10 reverse split). */
export interface Split {
  date: string;
  ratio: number;
}

export interface PricePoint {
  date: string;
  /** Close as traded on that day (not split-adjusted), in the asset currency. */
  close: number;
}

export interface LiveQuote {
  price: number;
  previousClose?: number | null;
  time?: number;
}

export interface EngineInput {
  baseCurrency: string;
  accounts: EngineAccount[];
  assets: Record<string, EngineAsset>;
  activities: EngineActivity[];
  washSales?: WashSale[];
  splits: Record<string, Split[]>;
  prices: Record<string, PricePoint[]>;
  /** Daily FX closes keyed by pair, e.g. "EURUSD" = USD per 1 EUR. */
  fx: Record<string, PricePoint[]>;
  live?: Record<string, LiveQuote>;
  /** Last day to calculate (normally today). */
  endDate: string;
  /** Dates at which to record per-holding snapshots (for period contributions). */
  checkpoints?: string[];
  /** Produce a day-by-day series for this one asset (holding detail chart). */
  trackAsset?: string | null;
}

export interface Lot {
  id: string;
  accountId: string;
  assetKey: string;
  date: string;
  /** Open quantity, in today's units (after splits). */
  quantity: number;
  /** Quantity bought, in the units of the buy day. */
  originalQuantity: number;
  /** Remaining cost in the asset currency, fees included. */
  costAsset: number;
  /** Remaining cost in the base currency at the buy-day exchange rate, fees included. */
  costBase: number;
}

export interface MatchedLot {
  lotId: string;
  lotDate: string;
  quantity: number;
  costBase: number;
  costAsset: number;
  proceedsBase: number;
  gainBase: number;
  term: 'SHORT' | 'LONG';
}

export interface RealizedEvent {
  activityId: string;
  accountId: string;
  assetKey: string;
  date: string;
  quantity: number;
  proceedsAsset: number;
  proceedsBase: number;
  costAsset: number;
  costBase: number;
  gainAsset: number;
  gainBase: number;
  shortTermGainBase: number;
  longTermGainBase: number;
  method: CostBasisMethod;
  lots: MatchedLot[];
}

export interface IncomeEvent {
  activityId: string;
  accountId: string;
  assetKey: string | null;
  date: string;
  type: 'DIVIDEND' | 'INTEREST';
  grossBase: number;
  /** Withholding tax or fee taken from the payment. */
  feeBase: number;
  netBase: number;
  netAsset: number;
  /** Amount per share, or null when the recorded quantity is not the number of shares held. */
  perShare: number | null;
}

export interface DayPoint {
  date: string;
  /** Market value of holdings (not cash, not liabilities), base currency. */
  value: number;
  /** Cost basis of open lots, base currency. */
  cost: number;
  /** Money put into holdings that day (buys incl. fees). */
  inflow: number;
  /** Money taken out of holdings that day (sell proceeds after fees). */
  outflow: number;
  /** Dividends and interest from holdings, after withholding, minus fees charged to holdings. */
  income: number;
  /** All fees paid that day (buy, sell, dividend and standalone fees). */
  fees: number;
  /** Realized gain that day. */
  realized: number;
  cash: number;
  liabilities: number;
  netWorth: number;
  /** Deposits minus withdrawals that day (cash accounts), base currency. */
  deposits: number;
  /** Cumulative time-weighted growth factor of holdings (total return), starts at 1. */
  twr: number;
  /** Same, ignoring dividends and interest (price return). */
  twrPrice: number;
}

export interface HoldingSnapshot {
  value: number;
  cost: number;
  cumInflow: number;
  cumOutflow: number;
  cumIncome: number;
  cumRealized: number;
  quantity: number;
}

export interface Holding {
  assetKey: string;
  asset: EngineAsset;
  quantity: number;
  /** Price used for valuation, asset currency. */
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
  /** Unrealized + realized + income. */
  totalReturnBase: number;
  /** totalReturnBase / totalInvestedBase */
  totalReturnPct: number;
  /** Lifetime time-weighted return of this holding. */
  twr: number;
  dayChangeBase: number;
  dayChangePct: number;
  firstBuyDate: string | null;
  accounts: { accountId: string; quantity: number; costBase: number; valueBase: number }[];
  lots: Lot[];
  isClosed: boolean;
  /** Lifetime money in (buys), money out (sells) and income net of holding fees, base currency. */
  cumInflow: number;
  cumOutflow: number;
  cumIncome: number;
  snapshots: Record<string, HoldingSnapshot>;
}

export interface AssetDay {
  date: string;
  quantity: number;
  price: number | null;
  valueBase: number;
  avgCostAsset: number | null;
}

export type WarningCode =
  | 'OVERSELL'
  | 'NO_PRICE'
  | 'STALE_PRICE'
  | 'NO_FX'
  | 'UNKNOWN_ACCOUNT'
  | 'UNKNOWN_ASSET'
  | 'BAD_LOT_SELECTION'
  | 'UNUSED_WASH_SALE';

export interface EngineWarning {
  code: WarningCode;
  message: string;
  activityId?: string;
  assetKey?: string;
  date?: string;
}

export interface EngineResult {
  baseCurrency: string;
  startDate: string | null;
  endDate: string;
  days: DayPoint[];
  holdings: Holding[];
  closedHoldings: Holding[];
  liabilities: { assetKey: string; name: string; valueBase: number }[];
  cash: { accountId: string; currency: string; balance: number; balanceBase: number }[];
  realized: RealizedEvent[];
  /** Wash-sale adjustments that were applied, in the base currency. */
  washSales: { accountId: string; assetKey: string; date: string; amountBase: number }[];
  income: IncomeEvent[];
  assetDays: AssetDay[];
  warnings: EngineWarning[];
}
