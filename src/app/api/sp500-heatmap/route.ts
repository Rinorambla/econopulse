export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 45;

import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { getSp500Heatmap } from '@/lib/sp500-heatmap';

// S&P 500 heat map: constituents, sectors, today's weights and the return over
// seven periods, in one answer (see src/lib/sp500-heatmap.ts).
export async function GET(req: NextRequest) {
  const ip = getClientIp(req as unknown as Request);
  const rl = rateLimit(`sp500-heatmap:${ip}`, 30, 60_000);
  if (!rl.ok) return NextResponse.json({ ok: false, error: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) });
  try {
    const data = await getSp500Heatmap();
    return NextResponse.json(
      { ok: true, ...data },
      { headers: { ...rateLimitHeaders(rl), 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300' } },
    );
  } catch (e) {
    console.error('[sp500-heatmap]', (e as Error)?.message);
    return NextResponse.json({ ok: false, error: 'unavailable' }, { status: 503, headers: { ...rateLimitHeaders(rl), 'Cache-Control': 'no-store' } });
  }
}