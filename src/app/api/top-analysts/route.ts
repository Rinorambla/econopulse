export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

import { NextResponse } from 'next/server'
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit'
import { requirePremium } from '@/lib/plan-guard'
import { ANALYST_SECTORS, getAnalystLeaderboard, getLatestAnalystCalls } from '@/lib/analyst-ratings'

// Research-firm leaderboard measured from real rating history (see
// src/lib/analyst-ratings.ts) plus the latest individual analyst calls.
export async function GET(request: Request) {
  const ip = getClientIp(request)
  const rl = rateLimit(`top-analysts:${ip}`, 30, 60_000)
  if (!rl.ok) {
    return NextResponse.json(
      { error: 'Rate limit exceeded' },
      { status: 429, headers: rateLimitHeaders(rl) }
    )
  }

  // Server-side premium gate (page is premium-only; protect the API too)
  const gate = await requirePremium(request)
  if (!gate.ok) return gate.response

  const [board, latestCalls] = await Promise.all([
    getAnalystLeaderboard().catch(() => null),
    getLatestAnalystCalls().catch(() => []),
  ])
  if (!board) {
    // No fallback numbers: the page says the data is unavailable instead.
    return NextResponse.json(
      { ok: false, error: 'Rating history is temporarily unavailable' },
      { status: 503, headers: rateLimitHeaders(rl) }
    )
  }

  return NextResponse.json(
    { ok: true, provider: 'live', sectors: ANALYST_SECTORS, ...board, latestCalls },
    { headers: rateLimitHeaders(rl) }
  )
}
