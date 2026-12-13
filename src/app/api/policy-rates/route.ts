export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { getPolicyRates } from '@/lib/policy-rates';

// Central bank policy rates by country for the AI Pulse panel (see src/lib/policy-rates.ts).
export async function GET(req: NextRequest) {
  const rl = rateLimit(`policy-rates:${getClientIp(req as unknown as Request)}`, 30, 60_000);
  if (!rl.ok) return NextResponse.json({ ok: false, error: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) });
  try {
    const data = await getPolicyRates();
    return NextResponse.json(
      { ok: true, ...data },
      { headers: { ...rateLimitHeaders(rl), 'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=21600' } },
    );
  } catch {
    // No substitute numbers: the panel reports that the rates are unavailable.
    return NextResponse.json({ ok: false, error: 'unavailable' }, { status: 503, headers: rateLimitHeaders(rl) });
  }
}
