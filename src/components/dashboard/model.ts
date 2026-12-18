// Data model and formatting for the dashboard screener.

export interface AiSignal {
  momentum: number;
  relativeStrength: number;
  volatility: 'Low' | 'Normal' | 'High' | 'Extreme';
  breakout: boolean;
  meanReversion: 'Overbought' | 'Oversold' | 'Neutral';
  compositeScore: number;
  label: 'STRONG BUY' | 'BUY' | 'HOLD' | 'SELL' | 'STRONG SELL';
  rationale: string;
  version: string;
}

/** One instrument as returned by /api/dashboard-data. */
export interface MarketData {
  ticker: string;
  name: string;
  performance: string;
  price?: string;
  change?: string;
  volume?: string;
  rawVolume?: number;
  trend: string;
  demandSupply: string;
  sector?: string;
  category?: string;
  aiSignal?: AiSignal;
  previousClose?: number;
  dayHigh?: number;
  dayLow?: number;
  /** 0 = at the session low, 1 = at the session high. */
  rangePosition?: number;
  /** Average daily volume over three months. */
  avgVolume?: number;
  /** Session volume ÷ average daily volume. */
  relVolume?: number;
  ma50?: number;
  ma200?: number;
}

export interface Row extends MarketData {
  /** False when the feed returned no price: every derived figure is then blank. */
  quoted: boolean;
  priceNum: number | null;
  changeNum: number | null;
  /** Change on the previous close, percent. */
  perf: number | null;
  /** Session volume in shares. */
  vol: number | null;
  dex: number | null;
  /** Percentile of today's change within the universe (0-100). */
  rs: number;
}

// Options analytics for one ticker, computed server-side from real chain data
// (OCC open interest + Yahoo chains). 'unavailable' = no listed options / no data.
export interface OptMetrics {
  dataSource: 'live' | 'unavailable';
  putCallRatioVol: string | null;
  putCallRatioOI: string | null;
  gammaExposure: number | null;
  gammaLabel: 'Low' | 'Medium' | 'High' | 'Extreme' | null;
  callSkew: 'Call Skew' | 'Put Skew' | 'Neutral' | null;
  skew25: number | null;
  optionsSentiment: string | null;
  unusualAtm: 'Low' | 'Medium' | 'High' | null;
  unusualOtm: 'Low' | 'Medium' | 'High' | null;
  unusualAtmRatio: number | null;
  unusualOtmRatio: number | null;
  callVolume: number | null;
  putVolume: number | null;
  callOI: number | null;
  putOI: number | null;
  atmIv: number | null;
  expirations: string[];
  oiSource: 'occ' | 'yahoo' | null;
  asOf: string | null;
}

/** Rows of the current view whose options analytics load automatically. */
export const OPTS_ROWS = 160;
/** US-listed equity/ETF tickers only (crypto pairs, FX and foreign listings have no options chain). */
export const isOptionable = (t: string) => /^[A-Z]{1,5}([.\-][A-Z])?$/.test(t);

