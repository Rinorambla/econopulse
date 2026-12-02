// Real options analytics for the dashboard — no estimates, no synthetic values.
//
// Sources (both key-less):
//   - OCC series search: official open interest for every listed series.
//   - Yahoo Finance option chains: volume, last price and implied volatility
//     for the nearest expirations.
//
// Yahoo zeroes open interest and IV between the US close and the next
// pre-market, so OI always comes from OCC when reachable and IV is re-derived
// from the last traded price when Yahoo's own figure is unusable. Any metric
// that cannot be computed from real data is returned as null.

import { gamma as bsGamma, callDelta, putDelta, ndCdf, d1 as bsD1 } from './blackScholes';
import { fetchYahooOptionsChain } from './yahoo-options-direct';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const RISK_FREE = parseFloat(process.env.OPTIONS_RF_RATE || '0.04');
const YEAR_MS = 365 * 86_400_000;
const IV_MIN = 0.03;
const IV_MAX = 4;

export type Level = 'Low' | 'Medium' | 'High';

export interface OccSeries {
  exp: string; // YYYY-MM-DD
  strike: number;
  callOI: number;
  putOI: number;
}

export interface OptionsAnalytics {
  symbol: string;
  asOf: string;
  underlyingPrice: number;
  /** Expirations (YYYY-MM-DD) whose chains supplied volume / IV. */
  expirations: string[];
  callVolume: number;
  putVolume: number;
  callOI: number | null;
  putOI: number | null;
  putCallVolumeRatio: number | null;
  putCallOIRatio: number | null;
  /** Net dealer gamma in USD per 1% move of the underlying (calls +, puts −). */
  gex: number | null;
  gexLabel: 'Low' | 'Medium' | 'High' | 'Extreme' | null;
  /** At-the-money implied volatility of the ~30-day expiration (0.25 = 25%). */
  atmIv: number | null;
  /** 25-delta put IV minus 25-delta call IV, in volatility points (~30-day expiration). */
  skew25: number | null;
  skewLabel: 'Call Skew' | 'Put Skew' | 'Neutral' | null;
  flow: 'Heavy Calls' | 'Call Bias' | 'Balanced' | 'Put Bias' | 'Heavy Puts' | null;
  unusualAtm: Level | null;
  unusualOtm: Level | null;
  /** Volume / open interest of the ATM and OTM buckets. */
  unusualAtmRatio: number | null;
  unusualOtmRatio: number | null;
  oiSource: 'occ' | 'yahoo' | null;
}

// Listed US equity/ETF options only: crypto pairs, FX, futures, indices and
// foreign listings (".DE", ".L" …) have no OCC series.
export function isOptionableSymbol(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  if (!s || s.length > 6) return false;
  if (/[\/=^:]/.test(s)) return false;
  if (/\.[A-Z]{2,}$/.test(s)) return false;
  return /^[A-Z]{1,5}([.\-][A-Z])?$/.test(s);
}

// ── OCC open interest ──────────────────────────────────────────────────────
const OCC_TTL_MS = 3 * 60 * 60 * 1000;
const OCC_NEG_TTL_MS = 10 * 60 * 1000;
const occCache = new Map<string, { ts: number; data: OccSeries[] | null }>();

export function parseOccSeries(text: string, occSymbol: string): OccSeries[] {
  const out: OccSeries[] = [];
  for (const line of text.split('\n')) {
    const f = line.split('\t').map((x) => x.trim()).filter(Boolean);
    // sym, year, month, day, strike int, strike dec, "C P", call OI, put OI, limit
    if (f.length < 9 || f[0] !== occSymbol || !/^\d{4}$/.test(f[1])) continue;
    const strike = Number(f[4]) + Number(f[5]) / 1000;
    const callOI = Number(f[7]);
    const putOI = Number(f[8]);
    if (!isFinite(strike) || strike <= 0 || !isFinite(callOI) || !isFinite(putOI)) continue;
    out.push({ exp: `${f[1]}-${f[2].padStart(2, '0')}-${f[3].padStart(2, '0')}`, strike, callOI, putOI });
  }
  return out;
}

