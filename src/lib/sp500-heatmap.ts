// Server-only: everything the S&P 500 heat map needs in one answer — every
// constituent with its sector, today's index and sector weights, last price and
// the return over seven periods.
//
// Weights are rebuilt from the funds' share counts and the latest prices, so
// they are today's weights rather than those printed in yesterday's file.

import { unstable_cache } from 'next/cache';
import { computeHorizons } from '@/lib/perf-horizons';
import { getSp500Constituents } from '@/lib/sp500-constituents';
import type { HeatStock, PeriodReturns, Sp500Heatmap } from '@/lib/sp500-shared';

const INDEX = '^GSPC';
const BATCH = 20;
const CONCURRENCY = 6;

interface Quote { price: number; asOf: number; perf: PeriodReturns }

/** One year of daily closes for up to 20 symbols (Yahoo spark), reduced to period returns. */
async function fetchBatch(symbols: string[]): Promise<Record<string, Quote>> {
  const out: Record<string, Quote> = {};
  const qs = new URLSearchParams({ symbols: symbols.join(','), range: '1y', interval: '1d' });
  for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
    try {
      const res = await fetch(`https://${host}/v7/finance/spark?${qs}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(9000),
        cache: 'no-store',
      });
      if (!res.ok) continue;
      const js = await res.json();
      for (const item of js?.spark?.result || []) {
        const symbol = String(item?.symbol || '').toUpperCase();
        const resp = item?.response?.[0];
        if (!symbol || !resp) continue;
        const h = computeHorizons(resp.timestamp || [], resp.indicators?.quote?.[0]?.close || []);
        if (h) out[symbol] = { price: h.last, asOf: h.asOf, perf: { d1: h.d1, w1: h.w1, m1: h.m1, m3: h.m3, m6: h.m6, ytd: h.ytd, y1: h.y1 } };
      }
      if (Object.keys(out).length) return out;
    } catch { /* try the other host */ }
  }
  return out;
}

async function fetchQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  const batches: string[][] = [];
  for (let i = 0; i < symbols.length; i += BATCH) batches.push(symbols.slice(i, i + BATCH));
  const out: Record<string, Quote> = {};
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < batches.length) Object.assign(out, await fetchBatch(batches[next++]));
    }),
  );
  // One more pass for symbols a failed batch left behind.
  const missing = symbols.filter((s) => !out[s]);
  if (missing.length && missing.length <= 120) {
    for (let i = 0; i < missing.length; i += BATCH) Object.assign(out, await fetchBatch(missing.slice(i, i + BATCH)));
  }
  return out;
}

// Company names as State Street prints them: "+" stands for "&" and some carry a "/THE" suffix.
const cleanName = (name: string): string => name.replace(/\s\+\s/g, ' & ').replace(/(\w)\+(\w)/g, '$1&$2').replace(/\/THE$/i, '').trim();

const round = (v: number, digits: number): number => Number(v.toFixed(digits));

async function build(): Promise<Sp500Heatmap> {
  const constituents = await getSp500Constituents();
  const quotes = await fetchQuotes([INDEX, ...constituents.list.map((c) => c.symbol)]);

  const priced = constituents.list.filter((c) => quotes[c.symbol]);
  // A map with holes is worse than none: the caller reports the failure and retries.
  if (priced.length < constituents.list.length * 0.97) {
    throw new Error(`quotes for ${priced.length} of ${constituents.list.length} constituents`);
  }

  let total = 0;
  const sectorTotal = new Map<string, number>();
  for (const c of priced) {
    const price = quotes[c.symbol].price;
    total += c.shares * price;
    sectorTotal.set(c.sector, (sectorTotal.get(c.sector) || 0) + c.sectorShares * price);
  }

  let asOf = 0;
  const stocks: HeatStock[] = priced.map((c) => {
    const q = quotes[c.symbol];
    if (q.asOf > asOf) asOf = q.asOf;
    return {
      symbol: c.symbol,
      name: cleanName(c.name),
      sector: c.sector,
      weight: round((c.shares * q.price * 100) / total, 4),
      sectorWeight: round((c.sectorShares * q.price * 100) / (sectorTotal.get(c.sector) || 1), 3),
      price: round(q.price, q.price < 10 ? 3 : 2),
      perf: q.perf,
    };
  });
  stocks.sort((a, b) => b.weight - a.weight);

  const none: PeriodReturns = { d1: null, w1: null, m1: null, m3: null, m6: null, ytd: null, y1: null };
  return {
    session: new Date(asOf * 1000).toISOString().slice(0, 10),
    updatedAt: new Date().toISOString(),
    holdingsAsOf: constituents.asOf,
    holdingsSource: constituents.source,
    index: quotes[INDEX]?.perf || none,
    stocks,
  };
}

// Two minutes, shared by all server instances; a failed build is not cached.
const cached = unstable_cache(build, ['sp500-heatmap-v2'], { revalidate: 120 });

export async function getSp500Heatmap(): Promise<Sp500Heatmap> {
  return cached();
}
