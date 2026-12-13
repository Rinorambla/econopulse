// Market tape for the home page: last price and daily change for a handful of
// benchmarks, from one Yahoo request. Cached for two minutes so a visit to the
// landing page never costs more than that.

import { unstable_cache } from 'next/cache';

export interface TapeQuote {
  symbol: string;
  label: string;
  price: number;
  /** Daily change: percent, or basis points for yields. */
  change: number;
  unit: 'pct' | 'bp';
  decimals: number;
  suffix: string;
  /** Unix seconds of the last trade. */
  time: number;
}

const ITEMS: Array<{ symbol: string; label: string; decimals: number; yield?: boolean }> = [
  { symbol: '^GSPC', label: 'S&P 500', decimals: 2 },
  { symbol: '^NDX', label: 'Nasdaq 100', decimals: 2 },
  { symbol: '^STOXX50E', label: 'Stoxx 50', decimals: 2 },
  { symbol: '^TNX', label: 'US 10Y', decimals: 3, yield: true },
  { symbol: '^VIX', label: 'VIX', decimals: 2 },
  { symbol: 'EURUSD=X', label: 'EUR/USD', decimals: 4 },
  { symbol: 'GC=F', label: 'Gold', decimals: 1 },
  { symbol: 'BTC-USD', label: 'Bitcoin', decimals: 0 },
];

const MIN_QUOTES = 4;

interface SparkSeries {
  meta?: { regularMarketPrice?: number; regularMarketTime?: number };
  indicators?: { quote?: Array<{ close?: Array<number | null> }> };
}
interface SparkPayload {
  spark?: { result?: Array<{ symbol?: string; response?: SparkSeries[] }> };
}

async function compute(): Promise<TapeQuote[]> {
  const qs = new URLSearchParams({ symbols: ITEMS.map((i) => i.symbol).join(','), range: '5d', interval: '1d' });
  const res = await fetch(`https://query1.finance.yahoo.com/v7/finance/spark?${qs}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    cache: 'no-store',
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`tape ${res.status}`);
  const j = (await res.json()) as SparkPayload;
  const bySymbol = new Map<string, SparkSeries | undefined>();
  for (const item of j?.spark?.result || []) bySymbol.set(String(item?.symbol).toUpperCase(), item?.response?.[0]);

  const out: TapeQuote[] = [];
  for (const it of ITEMS) {
    const resp = bySymbol.get(it.symbol.toUpperCase());
    const closes = (resp?.indicators?.quote?.[0]?.close || []).filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
    const price = typeof resp?.meta?.regularMarketPrice === 'number' ? resp.meta.regularMarketPrice : closes[closes.length - 1];
    // The last bar is the session the price belongs to, so the one before it is the previous close.
    const prev = closes[closes.length - 2];
    if (!Number.isFinite(price) || !Number.isFinite(prev) || !(prev > 0)) continue;
    out.push({
      symbol: it.symbol,
      label: it.label,
      price,
      change: it.yield ? (price - prev) * 100 : ((price - prev) / prev) * 100,
      unit: it.yield ? 'bp' : 'pct',
      decimals: it.decimals,
      suffix: it.yield ? '%' : '',
      time: Number(resp?.meta?.regularMarketTime) || 0,
    });
  }
  // Thrown rather than returned so a bad answer is not cached.
  if (out.length < MIN_QUOTES) throw new Error('tape incomplete');
  return out;
}

const cached = unstable_cache(compute, ['home-tape-v1'], { revalidate: 120 });

/** Null when the quotes cannot be fetched: the tape is then simply not shown. */
export async function getHomeTape(): Promise<TapeQuote[] | null> {
  try { return await cached(); } catch { return null; }
}