export async function fetchOccOpenInterest(symbol: string, timeoutMs = 7000): Promise<OccSeries[] | null> {
  const occSymbol = symbol.toUpperCase().replace(/[.\-]/g, '');
  const hit = occCache.get(occSymbol);
  if (hit && Date.now() - hit.ts < (hit.data ? OCC_TTL_MS : OCC_NEG_TTL_MS)) return hit.data;
  let data: OccSeries[] | null = null;
  try {
    const res = await fetch(
      `https://marketdata.theocc.com/series-search?symbolType=U&symbol=${encodeURIComponent(occSymbol)}`,
      { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': UA, Accept: 'text/plain,*/*' } },
    );
    if (res.ok) {
      const rows = parseOccSeries(await res.text(), occSymbol);
      if (rows.length) data = rows;
    }
  } catch { /* unreachable — caller falls back to the chain's own OI */ }
  occCache.set(occSymbol, { ts: Date.now(), data });
  return data;
}

// ── Black-Scholes helpers ──────────────────────────────────────────────────
function bsPrice(S: number, K: number, sigma: number, T: number, isCall: boolean): number {
  const D1 = bsD1(S, K, RISK_FREE, sigma, T);
  const D2 = D1 - sigma * Math.sqrt(T);
  const disc = K * Math.exp(-RISK_FREE * T);
  return isCall ? S * ndCdf(D1) - disc * ndCdf(D2) : disc * ndCdf(-D2) - S * ndCdf(-D1);
}

export function impliedVol(price: number, S: number, K: number, T: number, isCall: boolean): number | null {
  if (!(price > 0) || !(S > 0) || !(K > 0) || !(T > 0)) return null;
  const disc = K * Math.exp(-RISK_FREE * T);
  const intrinsic = Math.max(0, isCall ? S - disc : disc - S);
  if (price <= intrinsic + 0.005 || price >= (isCall ? S : disc)) return null;
  let lo = 0.005, hi = 6;
  if (bsPrice(S, K, hi, T, isCall) < price) return null;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (bsPrice(S, K, mid, T, isCall) > price) hi = mid; else lo = mid;
  }
  const iv = (lo + hi) / 2;
  return iv >= IV_MIN && iv <= IV_MAX ? iv : null;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Options stop trading at 16:00 New York ≈ 21:00 UTC on the expiration date.
const expiryMs = (exp: string): number => Date.parse(`${exp}T21:00:00Z`);

interface Contract {
  exp: string;
  strike: number;
  isCall: boolean;
  volume: number; // only counted when traded in the latest session
  oi: number;
  iv: number | null;
  T: number;
}

function levelFromRatio(vol: number, oi: number): { level: Level | null; ratio: number | null } {
  if (vol <= 0 && oi <= 0) return { level: null, ratio: null };
  if (oi <= 0) return { level: vol >= 200 ? 'High' : null, ratio: null };
  const ratio = vol / oi;
  if (vol < 50) return { level: 'Low', ratio };
  return { level: ratio >= 1 ? 'High' : ratio >= 0.4 ? 'Medium' : 'Low', ratio };
}

// ── Main entry ─────────────────────────────────────────────────────────────
const TTL_MS = 5 * 60 * 1000;
const NEG_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { ts: number; data: OptionsAnalytics | null }>();

export async function getOptionsAnalytics(symbol: string): Promise<OptionsAnalytics | null> {
  const upper = symbol.trim().toUpperCase();
  if (!isOptionableSymbol(upper)) return null;
  const hit = cache.get(upper);
  if (hit && Date.now() - hit.ts < (hit.data ? TTL_MS : NEG_TTL_MS)) return hit.data;
  const data = await computeOptionsAnalytics(upper).catch(() => null);
  cache.set(upper, { ts: Date.now(), data });
  return data;
}

async function computeOptionsAnalytics(upper: string): Promise<OptionsAnalytics | null> {
  const yahooSymbol = upper.replace('.', '-');
  const [first, occ] = await Promise.all([
    fetchYahooOptionsChain(yahooSymbol).catch(() => null),
    fetchOccOpenInterest(upper),
  ]);
  if (!first) return null;
  const S = Number(first.quote?.regularMarketPrice);
  if (!(S > 0)) return null;

  const now = Date.now();
  const nowSec = Math.floor(now / 1000);
  const allExp: number[] = (first.expirationDates || [])
    .map((t: unknown) => Number(t))
    .filter((t: number) => isFinite(t) && t + 21 * 3600 > nowSec)
    .sort((a: number, b: number) => a - b);
  if (!allExp.length) return null;
  // Nearest three expirations plus the next monthly (3rd Friday): together
  // they carry the bulk of traded volume and near-dated gamma.
  const monthly = allExp.find((t) => {
    const d = new Date(t * 1000);
    return d.getUTCDay() === 5 && d.getUTCDate() >= 15 && d.getUTCDate() <= 21 && t >= nowSec + 5 * 86400;
  });
  const wanted = Array.from(new Set([...allExp.slice(0, 3), ...(monthly ? [monthly] : [])]));
  const firstExp = Number(first.options?.[0]?.expirationDate);
  const chains: any[] = [];
  if (first.options?.[0] && wanted.includes(firstExp)) chains.push(first.options[0]);
  const extra = await Promise.all(
    wanted
      .filter((t) => t !== firstExp)
      .map((t) => fetchYahooOptionsChain(yahooSymbol, t).then((r) => r?.options?.[0] ?? null).catch(() => null)),
  );
  for (const ch of extra) if (ch) chains.push(ch);
  if (!chains.length) return null;

  // Volume is only meaningful for the latest session: Yahoo keeps the volume
  // of a contract's last trading day, which can be days old.
  let latestTrade = 0;
  for (const ch of chains) {
    for (const side of ['calls', 'puts'] as const) {
      for (const o of ch?.[side] || []) latestTrade = Math.max(latestTrade, Number(o?.lastTradeDate) || 0);
    }
  }
  const sessionStart = latestTrade - 20 * 3600;

  const contracts: Contract[] = [];
  for (const ch of chains) {
    const expUnix = Number(ch?.expirationDate);
    if (!isFinite(expUnix) || expUnix <= 0) continue;
    const exp = new Date(expUnix * 1000).toISOString().slice(0, 10);
    const T = Math.max((expiryMs(exp) - now) / YEAR_MS, 0.5 / 365);
    for (const side of ['calls', 'puts'] as const) {
      const isCall = side === 'calls';
      for (const o of ch?.[side] || []) {
        const strike = Number(o?.strike);
        if (!isFinite(strike) || strike <= 0) continue;
        const traded = Number(o?.lastTradeDate) || 0;
        const fresh = traded >= sessionStart;
        // Yahoo's IV is only trustworthy while the contract is quoted; with no
        // bid/ask (overnight) it degrades to placeholder values.
        const quoted = Number(o?.bid) > 0 && Number(o?.ask) > 0;
        let iv: number | null = Number(o?.impliedVolatility);
        if (!quoted || !(iv >= IV_MIN && iv <= IV_MAX)) {
          const last = Number(o?.lastPrice);
          const recent = traded >= latestTrade - 4 * 86400;
          iv = recent && Math.abs(strike / S - 1) <= 0.3 ? impliedVol(last, S, strike, T, isCall) : null;
        }
        contracts.push({
          exp, strike, isCall,
          volume: fresh ? Number(o?.volume) || 0 : 0,
          oi: Number(o?.openInterest) || 0,
          iv, T,
        });
      }
    }
  }
  if (!contracts.length) return null;

  const expirations = Array.from(new Set(contracts.map((c) => c.exp))).sort();
  const callVolume = contracts.reduce((a, c) => a + (c.isCall ? c.volume : 0), 0);
  const putVolume = contracts.reduce((a, c) => a + (c.isCall ? 0 : c.volume), 0);

  // ── Open interest: OCC first, Yahoo only when its figures are populated ──
  const today = new Date(now - 5 * 3600 * 1000).toISOString().slice(0, 10);
  const occLive = occ?.filter((r) => r.exp >= today) ?? null;
  const occMap = new Map<string, OccSeries>();
  if (occLive) for (const r of occLive) occMap.set(`${r.exp}|${r.strike}`, r);
  const yahooOiPopulated = contracts.filter((c) => c.oi > 0).length >= contracts.length * 0.4;
  const oiSource: OptionsAnalytics['oiSource'] = occLive?.length ? 'occ' : yahooOiPopulated ? 'yahoo' : null;
  const oiOf = (c: Contract): number => {
    if (oiSource === 'occ') {
      const r = occMap.get(`${c.exp}|${c.strike}`);
      return r ? (c.isCall ? r.callOI : r.putOI) : 0;
    }
    return oiSource === 'yahoo' ? c.oi : 0;
  };

  let callOI: number | null = null, putOI: number | null = null;
  if (oiSource === 'occ' && occLive) {
    callOI = occLive.reduce((a, r) => a + r.callOI, 0);
    putOI = occLive.reduce((a, r) => a + r.putOI, 0);
  } else if (oiSource === 'yahoo') {
    callOI = contracts.reduce((a, c) => a + (c.isCall ? c.oi : 0), 0);
    putOI = contracts.reduce((a, c) => a + (c.isCall ? 0 : c.oi), 0);
  }

  if (callVolume + putVolume < 20 && !((callOI ?? 0) + (putOI ?? 0) > 0)) return null;

  // ── Implied volatility surface (ATM per expiration) ──
  const atmIvByExp = new Map<string, number>();
  for (const exp of expirations) {
    const ivs = contracts
      .filter((c) => c.exp === exp && c.iv != null && Math.abs(c.strike / S - 1) <= 0.04 && (c.isCall ? c.strike >= S : c.strike <= S))
      .map((c) => c.iv as number);
    const m = median(ivs);
    if (m != null) atmIvByExp.set(exp, m);
  }
  const medianAtmIv = median(Array.from(atmIvByExp.values()));
  const ivMap = new Map<string, number>();
  for (const c of contracts) if (c.iv != null) ivMap.set(`${c.exp}|${c.strike}|${c.isCall ? 'C' : 'P'}`, c.iv);
  const nearestAtmIv = (exp: string): number | null => {
    const direct = atmIvByExp.get(exp);
    if (direct != null) return direct;
    let best: number | null = null, bestGap = Infinity;
    const t = Date.parse(exp);
    for (const [e, v] of atmIvByExp) {
      const gap = Math.abs(Date.parse(e) - t);
      if (gap < bestGap) { bestGap = gap; best = v; }
    }
    return best;
  };

  // ── Gamma exposure, USD per 1% move ──
  let gex: number | null = null;
  if (medianAtmIv != null && oiSource) {
    let sum = 0;
    const add = (exp: string, strike: number, isCall: boolean, oi: number) => {
      if (oi <= 0) return;
      const expMs = expiryMs(exp);
      if (expMs <= now) return;
      const T = Math.max((expMs - now) / YEAR_MS, 0.5 / 365);
      const iv = ivMap.get(`${exp}|${strike}|${isCall ? 'C' : 'P'}`) ?? nearestAtmIv(exp);
      if (iv == null) return;
      const g = bsGamma(S, strike, RISK_FREE, iv, T);
      if (!isFinite(g)) return;
      sum += (isCall ? 1 : -1) * oi * 100 * g * S * S * 0.01;
    };
    if (oiSource === 'occ' && occLive) {
      for (const r of occLive) { add(r.exp, r.strike, true, r.callOI); add(r.exp, r.strike, false, r.putOI); }
    } else {
      for (const c of contracts) add(c.exp, c.strike, c.isCall, c.oi);
    }
    if (isFinite(sum)) gex = sum;
  }
  const gexAbs = gex == null ? 0 : Math.abs(gex);
  const gexLabel: OptionsAnalytics['gexLabel'] = gex == null ? null
    : gexAbs >= 5e9 ? 'Extreme' : gexAbs >= 1e9 ? 'High' : gexAbs >= 1e8 ? 'Medium' : 'Low';

  // ── 25-delta skew on the expiration closest to 30 days out ──
  let skew25: number | null = null;
  const dte = (exp: string) => (expiryMs(exp) - now) / 86_400_000;
  const skewExp = [...expirations].filter((e) => dte(e) >= 5).sort((a, b) => Math.abs(dte(a) - 30) - Math.abs(dte(b) - 30))[0]
    ?? expirations[expirations.length - 1];
  if (skewExp) {
    let bestCall: { iv: number; gap: number } | null = null;
    let bestPut: { iv: number; gap: number } | null = null;
    for (const c of contracts) {
      if (c.exp !== skewExp || c.iv == null) continue;
      const delta = c.isCall ? callDelta(S, c.strike, RISK_FREE, c.iv, c.T) : Math.abs(putDelta(S, c.strike, RISK_FREE, c.iv, c.T));
      if (!isFinite(delta) || delta < 0.1 || delta > 0.4) continue;
      const gap = Math.abs(delta - 0.25);
      if (c.isCall) { if (!bestCall || gap < bestCall.gap) bestCall = { iv: c.iv, gap }; }
      else if (!bestPut || gap < bestPut.gap) bestPut = { iv: c.iv, gap };
    }
    if (bestCall && bestPut) skew25 = (bestPut.iv - bestCall.iv) * 100;
    if (skew25 != null && Math.abs(skew25) > 40) skew25 = null;
  }
  // Equity puts normally trade a few points over calls, so the neutral band is
  // shifted: only a clearly steep put wing, or calls richer than puts, is flagged.
  const skewLabel: OptionsAnalytics['skewLabel'] = skew25 == null ? null : skew25 > 3 ? 'Put Skew' : skew25 < -1 ? 'Call Skew' : 'Neutral';
  // Headline IV: ATM of the ~30-day expiration (front expiries are noisy).
  const atmIv = (skewExp ? atmIvByExp.get(skewExp) : undefined) ?? medianAtmIv;

  // ── Unusual activity: session volume vs open interest ──
  const mature = contracts.filter((c) => dte(c.exp) >= 2);
  const pool = mature.length ? mature : contracts;
  const bucket = (pick: (c: Contract) => boolean) => {
    let vol = 0, oi = 0;
    for (const c of pool) if (pick(c)) { vol += c.volume; oi += oiOf(c); }
    return oiSource ? levelFromRatio(vol, oi) : { level: null, ratio: null };
  };
  const atm = bucket((c) => Math.abs(c.strike / S - 1) <= 0.02);
  const otm = bucket((c) => (c.isCall ? c.strike >= S * 1.05 : c.strike <= S * 0.95));

  const totalVol = callVolume + putVolume;
  const pcVol = totalVol >= 100 && callVolume > 0 ? putVolume / callVolume : null;
  const pcOI = callOI != null && putOI != null && callOI > 0 ? putOI / callOI : null;
  const flow: OptionsAnalytics['flow'] = pcVol == null ? null
    : pcVol <= 0.5 ? 'Heavy Calls' : pcVol <= 0.8 ? 'Call Bias' : pcVol < 1.2 ? 'Balanced' : pcVol < 1.6 ? 'Put Bias' : 'Heavy Puts';

  return {
    symbol: upper,
    asOf: new Date(latestTrade ? latestTrade * 1000 : now).toISOString(),
    underlyingPrice: S,
    expirations,
    callVolume, putVolume, callOI, putOI,
    putCallVolumeRatio: pcVol,
    putCallOIRatio: pcOI,
    gex, gexLabel, atmIv,
    skew25, skewLabel, flow,
    unusualAtm: atm.level, unusualOtm: otm.level,
    unusualAtmRatio: atm.ratio, unusualOtmRatio: otm.ratio,
    oiSource,
  };
}
