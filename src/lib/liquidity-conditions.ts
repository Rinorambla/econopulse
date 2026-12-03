// Liquidity Conditions index: one daily reading of how easy or tight US dollar
// liquidity is, built only from published data.
//
// Seven components, each standardised (z-score) against its own last three
// years and signed so that a higher number means easier conditions:
//
//   Fed net liquidity   Fed balance sheet − Treasury account − reverse repo,
//                       13-week change (FRED: WALCL, WTREGEN, RRPONTSYD)
//   Credit spreads      US high-yield option-adjusted spread (FRED: BAMLH0A0HYM2)
//   Financial conditions Chicago Fed NFCI (FRED: NFCI)
//   Real yields         10-year TIPS yield, 13-week change (FRED: DFII10)
//   Equity volatility   VIX
//   Rates volatility    MOVE
//   US dollar           Dollar index, 13-week change
//
// The index is the average of the available component scores, smoothed over
// five sessions. No component is estimated: one that cannot be fetched is left
// out, and the index is not published at all with fewer than five.

import { unstable_cache } from 'next/cache';

export type LiquidityRegime = 'Supportive' | 'Neutral' | 'Tight' | 'Stressed';
export type LiquidityTrend = 'Improving' | 'Stable' | 'Deteriorating';

export interface LiquidityComponent {
  key: string;
  label: string;
  /** What the raw figure is, e.g. "13-week change". */
  detail: string;
  /** Latest raw reading, formatted for display. */
  reading: string;
  /** Contribution to the index: z-score signed so that positive = easier. */
  score: number;
  asOf: string;
}

export interface LiquidityConditions {
  asOf: string;
  value: number;
  regime: LiquidityRegime;
  trend: LiquidityTrend;
  /** Change of the index over the last 21 sessions. */
  change1m: number;
  /** Daily history, oldest first (about two years). */
  series: Array<{ date: string; value: number }>;
  components: LiquidityComponent[];
  thresholds: { supportive: number; tight: number; stressed: number };
}

export const LIQUIDITY_THRESHOLDS = { supportive: 0.5, tight: -0.5, stressed: -1.5 };

