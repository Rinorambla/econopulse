// Regular-session quotes for a large universe in a handful of batched calls
// (server-only). Every figure of a row belongs to the same session: last
// regular trade, the close before it, consolidated volume, the day's range and
// the moving averages. Pre-market and after-hours prints are never mixed in.

import { getYahooCrumb, invalidateYahooCrumb } from './yahoo-options-direct';

export interface SessionQuote {
  symbol: string;
  name: string | null;
  price: number;
  previousClose: number | null;
  /** Last price minus the previous close. */
  change: number;
  changePercent: number;
  /** Consolidated shares traded in the session; null where the market reports none (FX). */
  volume: number | null;
  /** Average daily volume over three months. */
  avgVolume: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  ma50: number | null;
  ma200: number | null;
  /** Epoch milliseconds of the last regular-session trade. */
  marketTime: number | null;
  /** PRE | REGULAR | POST | CLOSED … as reported for the listing exchange. */
  marketState: string | null;
  /** EQUITY | ETF | CRYPTOCURRENCY | CURRENCY … */
  quoteType: string | null;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const HOSTS = ['query2.finance.yahoo.com', 'query1.finance.yahoo.com'];
const CHUNK = 100;
const CONCURRENCY = 3;

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const positive = (v: unknown): number | null => {
  const n = finite(v);
  return n != null && n > 0 ? n : null;
};

async function fetchChunk(symbols: string[]): Promise<any[]> {
  let renewed = false;
  for (;;) {
    const auth = await getYahooCrumb();
    if (!auth) return [];
    let unauthorized = false;
    for (const host of HOSTS) {
      try {
        const res = await fetch(
          `https://${host}/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(','))}&crumb=${encodeURIComponent(auth.crumb)}`,
          { headers: { 'User-Agent': UA, Accept: 'application/json', Cookie: auth.cookie }, cache: 'no-store', signal: AbortSignal.timeout(8000) },
        );
        if (res.status === 401 || res.status === 403) { unauthorized = true; break; }
        if (!res.ok) continue;
        const rows = (await res.json())?.quoteResponse?.result;
        if (Array.isArray(rows)) return rows;
      } catch { /* try the other host */ }
    }
    if (!unauthorized || renewed) return [];
    renewed = true;
    invalidateYahooCrumb(auth.crumb);
  }
}

function toQuote(r: any): SessionQuote | null {
  const price = positive(r?.regularMarketPrice);
  if (!r?.symbol || price == null) return null;
  const previousClose = positive(r.regularMarketPreviousClose);
  // Derived from the two prices, so last, change and percent always agree with
  // each other (the feed's own change for crypto is a rolling 24 hours instead).
  const change = previousClose != null ? price - previousClose : finite(r.regularMarketChange) ?? 0;
  const changePercent = previousClose != null ? (change / previousClose) * 100 : finite(r.regularMarketChangePercent) ?? 0;
  const time = positive(r.regularMarketTime);
  return {
    symbol: String(r.symbol).toUpperCase(),
    name: r.longName || r.shortName || null,
    price,
    previousClose,
    change,
    changePercent,
    volume: positive(r.regularMarketVolume),
    avgVolume: positive(r.averageDailyVolume3Month),
    dayHigh: positive(r.regularMarketDayHigh),
    dayLow: positive(r.regularMarketDayLow),
    ma50: positive(r.fiftyDayAverage),
    ma200: positive(r.twoHundredDayAverage),
    marketTime: time != null ? time * 1000 : null,
    marketState: typeof r.marketState === 'string' ? r.marketState : null,
    quoteType: typeof r.quoteType === 'string' ? r.quoteType : null,
  };
}

async function fetchInto(out: Map<string, SessionQuote>, symbols: string[]): Promise<void> {
  const chunks: string[][] = [];
  for (let i = 0; i < symbols.length; i += CHUNK) chunks.push(symbols.slice(i, i + CHUNK));
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      for (const row of await fetchChunk(chunks[next++])) {
        const q = toQuote(row);
        if (q) out.set(q.symbol, q);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, worker));
}

/** Quotes keyed by upper-case symbol. Symbols the feed does not price are simply absent. */
export async function fetchSessionQuotes(symbols: string[]): Promise<Map<string, SessionQuote>> {
  const unique = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const out = new Map<string, SessionQuote>();
  await fetchInto(out, unique);
  // A second pass for whatever did not come back: a failed batch, or a quote the feed left out for a moment.
  const missing = unique.filter((s) => !out.has(s));
  if (missing.length && out.size) await fetchInto(out, missing);
  return out;
}
