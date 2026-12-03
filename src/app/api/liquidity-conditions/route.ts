export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { getLiquidityConditions } from '@/lib/liquidity-conditions';

// Liquidity Conditions index for the AI Pulse panel (see src/lib/liquidity-conditions.ts).
export async function GET(req: NextRequest) {
  const rl = rateLimit(`liquidity:${getClientIp(req as unknown as Request)}`, 30, 60_000);
  if (!rl.ok) return NextResponse.json({ ok: false, error: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) });
  try {
    const data = await getLiquidityConditions();
    return NextResponse.json(
      { ok: true, ...data },
      { headers: { ...rateLimitHeaders(rl), 'Cache-Control': 'public, max-age=0, s-maxage=600, stale-while-revalidate=3600' } },
    );
  } catch {
    // No substitute numbers: the panel reports that the index is unavailable.
    return NextResponse.json({ ok: false, error: 'unavailable' }, { status: 503, headers: rateLimitHeaders(rl) });
  }
}