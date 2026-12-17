import type { Conflict, Flashpoint } from '@/lib/geopolitics';
import type { Shipping } from '@/lib/chokepoints';
import type { DebtStats, PopulationStats } from '@/lib/country-stats';

/** Response of /api/world-monitor. */
export interface WorldPayload {
  ok: boolean;
  generatedAt: string;
  geopolitics: {
    reviewed: string;
    conflicts: Conflict[];
    flashpoints: Flashpoint[];
    markets: { vix: number | null; gold1m: number | null; brent1m: number | null; defense1m: number | null; dollar1m: number | null } | null;
  };
  shipping: Shipping | null;
  debt: DebtStats | null;
  population: PopulationStats | null;
}

export type Tab = 'geopolitics' | 'shipping' | 'debt' | 'population';

export const MINUS = '−';
export const signed = (n: number, digits = 1) => `${n > 0 ? '+' : n < 0 ? MINUS : ''}${Math.abs(n).toFixed(digits)}`;
export const fmtDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const LABEL = 'ep-mono text-[10px] uppercase tracking-[0.14em] text-slate-500';

// How far a passage is from its norm, in the colours used on the map and in the table.
export function trafficTone(vsNorm: number | null): { color: string; label: string } {
  if (vsNorm == null) return { color: '#64748b', label: 'No norm' };
  if (vsNorm <= -25) return { color: '#f87171', label: 'Far below norm' };
  if (vsNorm <= -10) return { color: '#fbbf24', label: 'Below norm' };
  if (vsNorm >= 10) return { color: '#60a5fa', label: 'Above norm' };
  return { color: '#34d399', label: 'Near norm' };
}

// ── Country metrics: one definition drives a table column and the map layer ──

export interface Metric {
  key: string;
  label: string;
  /** Column header. */
  short: string;
  tip: string;
  fmt: (v: number) => string;
  /** Colour stops over [zmin, zmax], lowest first. */
  scale: Array<[number, string]>;
  zmin: number;
  zmax: number;
  /** Values labelled on the legend, and how to write them there. */
  ticks: number[];
  tick: (v: number) => string;
  /** Values span orders of magnitude: the map is coloured on a log scale. */
  log?: boolean;
  /** Colour the figure by its sign (green above zero, red below). */
  signedTone?: boolean;
  /** For signed figures where a rise is the adverse direction. */
  invertTone?: boolean;
}

const plain = (v: number) => String(v);
const compact = (v: number) => (v >= 1e9 ? `${v / 1e9}B` : v >= 1e6 ? `${v / 1e6}M` : v >= 1e3 ? `${v / 1e3}K` : String(v));
const fmtUsdBn = (bn: number) => (bn >= 1000 ? `$${(bn / 1000).toFixed(2)}T` : bn >= 1 ? `$${bn.toFixed(1)}B` : `$${(bn * 1000).toFixed(0)}M`);
const SEQ_DEBT: Array<[number, string]> = [[0, '#14283a'], [0.35, '#2f6f8f'], [0.65, '#c9a227'], [1, '#e2574c']];
const SEQ_BLUE: Array<[number, string]> = [[0, '#131c2b'], [0.5, '#2f5d9b'], [1, '#9cc4ff']];
const SEQ_VIOLET: Array<[number, string]> = [[0, '#161b2e'], [0.5, '#5b4ea3'], [1, '#d4bbff']];
const DIVERGING: Array<[number, string]> = [[0, '#e2574c'], [0.5, '#232a36'], [1, '#34d399']];

export const DEBT_METRICS = (year: number, estimateYear: number): Metric[] => [
  { key: 'pct', label: `Gross government debt, % of GDP, ${year}`, short: `% GDP ${year}`, tip: `General government gross debt as a share of GDP, ${year}`, fmt: (v) => v.toFixed(1), scale: SEQ_DEBT, zmin: 0, zmax: 160, ticks: [0, 40, 80, 120, 160], tick: plain },
  { key: 'pctEstimate', label: `Gross government debt, % of GDP, ${estimateYear} (IMF estimate)`, short: `${estimateYear} est.`, tip: `IMF estimate for ${estimateYear}`, fmt: (v) => v.toFixed(1), scale: SEQ_DEBT, zmin: 0, zmax: 160, ticks: [0, 40, 80, 120, 160], tick: plain },
  { key: 'change5y', label: `Change in debt, ${year - 5}–${year}, percentage points of GDP`, short: '5Y chg', tip: `Change from ${year - 5} to ${year}, in percentage points of GDP`, fmt: (v) => signed(v, 1), scale: [[0, '#34d399'], [0.5, '#232a36'], [1, '#e2574c']], zmin: -30, zmax: 30, ticks: [-30, -15, 0, 15, 30], tick: (v) => signed(v, 0), signedTone: true, invertTone: true },
  { key: 'usdBn', label: `Gross government debt, US dollars, ${year}`, short: 'Debt, USD', tip: `Debt ratio × GDP in current US dollars, ${year}`, fmt: fmtUsdBn, scale: SEQ_BLUE, zmin: 1, zmax: 40000, ticks: [1, 10, 100, 1000, 10000], tick: (bn) => (bn >= 1000 ? `$${bn / 1000}T` : `$${bn}B`), log: true },
  { key: 'perCapita', label: `Gross government debt per person, US dollars, ${year}`, short: 'Per person', tip: `Debt in US dollars divided by population, ${year}`, fmt: (v) => `$${Math.round(v).toLocaleString('en-US')}`, scale: SEQ_BLUE, zmin: 100, zmax: 150000, ticks: [100, 1000, 10000, 100000], tick: (v) => `$${compact(v)}`, log: true },
];

export const POPULATION_METRICS = (year: number, fertilityYear: number | null): Metric[] => [
  { key: 'population', label: `Population, ${year}`, short: `Population ${year}`, tip: `Total population, ${year}`, fmt: (v) => Math.round(v).toLocaleString('en-US'), scale: SEQ_BLUE, zmin: 100000, zmax: 1500000000, ticks: [1e5, 1e6, 1e7, 1e8, 1e9], tick: compact, log: true },
  { key: 'growth', label: `Population growth, % a year, ${year}`, short: 'Growth', tip: `Annual population growth, ${year}`, fmt: (v) => `${signed(v, 2)}%`, scale: DIVERGING, zmin: -3, zmax: 3, ticks: [-3, -1.5, 0, 1.5, 3], tick: (v) => `${signed(v, v % 1 ? 1 : 0)}%`, signedTone: true },
  { key: 'aged65', label: `Population aged 65 and over, % of total, ${year}`, short: 'Aged 65+', tip: `Share of the population aged 65 and over, ${year}`, fmt: (v) => `${v.toFixed(1)}%`, scale: SEQ_VIOLET, zmin: 0, zmax: 30, ticks: [0, 10, 20, 30], tick: (v) => `${v}%` },
  { key: 'fertility', label: `Fertility, births per woman${fertilityYear ? `, ${fertilityYear}` : ''}`, short: 'Fertility', tip: `Births per woman${fertilityYear ? `, ${fertilityYear}` : ''}. About 2.1 keeps a population stable`, fmt: (v) => v.toFixed(2), scale: [[0, '#d08a3c'], [0.3, '#232a36'], [1, '#2fb5a5']], zmin: 0.7, zmax: 5.4, ticks: [1, 2.1, 3, 4, 5], tick: plain },
];
