// Country → region and market type, for allocation by region and developed/emerging split.
// Market classification follows the common MSCI developed/emerging lists.

const DEVELOPED: Record<string, string> = {
  'United States': 'North America',
  Canada: 'North America',
  'United Kingdom': 'Europe',
  Ireland: 'Europe',
  Germany: 'Europe',
  France: 'Europe',
  Netherlands: 'Europe',
  Switzerland: 'Europe',
  Sweden: 'Europe',
  Denmark: 'Europe',
  Norway: 'Europe',
  Finland: 'Europe',
  Belgium: 'Europe',
  Austria: 'Europe',
  Spain: 'Europe',
  Italy: 'Europe',
  Portugal: 'Europe',
  Luxembourg: 'Europe',
  Israel: 'Middle East',
  Japan: 'Asia-Pacific',
  Australia: 'Asia-Pacific',
  'New Zealand': 'Asia-Pacific',
  'Hong Kong': 'Asia-Pacific',
  Singapore: 'Asia-Pacific',
  Bermuda: 'North America',
  Jersey: 'Europe',
  Guernsey: 'Europe',
  'Cayman Islands': 'North America'
};

const EMERGING: Record<string, string> = {
  China: 'Asia-Pacific',
  Taiwan: 'Asia-Pacific',
  India: 'Asia-Pacific',
  'South Korea': 'Asia-Pacific',
  Korea: 'Asia-Pacific',
  Indonesia: 'Asia-Pacific',
  Malaysia: 'Asia-Pacific',
  Thailand: 'Asia-Pacific',
  Philippines: 'Asia-Pacific',
  Vietnam: 'Asia-Pacific',
  Brazil: 'Latin America',
  Mexico: 'Latin America',
  Chile: 'Latin America',
  Colombia: 'Latin America',
  Peru: 'Latin America',
  Argentina: 'Latin America',
  'South Africa': 'Africa',
  Nigeria: 'Africa',
  Egypt: 'Africa',
  Kenya: 'Africa',
  'Saudi Arabia': 'Middle East',
  'United Arab Emirates': 'Middle East',
  Qatar: 'Middle East',
  Kuwait: 'Middle East',
  Turkey: 'Europe',
  Poland: 'Europe',
  Greece: 'Europe',
  Hungary: 'Europe',
  'Czech Republic': 'Europe',
  Russia: 'Europe'
};

export function regionOf(country: string): string {
  return DEVELOPED[country] ?? EMERGING[country] ?? 'Other';
}

export function marketOf(country: string): 'Developed' | 'Emerging' | 'Other' {
  if (country in DEVELOPED) return 'Developed';
  if (country in EMERGING) return 'Emerging';
  return 'Other';
}

export const ASSET_CLASS_LABELS: Record<string, string> = {
  EQUITY: 'Equity',
  FIXED_INCOME: 'Fixed income',
  REAL_ESTATE: 'Real estate',
  COMMODITY: 'Commodities',
  LIQUIDITY: 'Cash',
  ALTERNATIVE_INVESTMENT: 'Alternatives'
};

export const ASSET_SUB_CLASS_LABELS: Record<string, string> = {
  STOCK: 'Stocks',
  ETF: 'ETFs',
  MUTUALFUND: 'Mutual funds',
  BOND: 'Bonds',
  CRYPTOCURRENCY: 'Crypto',
  PRECIOUS_METAL: 'Precious metals',
  COMMODITY: 'Commodities',
  PRIVATE_EQUITY: 'Private equity',
  COLLECTIBLE: 'Collectibles',
  CASH: 'Cash',
  LOAN: 'Loans'
};
