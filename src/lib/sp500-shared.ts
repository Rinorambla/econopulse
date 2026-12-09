// Types and constants shared by the S&P 500 heat map API and its UI.

export type HeatPeriod = 'd1' | 'w1' | 'm1' | 'm3' | 'm6' | 'ytd' | 'y1';

export const HEAT_PERIODS: Array<{ key: HeatPeriod; label: string; long: string }> = [
  { key: 'd1', label: '1D', long: '1 day' },
  { key: 'w1', label: '1W', long: '1 week' },
  { key: 'm1', label: '1M', long: '1 month' },
  { key: 'm3', label: '3M', long: '3 months' },
  { key: 'm6', label: '6M', long: '6 months' },
  { key: 'ytd', label: 'YTD', long: 'year to date' },
  { key: 'y1', label: '1Y', long: '1 year' },
];

/** The eleven sectors, named as on the rest of the site, with their Select Sector SPDR fund. */
export const SP500_SECTOR_FUNDS: Array<{ sector: string; etf: string }> = [
  { sector: 'Technology', etf: 'XLK' },
  { sector: 'Financial', etf: 'XLF' },
  { sector: 'Healthcare', etf: 'XLV' },
  { sector: 'Consumer Discretionary', etf: 'XLY' },
  { sector: 'Communication', etf: 'XLC' },
  { sector: 'Industrials', etf: 'XLI' },
  { sector: 'Consumer Staples', etf: 'XLP' },
  { sector: 'Energy', etf: 'XLE' },
  { sector: 'Utilities', etf: 'XLU' },
  { sector: 'Real Estate', etf: 'XLRE' },
  { sector: 'Materials', etf: 'XLB' },
];

export type PeriodReturns = Record<HeatPeriod, number | null>;

export interface HeatStock {
  /** Ticker as used across the site (share classes with a dash: BRK-B). */
  symbol: string;
  /** Company name as printed in the fund's holdings file. */
  name: string;
  sector: string;
  /** Weight in the S&P 500 today, in percent. */
  weight: number;
  /** Weight in the sector's fund today, in percent. */
  sectorWeight: number;
  price: number;
  /** Price return over each period, in percent. */
  perf: PeriodReturns;
}

export interface Sp500Heatmap {
  /** Trading session the prices belong to (YYYY-MM-DD). */
  session: string;
  /** When the prices were read (ISO). */
  updatedAt: string;
  /** Date of the holdings files the constituents and share counts come from (YYYY-MM-DD). */
  holdingsAsOf: string;
  /** 'live' when the holdings were downloaded today, 'saved' when the bundled copy is in use. */
  holdingsSource: 'live' | 'saved';
  /** Return of the S&P 500 index itself over each period. */
  index: PeriodReturns;
  stocks: HeatStock[];
}

/**
 * Each stock's share of the index's move over a period, in percentage points:
 * its weight at the start of the period times its return. Start weights are
 * rebuilt from today's weights, so the figures assume today's constituents and
 * share counts throughout the period.
 */
export function indexImpact(stocks: HeatStock[], period: HeatPeriod, weightOf: (s: HeatStock) => number = (s) => s.weight): Map<string, number> {
  const start: Array<[HeatStock, number, number]> = [];
  let total = 0;
  for (const s of stocks) {
    const r = s.perf[period];
    if (r == null || r <= -100) continue;
    const w = weightOf(s) / (1 + r / 100);
    start.push([s, w, r]);
    total += w;
  }
  const out = new Map<string, number>();
  if (total <= 0) return out;
  for (const [s, w, r] of start) out.set(s.symbol, (w / total) * r);
  return out;
}
