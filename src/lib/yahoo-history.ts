// Yahoo historical / intraday price fetcher (lightweight)
export interface YahooBar { time: number; open: number; high: number; low: number; close: number; volume: number }
export interface YahooHistory { symbol: string; bars: YahooBar[] }

interface ChartResultMeta {
  regularMarketPrice?: number
  previousClose?: number
  currency?: string
}

const INTERVAL_SECONDS: Record<string, number> = {
  '1m': 60, '2m': 120, '5m': 300, '15m': 900, '30m': 1800, '60m': 3600, '1h': 3600, '90m': 5400,
  '1d': 86_400, '5d': 5 * 86_400, '1wk': 7 * 86_400, '1mo': 28 * 86_400, '3mo': 89 * 86_400,
}

// Yahoo appends the live quote as an extra element stamped with the current
// time. When that stamp falls inside the period of the bar before it (same
// 30-minute slot, same week…) it is the same bar, not a new one: left as is,
// charts show a duplicate candle at the right edge.
function foldLiveBar(bars: YahooBar[], interval: string): void {
  const sec = INTERVAL_SECONDS[interval]
  if (!sec || bars.length < 2) return
  const last = bars[bars.length - 1]
  const prev = bars[bars.length - 2]
  const gap = (last.time - prev.time) / 1000
  // Daily and longer periods vary in length (DST, month ends), so leave slack.
  if (gap >= (sec >= 86_400 ? sec * 0.9 : sec)) return
  prev.high = Math.max(prev.high, last.high)
  prev.low = Math.min(prev.low, last.low)
  prev.close = last.close
  if (!prev.volume) prev.volume = last.volume
  bars.pop()
}

export async function fetchYahooHistory(symbol: string, range: string = '5d', interval: string = '1d', prePost: boolean = false): Promise<YahooHistory | null> {
  try {
    // `range=max` makes Yahoo ignore the interval and answer with 3-month bars;
    // an explicit period keeps the weekly / monthly granularity that was asked for.
    const span = range === 'max'
      ? `period1=0&period2=${Math.floor(Date.now() / 1000)}`
      : `range=${encodeURIComponent(range)}`
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${span}&interval=${encodeURIComponent(interval)}${prePost ? '&includePrePost=true' : ''}`
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) })
    if (!res.ok) return null
    const json = await res.json()
    const r = json?.chart?.result?.[0]
    if (!r?.timestamp || !r?.indicators?.quote?.[0]) return null
    const quote = r.indicators.quote[0]
    const opens = quote.open || []
    const highs = quote.high || []
    const lows = quote.low || []
    const closes = quote.close || []
    const volumes = quote.volume || []
    const bars: YahooBar[] = r.timestamp.map((t: number, idx: number) => {
      const o = opens[idx]; const h = highs[idx]; const l = lows[idx]; const c = closes[idx]; const v = volumes[idx]
      if ([o,h,l,c].some(vv => typeof vv !== 'number')) return null
      return { time: t * 1000, open: o, high: h, low: l, close: c, volume: typeof v === 'number' ? v : 0 }
    }).filter(Boolean) as YahooBar[]
    foldLiveBar(bars, interval)
    return { symbol: symbol.toUpperCase(), bars }
  } catch (e) {
    return null
  }
}

export async function fetchMultipleHistory(symbols: string[], range='5d', interval='1d'): Promise<YahooHistory[]> {
  const out: YahooHistory[] = []
  // small concurrency control
  for (const sym of symbols) {
    const h = await fetchYahooHistory(sym, range, interval)
    if (h) out.push(h)
    await new Promise(r=>setTimeout(r,80))
  }
  return out
}
