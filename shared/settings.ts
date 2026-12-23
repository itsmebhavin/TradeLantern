import type { CostBasisMethod } from './engine/types';

export interface UserSettings {
  baseCurrency: string;
  timeZone: string;
  locale: string;
  theme: 'system' | 'light' | 'dark';
  /** Hide amounts on screen (percentages stay visible). */
  privacy: boolean;
  defaultCostBasisMethod: CostBasisMethod;
  /** The account the account filter starts on at each visit; null for all accounts. */
  defaultAccount: string | null;
  benchmarks: string[];
  tickerTape: string[];
  showTickerTape: boolean;
  tickerSpeed: 'slow' | 'medium' | 'fast';
  fire: {
    annualExpenses: number;
    monthlySavings: number;
    expectedReturn: number;
    inflation: number;
    withdrawalRate: number;
    currentAge: number | null;
  };
  emergencyFundMonths: number;
  monthlyExpenses: number;
  /** Target share of total (investments + cash) per asset class, e.g. { EQUITY: 0.8, FIXED_INCOME: 0.15, LIQUIDITY: 0.05 }. */
  targets: Record<string, number>;
  xray: {
    maxHoldingPct: number;
    maxTop5Pct: number;
    maxSectorPct: number;
    maxCountryPct: number;
    maxAccountPct: number;
    maxCurrencyPct: number;
    maxFeeRatioPct: number;
    maxCashPct: number;
    /** Percentage points an asset class may drift from its target. */
    maxDriftPct: number;
    disabled: string[];
  };
}

export const DEFAULT_SETTINGS: UserSettings = {
  baseCurrency: 'USD',
  timeZone: 'UTC',
  locale: 'en-US',
  theme: 'system',
  privacy: false,
  defaultCostBasisMethod: 'FIFO',
  defaultAccount: null,
  benchmarks: ['SPY'],
  tickerTape: ['^GSPC', '^IXIC', '^DJI', '^RUT', '^VIX', '^TNX', 'GC=F', 'CL=F', 'BTC-USD', 'EURUSD=X'],
  showTickerTape: true,
  tickerSpeed: 'slow',
  fire: {
    annualExpenses: 40000,
    monthlySavings: 1500,
    expectedReturn: 0.07,
    inflation: 0.025,
    withdrawalRate: 0.04,
    currentAge: null
  },
  emergencyFundMonths: 6,
  monthlyExpenses: 0,
  targets: {},
  xray: {
    maxHoldingPct: 0.2,
    maxTop5Pct: 0.6,
    maxSectorPct: 0.4,
    maxCountryPct: 0.75,
    maxAccountPct: 0.6,
    maxCurrencyPct: 0.8,
    maxFeeRatioPct: 0.01,
    maxCashPct: 0.2,
    maxDriftPct: 0.05,
    disabled: []
  }
};

export function mergeSettings(raw: Partial<UserSettings> | null | undefined): UserSettings {
  const r = raw ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...r,
    fire: { ...DEFAULT_SETTINGS.fire, ...(r.fire ?? {}) },
    targets: { ...(r.targets ?? {}) },
    xray: { ...DEFAULT_SETTINGS.xray, ...(r.xray ?? {}) }
  };
}

export const CURRENCIES = [
  'USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'NZD', 'JPY', 'CNY', 'HKD', 'SGD', 'INR', 'SEK', 'NOK', 'DKK',
  'PLN', 'CZK', 'HUF', 'ZAR', 'BRL', 'MXN', 'KRW', 'TWD', 'ILS', 'TRY', 'THB', 'IDR', 'MYR', 'PHP', 'AED', 'SAR'
];

/** Currencies quoted in minor units on some exchanges, and their major unit. */
export const MINOR_UNITS: Record<string, { major: string; divisor: number }> = {
  GBp: { major: 'GBP', divisor: 100 },
  GBX: { major: 'GBP', divisor: 100 },
  ZAc: { major: 'ZAR', divisor: 100 },
  ZAC: { major: 'ZAR', divisor: 100 },
  ILA: { major: 'ILS', divisor: 100 },
  USX: { major: 'USD', divisor: 100 }
};

export function normalizeCurrency(currency: string | null | undefined): { currency: string; divisor: number } {
  const c = (currency ?? '').trim();
  const m = MINOR_UNITS[c];
  if (m) return { currency: m.major, divisor: m.divisor };
  return { currency: c.toUpperCase(), divisor: 1 };
}
