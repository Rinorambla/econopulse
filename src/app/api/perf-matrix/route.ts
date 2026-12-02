export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { computeHorizons, type PerfHorizons } from '@/lib/perf-horizons';

// Multi-horizon performance (1D … 1Y) per symbol, computed server-side from one
// year of daily closes (Yahoo spark endpoint) so heat maps can colour every
// horizon at once without shipping the bars to the browser.
const CACHE = new Map<string, { at: number; data: PerfHorizons | null }>();
const TTL = 5 * 60 * 1000;
const BATCH = 20;
const MAX_SYMBOLS = 80;

async function fetchBatch(symbols: string[]): Promise<Record<string, PerfHorizons | null>> {
  const out: Record<string, PerfHorizons | null> = {};
  for (const s of symbols) out[s] = null;
  try {
    const qs = new URLSearchParams({ symbols: symbols.join(','), range: '1y', interval: '1d' });
    const r = await fetch(`https://query1.finance.yahoo.com/v7/finance/spark?${qs}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(9000),
      cache: 'no-store',
    });
    if (!r.ok) return out;
    const js: any = await r.json();
    for (const item of js?.spark?.result || []) {
      const sym = String(item?.symbol || '').toUpperCase();
      const resp = item?.response?.[0];
      if (!sym || !resp) continue;
      out[sym] = computeHorizons(resp.timestamp || [], resp.indicators?.quote?.[0]?.close || []);
    }
  } catch { /* leave the batch as null */ }
  return out;
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req as unknown as Request);
  const rl = rateLimit(`perf-matrix:${ip}`, 30, 60_000);
  if (!rl.ok) return new NextResponse('rate_limited', { status: 429, headers: { ...rateLimitHeaders(rl) } });
  try {
    const csv = new URL(req.url).searchParams.get('symbols')?.trim() || '';
    const symbols = [...new Set(csv.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, MAX_SYMBOLS);
    if (!symbols.length) {
      return NextResponse.json({ ok: false, error: 'missing symbols' }, { status: 400, headers: rateLimitHeaders(rl) });
    }

    const now = Date.now();
    const data: Record<string, PerfHorizons> = {};
    const missing: string[] = [];
    for (const s of symbols) {
      const c = CACHE.get(s);
      // A failed lookup is retried soon instead of blanking the tile for the full TTL.
      if (c && now - c.at < (c.data ? TTL : 30_000)) { if (c.data) data[s] = c.data; } else missing.push(s);
    }
    if (missing.length) {
      const batches: string[][] = [];
      for (let i = 0; i < missing.length; i += BATCH) batches.push(missing.slice(i, i + BATCH));
      const results = await Promise.all(batches.map(fetchBatch));
      for (const res of results) {
        for (const [sym, h] of Object.entries(res)) {
          CACHE.set(sym, { at: now, data: h });
          if (h) data[sym] = h;
        }
      }
    }
    return NextResponse.json({ ok: true, data }, { headers: { ...rateLimitHeaders(rl), 'Cache-Control': 'public, max-age=120' } });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || 'error' }, { status: 500, headers: rateLimitHeaders(rl) });
  }
}
