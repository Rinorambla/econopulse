export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 25;

import { NextRequest, NextResponse } from 'next/server';
import { getOptionsAnalytics, type OptionsAnalytics, type Level } from '@/lib/options-chain';
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit';

type APIMetrics = {
  symbol: string;
  /** 'live' = computed from real chain data; 'unavailable' = no listed options or sources unreachable. */
  dataSource: 'live' | 'unavailable';
  /** True when the lookup ran out of time: the client may ask again. */
  pending?: boolean;
  putCallRatioVol: string | null;
  putCallRatioOI: string | null;
  gammaExposure: number | null;
  gammaLabel: OptionsAnalytics['gexLabel'];
  callSkew: OptionsAnalytics['skewLabel'];
  skew25: number | null;
  optionsSentiment: OptionsAnalytics['flow'];
  unusualAtm: Level | null;
  unusualOtm: Level | null;
  unusualAtmRatio: number | null;
  unusualOtmRatio: number | null;
  callVolume: number | null;
  putVolume: number | null;
  callOI: number | null;
  putOI: number | null;
  atmIv: number | null;
  underlyingPrice: number | null;
  expirations: string[];
  oiSource: OptionsAnalytics['oiSource'];
  asOf: string | null;
};

const unavailable = (symbol: string, pending = false): APIMetrics => ({
  symbol, dataSource: 'unavailable', ...(pending ? { pending: true } : {}),
  putCallRatioVol: null, putCallRatioOI: null, gammaExposure: null, gammaLabel: null,
  callSkew: null, skew25: null, optionsSentiment: null,
  unusualAtm: null, unusualOtm: null, unusualAtmRatio: null, unusualOtmRatio: null,
  callVolume: null, putVolume: null, callOI: null, putOI: null,
  atmIv: null, underlyingPrice: null, expirations: [], oiSource: null, asOf: null,
});

const ratio = (x: number | null): string | null => (x != null && isFinite(x) ? x.toFixed(2) : null);
const round = (x: number | null, d: number): number | null => (x != null && isFinite(x) ? +x.toFixed(d) : null);

function toApi(m: OptionsAnalytics): APIMetrics {
  return {
    symbol: m.symbol,
    dataSource: 'live',
    putCallRatioVol: ratio(m.putCallVolumeRatio),
    putCallRatioOI: ratio(m.putCallOIRatio),
    gammaExposure: m.gex != null && isFinite(m.gex) ? Math.round(m.gex) : null,
    gammaLabel: m.gexLabel,
    callSkew: m.skewLabel,
    skew25: round(m.skew25, 1),
    optionsSentiment: m.flow,
    unusualAtm: m.unusualAtm,
    unusualOtm: m.unusualOtm,
    unusualAtmRatio: round(m.unusualAtmRatio, 2),
    unusualOtmRatio: round(m.unusualOtmRatio, 2),
    callVolume: m.callVolume,
    putVolume: m.putVolume,
    callOI: m.callOI,
    putOI: m.putOI,
    atmIv: round(m.atmIv, 4),
    underlyingPrice: m.underlyingPrice,
    expirations: m.expirations,
    oiSource: m.oiSource,
    asOf: m.asOf,
  };
}

const MAX_SYMBOLS = 20;
const CONCURRENCY = 5;
const PER_SYMBOL_MS = 10_000;
// Leave headroom under maxDuration so a slow upstream never turns into a 504.
const DEADLINE_MS = 20_000;

export async function GET(req: NextRequest) {
  const ip = getClientIp(req as unknown as Request);
  const rl = rateLimit(`options-metrics:${ip}`, 40, 60_000);
  if (!rl.ok) {
    return new NextResponse(JSON.stringify({ error: 'rate_limited' }), { status: 429, headers: { ...rateLimitHeaders(rl) } });
  }

  try {
    const url = new URL(req.url);
    const single = url.searchParams.get('symbol')?.trim();
    const csv = url.searchParams.get('symbols')?.trim();
    const raw = csv ? csv.split(',') : single ? [single] : [];
    const symbols = Array.from(new Set(raw.map((s) => s.trim().toUpperCase()).filter(Boolean))).slice(0, MAX_SYMBOLS);
    if (!symbols.length) {
      return NextResponse.json({ success: false, error: 'missing_symbol' }, { status: 400, headers: rateLimitHeaders(rl) });
    }

    const started = Date.now();
    const out: Record<string, APIMetrics> = {};
    let next = 0;
    const worker = async () => {
      while (next < symbols.length) {
        const sym = symbols[next++];
        const left = DEADLINE_MS - (Date.now() - started);
        if (left <= 500) { out[sym] = unavailable(sym, true); continue; }
        const m = await Promise.race([
          getOptionsAnalytics(sym).catch(() => null),
          new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), Math.min(PER_SYMBOL_MS, left))),
        ]);
        out[sym] = m === 'timeout' ? unavailable(sym, true) : m ? toApi(m) : unavailable(sym);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, symbols.length) }, worker));

    return NextResponse.json({ success: true, data: out, asOf: new Date().toISOString() }, { headers: rateLimitHeaders(rl) });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'unknown_error' }, { status: 500, headers: rateLimitHeaders(rl) });
  }
}
