export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { fetchYahooChartQuotes } from '@/lib/yahoo-chart-quotes';
import { CONFLICTS, FLASHPOINTS, GEOPOLITICS_REVIEWED } from '@/lib/geopolitics';
import { getShipping } from '@/lib/chokepoints';
import { getDebt, getPopulation } from '@/lib/country-stats';

// One payload for the Visual AI page: geopolitics (editorial list plus the
// markets that price it), shipping (IMF PortWatch), government debt (IMF) and
// population (World Bank). Each section is independent: one that cannot be
// fetched is null and the page says so, the others still load.
// The response shape is mirrored in src/components/visual/types.ts.

interface RiskMarkets {
  vix: number | null;
  gold1m: number | null;
  brent1m: number | null;
  defense1m: number | null;
  dollar1m: number | null;
}

let marketsCache: { at: number; data: RiskMarkets } | null = null;
const MARKETS_TTL = 10 * 60 * 1000;

async function getRiskMarkets(): Promise<RiskMarkets | null> {
  if (marketsCache && Date.now() - marketsCache.at < MARKETS_TTL) return marketsCache.data;
  const [month, day] = await Promise.all([
    fetchYahooChartQuotes(['GC=F', 'BZ=F', 'ITA', 'DX-Y.NYB'], '1mo', 4, 100).catch(() => ({} as Record<string, { changePercent: number }>)),
    fetchYahooChartQuotes(['^VIX'], '2d', 1, 0).catch(() => ({} as Record<string, { price: number }>)),
  ]);
  const pct = (s: string) => (Number.isFinite(month[s]?.changePercent) ? +month[s].changePercent.toFixed(2) : null);
  const data: RiskMarkets = {
    vix: Number.isFinite(day['^VIX']?.price) ? +day['^VIX'].price.toFixed(2) : null,
    gold1m: pct('GC=F'),
    brent1m: pct('BZ=F'),
    defense1m: pct('ITA'),
    dollar1m: pct('DX-Y.NYB'),
  };
  if (Object.values(data).every((v) => v == null)) return null;
  marketsCache = { at: Date.now(), data };
  return data;
}

export async function GET(req: NextRequest) {
  const rl = rateLimit(`world-monitor:${getClientIp(req as unknown as Request)}`, 30, 60_000);
  if (!rl.ok) return NextResponse.json({ ok: false, error: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) });

  const [markets, shipping, debt, population] = await Promise.all([
    getRiskMarkets().catch(() => null),
    getShipping().catch(() => null),
    getDebt().catch(() => null),
    getPopulation().catch(() => null),
  ]);
  const complete = !!(shipping && debt && population);

  return NextResponse.json(
    {
      ok: true,
      generatedAt: new Date().toISOString(),
      geopolitics: { reviewed: GEOPOLITICS_REVIEWED, conflicts: CONFLICTS, flashpoints: FLASHPOINTS, markets },
      shipping,
      debt,
      population,
    },
    // A payload with a missing section must not be pinned at the edge.
    { headers: { ...rateLimitHeaders(rl), 'Cache-Control': complete ? 'public, max-age=0, s-maxage=600, stale-while-revalidate=3600' : 'no-store' } },
  );
}