const toNum = (s: string | number | null | undefined): number | null => {
  if (s == null) return null;
  const n = typeof s === 'number' ? s : parseFloat(String(s).replace(/[$€£,%\s+]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** "47.5M" → 47 500 000. Also reads what a person types: "5m", "500k", "1.2B". */
export function parseVolume(v: string | null | undefined): number | null {
  if (!v) return null;
  const m = String(v).trim().replace(/[,\s]/g, '').match(/^(\d*\.?\d+)([kmb])?$/i);
  if (!m) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase() as 'k' | 'm' | 'b'] ?? 1;
  return parseFloat(m[1]) * mult;
}

const TREND_W: Record<string, number> = { 'Strong Up': 1, Up: 0.4, Down: -0.4, 'Strong Down': -1 };
const DS_W: Record<string, number> = { 'High Demand': 1, 'Moderate Demand': 0.4, 'Moderate Supply': -0.4, 'High Supply': -1 };
export const trendRank = (t: string) => ({ 'Strong Up': 2, Up: 1, Down: -1, 'Strong Down': -2 }[t] ?? 0);
export const dsRank = (d: string) => ({ 'High Demand': 2, 'Moderate Demand': 1, 'Moderate Supply': -1, 'High Supply': -2 }[d] ?? 0);

/** The four inputs of the directional score, each already weighted. */
export function dexParts(perf: number, trend: string, demandSupply: string, relVolume: number | null) {
  // Volume counts in the direction of the move, by how it compares with an average day.
  const volW = relVolume == null ? 0 : relVolume >= 2 ? 8 : relVolume >= 1.25 ? 5 : relVolume >= 0.75 ? 2 : 0;
  return {
    performance: perf * 8,
    trend: (TREND_W[trend] ?? 0) * 18,
    demandSupply: (DS_W[demandSupply] ?? 0) * 14,
    volume: perf > 0 ? volW : perf < 0 ? -volW : 0,
  };
}

export function toRows(data: MarketData[]): Row[] {
  const base = data.map((d) => {
    const priceNum = toNum(d.price);
    const quoted = priceNum != null && priceNum > 0;
    const perf = quoted ? toNum(d.performance) : null;
    const vol = quoted ? (typeof d.rawVolume === 'number' ? d.rawVolume : parseVolume(d.volume)) : null;
    let dex: number | null = null;
    if (perf != null) {
      const p = dexParts(perf, d.trend, d.demandSupply, d.relVolume ?? null);
      dex = Math.max(-100, Math.min(100, Math.round(p.performance + p.trend + p.demandSupply + p.volume)));
    }
    return { ...d, quoted, priceNum: quoted ? priceNum : null, changeNum: quoted ? toNum(d.change) : null, perf, vol, dex, rs: 50 };
  });
  const sorted = base.map((r) => r.perf).filter((p): p is number => p != null).sort((a, b) => a - b);
  const pctl = (v: number) => {
    if (sorted.length <= 1) return 50;
    let lo = 0, hi = sorted.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (sorted[mid] <= v) lo = mid; else hi = mid - 1; }
    return Math.round((lo / (sorted.length - 1)) * 100);
  };
  for (const r of base) if (r.perf != null) r.rs = pctl(r.perf);
  return base;
}

// ── Formatting ───────────────────────────────────────────────────────────────

export const MINUS = '−';
export const signed = (n: number, digits = 2) => `${n > 0 ? '+' : n < 0 ? MINUS : ''}${Math.abs(n).toFixed(digits)}`;
export const fmtPct = (n: number, digits = 2) => `${signed(n, digits)}%`;
export function fmtPrice(n: number, digits = n < 1 ? 4 : 2): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
/** Decimals a price needs to show a day's move: pips for FX pairs, four places under a dollar. */
export const priceDigits = (r: Row) => {
  const p = r.priceNum ?? 0;
  return r.category === 'Forex' ? (p >= 20 ? 3 : 5) : p > 0 && p < 1 ? 4 : 2;
};
export function fmtVolume(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(Math.round(n));
}
/** Signed dollar gamma, e.g. "+$1.25B" / "−$340M". */
export function fmtGex(gex: number): string {
  const abs = Math.abs(gex);
  const body = abs >= 1e9 ? `${(abs / 1e9).toFixed(2)}B` : abs >= 1e6 ? `${(abs / 1e6).toFixed(0)}M` : `${(abs / 1e3).toFixed(0)}K`;
  return `${gex >= 0 ? '+' : MINUS}$${body}`;
}
export const fmtInt = (x: number | null | undefined) => (x == null ? '—' : Math.round(x).toLocaleString('en-US'));

export const UP = 'text-emerald-400';
export const DOWN = 'text-red-400';
export const FLAT = 'text-slate-400';
export const toneOf = (n: number | null | undefined) => (n == null || n === 0 ? FLAT : n > 0 ? UP : DOWN);

// ── Sorting ──────────────────────────────────────────────────────────────────

const num = (v: string | null) => (v != null && Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);
export const OPT_SORT: Record<string, (o: OptMetrics) => number | null> = {
  optionsSentiment: (o) => num(o.putCallRatioVol),
  putCallRatio: (o) => num(o.putCallRatioVol),
  putCallOI: (o) => num(o.putCallRatioOI),
  gammaRisk: (o) => o.gammaExposure,
  otmSkew: (o) => o.skew25,
  unusualAtm: (o) => o.unusualAtmRatio,
  unusualOtm: (o) => o.unusualOtmRatio,
};
export const ROW_SORT: Record<string, (r: Row) => number | string | null> = {
  ticker: (r) => r.ticker,
  price: (r) => r.priceNum,
  performance: (r) => r.perf,
  volume: (r) => r.vol,
  // Within a trend bucket, by the distance of the price from its 50-day average.
  trend: (r) => {
    const rank = trendRank(r.trend);
    if (!rank || r.priceNum == null) return null;
    return rank * 1000 + (r.ma50 ? (r.priceNum / r.ma50 - 1) * 100 : 0);
  },
  demandSupply: (r) => (r.quoted && r.demandSupply ? r.rangePosition ?? null : null),
  dex: (r) => r.dex,
  aiScore: (r) => (r.quoted ? r.aiSignal?.compositeScore ?? null : null),
};

// ── Market state ─────────────────────────────────────────────────────────────

export const BIN = 0.5;
export const BIN_LIMIT = 5;
/** 20 half-point bins from −5% to +5% with one overflow bin on each side. */
export const BIN_COUNT = (2 * BIN_LIMIT) / BIN + 2;
export function binOf(perf: number): number {
  const i = Math.floor((Math.round(perf * 100) + BIN_LIMIT * 100) / (BIN * 100)) + 1;
  return Math.max(0, Math.min(BIN_COUNT - 1, i));
}
/** Inclusive bounds of a bin in percent (changes carry two decimals); null = open-ended. */
export function binRange(i: number): { min: number | null; max: number | null } {
  if (i === 0) return { min: null, max: -BIN_LIMIT - 0.01 };
  if (i === BIN_COUNT - 1) return { min: BIN_LIMIT, max: null };
  const lo = -BIN_LIMIT + (i - 1) * BIN;
  return { min: lo, max: +(lo + BIN - 0.01).toFixed(2) };
}

export interface MarketState {
  quoted: number;
  up: number;
  down: number;
  flat: number;
  strongUp: number;
  strongDown: number;
  mean: number;
  median: number;
  bins: number[];
  leaders: Row[];
  laggards: Row[];
}

export function marketState(rows: Row[]): MarketState | null {
  const q = rows.filter((r): r is Row & { perf: number } => r.perf != null);
  if (!q.length) return null;
  const perfs = q.map((r) => r.perf).sort((a, b) => a - b);
  const mid = perfs.length >> 1;
  const bins = new Array<number>(BIN_COUNT).fill(0);
  for (const p of perfs) bins[binOf(p)]++;
  const byPerf = [...q].sort((a, b) => b.perf - a.perf);
  return {
    quoted: q.length,
    up: perfs.filter((p) => p > 0).length,
    down: perfs.filter((p) => p < 0).length,
    flat: perfs.filter((p) => p === 0).length,
    strongUp: perfs.filter((p) => p >= 2).length,
    strongDown: perfs.filter((p) => p <= -2).length,
    mean: perfs.reduce((a, b) => a + b, 0) / perfs.length,
    median: perfs.length % 2 ? perfs[mid] : (perfs[mid - 1] + perfs[mid]) / 2,
    bins,
    leaders: byPerf.slice(0, 3),
    laggards: byPerf.slice(-3).reverse(),
  };
}