export function regimeFor(value: number): LiquidityRegime {
  if (value >= LIQUIDITY_THRESHOLDS.supportive) return 'Supportive';
  if (value > LIQUIDITY_THRESHOLDS.tight) return 'Neutral';
  if (value > LIQUIDITY_THRESHOLDS.stressed) return 'Tight';
  return 'Stressed';
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const DAY_MS = 86_400_000;
const WINDOW = 756; // three years of sessions
const QUARTER = 63; // 13 weeks of sessions
const OUTPUT = 504; // two years of sessions
const MIN_COMPONENTS = 5;

type Series = Map<string, number>; // YYYY-MM-DD → value

async function fredSeries(id: string, start: string): Promise<Series | null> {
  const key = process.env.FRED_API_KEY;
  if (!key) return null;
  try {
    const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${id}&api_key=${key}&file_type=json&observation_start=${start}&sort_order=asc`;
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const j: any = await res.json();
    const out: Series = new Map();
    for (const o of j?.observations || []) {
      const v = parseFloat(o?.value);
      if (o?.date && Number.isFinite(v)) out.set(String(o.date), v);
    }
    return out.size ? out : null;
  } catch { return null; }
}

async function yahooDaily(symbols: string[]): Promise<Map<string, Series>> {
  const out = new Map<string, Series>();
  try {
    const qs = new URLSearchParams({ symbols: symbols.join(','), range: '5y', interval: '1d' });
    const res = await fetch(`https://query1.finance.yahoo.com/v7/finance/spark?${qs}`, {
      headers: { 'User-Agent': UA }, cache: 'no-store', signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return out;
    const j: any = await res.json();
    for (const item of j?.spark?.result || []) {
      const resp = item?.response?.[0];
      const ts: number[] = resp?.timestamp || [];
      const cl: Array<number | null> = resp?.indicators?.quote?.[0]?.close || [];
      const s: Series = new Map();
      for (let i = 0; i < ts.length; i++) {
        const c = cl[i];
        if (typeof c === 'number' && Number.isFinite(c) && c > 0) s.set(new Date(ts[i] * 1000).toISOString().slice(0, 10), c);
      }
      if (s.size) out.set(String(item.symbol).toUpperCase(), s);
    }
  } catch { /* components stay missing */ }
  return out;
}

/** Latest observation at or before each calendar date (null before the first). */
export function alignToCalendar(calendar: string[], s: Series): Array<number | null> {
  const dates = Array.from(s.keys()).sort();
  const out: Array<number | null> = [];
  let k = 0;
  let last: number | null = null;
  for (const d of calendar) {
    while (k < dates.length && dates[k] <= d) { last = s.get(dates[k]) as number; k++; }
    out.push(last);
  }
  return out;
}

const change = (xs: Array<number | null>, lag: number, pct: boolean): Array<number | null> =>
  xs.map((x, i) => {
    const prev = i >= lag ? xs[i - lag] : null;
    if (x == null || prev == null) return null;
    return pct ? (prev !== 0 ? (x / prev - 1) * 100 : null) : x - prev;
  });

/** z-score of each point against the last `window` points of the series. */
export function zScores(xs: Array<number | null>, window: number): Array<number | null> {
  const sample = xs.slice(-window).filter((x): x is number => x != null);
  if (sample.length < window / 2) return xs.map(() => null);
  const mean = sample.reduce((a, b) => a + b, 0) / sample.length;
  const sd = Math.sqrt(sample.reduce((a, b) => a + (b - mean) ** 2, 0) / sample.length);
  if (!(sd > 0)) return xs.map(() => null);
  return xs.map((x) => (x == null ? null : Math.max(-3, Math.min(3, (x - mean) / sd))));
}

interface Built { key: string; label: string; detail: string; scores: Array<number | null>; reading: string; asOf: string }

async function compute(): Promise<LiquidityConditions> {
  const start = new Date(Date.now() - (3 * 365 + 150) * DAY_MS).toISOString().slice(0, 10);
  const [yahoo, walcl, tga, rrp, hy, nfci, real] = await Promise.all([
    yahooDaily(['^VIX', '^MOVE', 'DX-Y.NYB']),
    fredSeries('WALCL', start), fredSeries('WTREGEN', start), fredSeries('RRPONTSYD', start),
    fredSeries('BAMLH0A0HYM2', start), fredSeries('NFCI', start), fredSeries('DFII10', start),
  ]);
  const vix = yahoo.get('^VIX');
  if (!vix) throw new Error('market_data_unavailable');
  // US sessions (the VIX trades on all of them) are the calendar.
  const calendar = Array.from(vix.keys()).sort().filter((d) => d >= start);
  if (calendar.length < WINDOW / 2) throw new Error('market_data_unavailable');
  const lastDate = (s: Series) => Array.from(s.keys()).sort().at(-1) as string;

  const built: Built[] = [];
  const add = (key: string, label: string, detail: string, raw: Array<number | null>, sign: 1 | -1, fmt: (x: number) => string, asOf: string) => {
    const z = zScores(raw, WINDOW);
    const latest = raw.at(-1);
    if (latest == null || z.at(-1) == null) return;
    built.push({ key, label, detail, scores: z.map((v) => (v == null ? null : sign * v)), reading: fmt(latest), asOf });
  };
  const signed = (x: number, digits: number, unit: string) => `${x > 0 ? '+' : ''}${x.toFixed(digits)}${unit}`;

  if (walcl && tga && rrp) {
    const a = alignToCalendar(calendar, walcl), b = alignToCalendar(calendar, tga), c = alignToCalendar(calendar, rrp);
    // WALCL and WTREGEN are in $ millions, RRPONTSYD in $ billions.
    const net = a.map((x, i) => (x != null && b[i] != null && c[i] != null ? x - (b[i] as number) - (c[i] as number) * 1000 : null));
    const latestNet = net.at(-1);
    add('netliq', 'Fed net liquidity', latestNet != null ? `$${(latestNet / 1e6).toFixed(2)}T · 13-week change` : '13-week change',
      change(net, QUARTER, true), 1, (x) => signed(x, 1, '%'), lastDate(walcl));
  }
  if (hy) add('credit', 'Credit spreads', 'US high-yield spread', alignToCalendar(calendar, hy), -1, (x) => `${x.toFixed(2)}%`, lastDate(hy));
  if (nfci) add('nfci', 'Financial conditions', 'Chicago Fed NFCI', alignToCalendar(calendar, nfci), -1, (x) => x.toFixed(2), lastDate(nfci));
  if (real) add('real', 'Real yields', '10-year TIPS · 13-week change', change(alignToCalendar(calendar, real), QUARTER, false), -1, (x) => signed(x * 100, 0, ' bp'), lastDate(real));
  add('vix', 'Equity volatility', 'VIX', alignToCalendar(calendar, vix).map((x) => (x == null ? null : Math.log(x))), -1, (x) => Math.exp(x).toFixed(1), lastDate(vix));
  const move = yahoo.get('^MOVE');
  if (move) add('move', 'Rates volatility', 'MOVE index', alignToCalendar(calendar, move).map((x) => (x == null ? null : Math.log(x))), -1, (x) => Math.exp(x).toFixed(0), lastDate(move));
  const dxy = yahoo.get('DX-Y.NYB');
  if (dxy) add('dollar', 'US dollar', 'Dollar index · 13-week change', change(alignToCalendar(calendar, dxy), QUARTER, true), -1, (x) => signed(x, 1, '%'), lastDate(dxy));

  // A thin composite would not be comparable from one day to the next.
  if (built.length < MIN_COMPONENTS) throw new Error('too_few_components');

  const raw: Array<number | null> = calendar.map((_, i) => {
    const vals = built.map((c) => c.scores[i]).filter((v): v is number => v != null);
    return vals.length >= MIN_COMPONENTS ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  });
  // Five-session exponential smoothing.
  const alpha = 2 / 6;
  const smooth: Array<number | null> = [];
  let prev: number | null = null;
  for (const v of raw) {
    if (v == null) { smooth.push(prev); continue; }
    prev = prev == null ? v : prev + alpha * (v - prev);
    smooth.push(prev);
  }
  const series = calendar
    .map((date, i) => ({ date, value: smooth[i] }))
    .filter((p): p is { date: string; value: number } => p.value != null)
    .slice(-OUTPUT)
    .map((p) => ({ date: p.date, value: +p.value.toFixed(3) }));
  if (series.length < 60) throw new Error('too_little_history');

  const value = series[series.length - 1].value;
  const ago = series[Math.max(0, series.length - 22)].value;
  const change1m = +(value - ago).toFixed(2);
  return {
    asOf: series[series.length - 1].date,
    value,
    regime: regimeFor(value),
    trend: change1m > 0.15 ? 'Improving' : change1m < -0.15 ? 'Deteriorating' : 'Stable',
    change1m,
    series,
    components: built
      .map((c) => ({ key: c.key, label: c.label, detail: c.detail, reading: c.reading, score: +(c.scores.at(-1) as number).toFixed(2), asOf: c.asOf }))
      .sort((a, b) => a.score - b.score),
    thresholds: LIQUIDITY_THRESHOLDS,
  };
}

const cached = unstable_cache(compute, ['liquidity-conditions-v1'], { revalidate: 1800 });
let inflight: Promise<LiquidityConditions> | null = null;

export function getLiquidityConditions(): Promise<LiquidityConditions> {
  if (!inflight) inflight = cached().finally(() => { inflight = null; });
  return inflight;
}
