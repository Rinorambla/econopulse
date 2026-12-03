import { NextResponse } from 'next/server';
import { getTiingoMarketData, getTiingoHistorical } from '@/lib/tiingo';
import { getYahooQuotes } from '@/lib/yahooFinance';
import { fetchMultipleHistory, YahooHistory } from '@/lib/yahoo-history';
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit';

// Sector ETF mappings for performance analysis
const SECTOR_ETFS = {
  'Technology': 'XLK',
  'Healthcare': 'XLV', 
  'Financial': 'XLF',
  'Energy': 'XLE',
  'Consumer Discretionary': 'XLY',
  'Consumer Staples': 'XLP',
  'Industrials': 'XLI',
  'Materials': 'XLB',
  'Utilities': 'XLU',
  'Real Estate': 'XLRE',
  'Communication': 'XLC'
};

export async function GET(request: Request) {
  try {
    console.log('🔍 Sector performance: start');
    // Basic rate limit per IP (60/min)
    // Note: in-memory only; for production durability use Redis/etc.
    const ip = getClientIp(request);
    const rl = rateLimit(`sector:${ip}`, 60, 60_000);
    if (!rl.ok) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: rateLimitHeaders(rl) });
    }
    
    // Read optional timeframe query
    const url = new URL(request.url);
    const rawPeriod = (url.searchParams.get('period') || '').toLowerCase();
    // Support both canonical names and UI short-hands
    const periodMap: Record<string, string> = {
      '1d': 'daily', 'daily': 'daily',
      '1w': 'weekly', 'weekly': 'weekly',
      '1m': 'monthly', 'monthly': 'monthly',
      '3m': 'quarterly', 'quarterly': 'quarterly',
      '6m': 'sixmonth', 'sixmonth': 'sixmonth', 'halfyear': 'sixmonth',
      'ytd': 'ytd',
      '52w': 'fiftytwoweek', '1y': 'fiftytwoweek', 'yearly': 'fiftytwoweek', 'fiftytwoweek': 'fiftytwoweek'
    };
    const mapped = periodMap[rawPeriod] || '';
    const validPeriods = new Set(['daily','weekly','monthly','quarterly','sixmonth','ytd','fiftytwoweek']);
    const focusPeriod = validPeriods.has(mapped) ? mapped : '';

    const symbols = Object.values(SECTOR_ETFS);
    console.log(`📊 Requesting data for ${symbols.length} sector ETFs:`, symbols);
    
    // Fetch current day data
    // IMPORTANT: do not trust Tiingo IEX bulk quote fields for ETFs (can be inconsistent vs daily closes).
    // We will derive the "current" close from the latest daily bar to keep it consistent with historical closes.
    const sectorData = await getTiingoMarketData(symbols);
    
    // A partial answer (some sector ETFs missing) is treated like no answer: one
    // consistent source for all sectors beats a mix with holes in it.
    const missingSymbols = symbols.filter(sym => !sectorData?.some(item => item.symbol === sym));
    if (!sectorData || sectorData.length === 0 || missingSymbols.length > 0) {
      console.warn('⚠️ Tiingo returned no data (missing key or upstream issue). Falling back to Yahoo.');
      const fallback = await buildYahooFallback(symbols, focusPeriod);
      if (fallback) {
        const res = NextResponse.json(fallback.body, { status: 200 });
        applyCacheHeaders(res, 300);
        applyRateLimitHeaders(res, rl);
        return res;
      }
    }

    if (!sectorData || sectorData.length === 0) {
      // Last resort: serve stale cache if we have one (rather than failing the UI)
      if (CACHE.data) {
        console.warn('⚠️ Serving stale sector cache after upstream failure');
        const res = NextResponse.json({ ...CACHE.data, stale: true }, { status: 200 });
        applyRateLimitHeaders(res, rl);
        return res;
      }
      // Truly nothing available — return 200 with empty sectors so UI shows a soft message
      return NextResponse.json(
        {
          success: false,
          sectors: [],
          lastUpdated: new Date().toISOString(),
          summary: { averagePerformance: 0, positiveSectors: 0, totalSectors: 0, marketSentiment: 'Neutral' },
          timestamp: new Date().toISOString(),
          source: 'unavailable',
          dataType: 'EMPTY',
          message: 'Market data is temporarily unavailable. Please retry in a moment.',
        },
        { status: 200 }
      );
    }

    console.log(`✅ Retrieved REAL data for ${sectorData.length} sectors from Tiingo`);
    
    // Fetch historical data for each symbol to calculate multi-period performance
    const historicalPromises = symbols.map(async (symbol) => {
      try {
        const historical = await getTiingoHistorical(symbol, 365); // Get 1 year of data
        return { symbol, historical };
      } catch (error) {
        console.warn(`❌ Error getting historical data for ${symbol}:`, error);
        return { symbol, historical: null };
      }
    });
    
    const historicalResults = await Promise.all(historicalPromises);
    const needYahooForFocus = Boolean(focusPeriod && focusPeriod !== 'daily');
    const needsYahooHistory = needYahooForFocus || historicalResults.some(r => !r.historical || (Array.isArray(r.historical) && r.historical.length < 2));
    let yahooHistMap: Map<string, YahooHistory> | null = null;
    if (needsYahooHistory) {
      try {
        const yh = await fetchMultipleHistory(symbols, '1y', '1d');
        yahooHistMap = new Map(yh.map(h => [h.symbol.toUpperCase(), h]));
        console.log(`✅ Yahoo history fallback ready for sectors`);
      } catch (e) {
        console.warn('⚠️ Yahoo history fallback failed:', e);
      }
    }
    console.log(`✅ Retrieved historical data for multi-period analysis`);

    // Helper function to calculate performance between two prices
    const calculatePerformance = (currentPrice: number, pastPrice: number | null) => {
      if (!pastPrice || pastPrice === 0) return 0;
      return ((currentPrice - pastPrice) / pastPrice) * 100;
    };

    // Helper: ensure historical is sorted by date ascending (YYYY-MM-DD or ISO)
    const sortHistoricalAsc = (historical: any[] | null) => {
      if (!historical) return [] as any[];
      return [...historical].sort((a, b) => {
        const ta = new Date(a?.date ?? 0).getTime();
        const tb = new Date(b?.date ?? 0).getTime();
        return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
      });
    };

    // Helper function to get historical close for specific trading-days back.
    // Expects `historicalSortedAsc` sorted oldest -> newest.
    const getHistoricalPrice = (historicalSortedAsc: any[] | null, daysBack: number) => {
      if (!historicalSortedAsc || historicalSortedAsc.length === 0) return null;
      const targetIndex = Math.max(0, historicalSortedAsc.length - 1 - daysBack);
      const v = historicalSortedAsc[targetIndex]?.close;
      return typeof v === 'number' ? v : null;
    };

    // Helper: get close on or after a specific date (for YTD)
    // Expects `historicalSortedAsc` sorted oldest -> newest.
    const getCloseOnOrAfter = (historicalSortedAsc: any[] | null, isoDate: string): number | null => {
      if (!historicalSortedAsc || historicalSortedAsc.length === 0) return null;
      const targetTs = new Date(isoDate).getTime();
      const rec = historicalSortedAsc.find(r => new Date(r?.date ?? 0).getTime() >= targetTs);
      return rec && typeof rec.close === 'number' ? rec.close : null;
    };

    // Transform data for sector performance display with multi-period analysis
    const sectorPerformance = Object.entries(SECTOR_ETFS).map(([sectorName, symbol]) => {
      const currentData = sectorData.find(item => item.symbol === symbol);
      const historicalData = historicalResults.find(item => item.symbol === symbol)?.historical;
      
      // No quote from either source: leave the sector out rather than report 0%.
      if (!currentData) return null;

      const hasData = 'data' in currentData && (currentData as any).data;
      const historicalSorted = sortHistoricalAsc(Array.isArray(historicalData) ? historicalData : null);

      // Prefer latest daily close (same scale as historical closes)
      const latestTiingoClose = getHistoricalPrice(historicalSorted, 0);

      // Optional Yahoo fallback for current close if Tiingo daily bars unavailable
      const fromYahooAny = yahooHistMap ? yahooHistMap.get(symbol) : null;
      const yBarsAny = fromYahooAny?.bars;
      const latestYahooClose = (() => {
        if (!yBarsAny || yBarsAny.length === 0) return null;
        const last = (yBarsAny as any)[yBarsAny.length - 1];
        return typeof last?.close === 'number' ? last.close : null;
      })();

      // As a last resort, fall back to quote price
      const quotePriceRaw = hasData ? (currentData as any).data.price : (currentData as any).price;
      const quotePrice = Number(quotePriceRaw);
      const currentPrice = (typeof latestTiingoClose === 'number' && latestTiingoClose > 0)
        ? latestTiingoClose
        : (typeof latestYahooClose === 'number' && latestYahooClose > 0)
          ? latestYahooClose
          : (Number.isFinite(quotePrice) ? quotePrice : 0);

      // Tiingo IEX bulk quotes can occasionally be stale/inconsistent for ETFs.
      // Prefer the most recent close from the same historical series when the quote deviates too much.
      const lastHistCloseRaw = historicalSorted.length ? historicalSorted[historicalSorted.length - 1]?.close : null;
      const lastHistClose = typeof lastHistCloseRaw === 'number' ? lastHistCloseRaw : null;
      const useHistAsCurrent = (() => {
        if (lastHistClose === null) return false;
        if (!Number.isFinite(currentPrice) || currentPrice <= 0) return true;
        // If quote is off by >20% vs last close, treat it as unreliable.
        const rel = Math.abs(currentPrice - lastHistClose) / (lastHistClose || 1);
        return rel > 0.20;
      })();
      const currentPriceEffective = useHistAsCurrent ? (lastHistClose ?? 0) : currentPrice;
      
      // Calculate multi-period performance using trading-day approximations
      const fromYahoo = (!historicalSorted || historicalSorted.length < 2) && yahooHistMap ? yahooHistMap.get(symbol) : null;
      const yBars = fromYahoo?.bars;
      const getYahooCloseNDaysAgo = (approxDays: number): number | null => {
        if (!yBars || yBars.length < 2) return null;
        // Find the bar closest to N calendar days ago from the latest bar
        const latestBar = yBars[yBars.length - 1] as any;
        if (!latestBar || typeof latestBar.time !== 'number') return null;
        const targetTs = latestBar.time - (approxDays * 24 * 60 * 60 * 1000);
        let closestBar: any = null;
        let minDiff = Infinity;
        for (let i = 0; i < yBars.length; i++) {
          const bar = yBars[i] as any;
          if (typeof bar?.time !== 'number') continue;
          const diff = Math.abs(bar.time - targetTs);
          if (diff < minDiff) {
            minDiff = diff;
            closestBar = bar;
          }
        }
        return closestBar && typeof closestBar.close === 'number' ? closestBar.close : null;
      };
      const weeklyPrice = fromYahoo ? getYahooCloseNDaysAgo(7) : getHistoricalPrice(historicalSorted, 5);
      const monthlyPrice = fromYahoo ? getYahooCloseNDaysAgo(30) : getHistoricalPrice(historicalSorted, 22);
      const quarterlyPrice = fromYahoo ? getYahooCloseNDaysAgo(90) : getHistoricalPrice(historicalSorted, 66);
      const sixMonthPrice = fromYahoo ? getYahooCloseNDaysAgo(180) : getHistoricalPrice(historicalSorted, 126);
      const fiftyTwoWeekPrice = fromYahoo ? getYahooCloseNDaysAgo(365) : getHistoricalPrice(historicalSorted, 252);
      // YTD: price at first trading day of current year
      const now = new Date();
      const startOfYearIso = `${now.getFullYear()}-01-01`;
      const ytdBasePrice = fromYahoo ? (() => {
        if (!yBars || yBars.length === 0) return null;
        const targetTs = new Date(startOfYearIso).getTime();
        for (let i = 0; i < yBars.length; i++) {
          const b = (yBars as any)[i];
          if (typeof b?.time === 'number' && b.time >= targetTs) {
            return typeof b.close === 'number' ? b.close : null;
          }
        }
        return null;
      })() : getCloseOnOrAfter(historicalSorted, startOfYearIso);

      let daily = hasData ? (currentData as any).data.changePercent : (currentData as any).changePercent;
      if (daily === undefined || daily === null) {
        // Fallback: compute daily change from last two closes if available (Tiingo or Yahoo)
        const lastClose = fromYahoo ? getYahooCloseNDaysAgo(0) : getHistoricalPrice(historicalSorted, 0);
        const prevClose = fromYahoo ? getYahooCloseNDaysAgo(1) : getHistoricalPrice(historicalSorted, 1);
        if (typeof lastClose === 'number' && typeof prevClose === 'number' && prevClose !== 0) {
          daily = ((lastClose - prevClose) / prevClose) * 100;
        } else {
          daily = 0;
        }
      }

      // If quote-based daily looks suspicious, compute from closes to keep consistent.
      if (!Number.isFinite(Number(daily)) || Math.abs(Number(daily)) > 25) {
        const lastClose = fromYahoo ? getYahooCloseNDaysAgo(0) : getHistoricalPrice(historicalSorted, 0);
        const prevClose = fromYahoo ? getYahooCloseNDaysAgo(1) : getHistoricalPrice(historicalSorted, 1);
        if (typeof lastClose === 'number' && typeof prevClose === 'number' && prevClose !== 0) {
          daily = ((lastClose - prevClose) / prevClose) * 100;
        } else {
          daily = 0;
        }
      }

      // If we used historical close as current, recompute daily from that same series for consistency.
      if (useHistAsCurrent) {
        const lastClose = fromYahoo ? getYahooCloseNDaysAgo(0) : getHistoricalPrice(historicalSorted, 0);
        const prevClose = fromYahoo ? getYahooCloseNDaysAgo(1) : getHistoricalPrice(historicalSorted, 1);
        if (typeof lastClose === 'number' && typeof prevClose === 'number' && prevClose !== 0) {
          daily = ((lastClose - prevClose) / prevClose) * 100;
        }
      }

      let weekly = calculatePerformance(currentPriceEffective, weeklyPrice);
      let monthly = calculatePerformance(currentPriceEffective, monthlyPrice);
      let quarterly = calculatePerformance(currentPriceEffective, quarterlyPrice);
      let sixMonth = calculatePerformance(currentPriceEffective, sixMonthPrice);
      let fiftyTwoWeek = calculatePerformance(currentPriceEffective, fiftyTwoWeekPrice);
      let ytd = calculatePerformance(currentPriceEffective, ytdBasePrice);

      // If focusing on a specific period and Yahoo history is available, override that period from Yahoo
      if (yBars && focusPeriod) {
        const yGet = (d: number) => {
          const idx = Math.max(0, yBars.length - 1 - d);
          const ref = (yBars as any)[idx];
          return typeof ref?.close === 'number' ? ref.close : null;
        };
        if (focusPeriod === 'weekly') weekly = calculatePerformance(currentPriceEffective, yGet(5));
        if (focusPeriod === 'monthly') monthly = calculatePerformance(currentPriceEffective, yGet(22));
        if (focusPeriod === 'quarterly') quarterly = calculatePerformance(currentPriceEffective, yGet(66));
        if (focusPeriod === 'sixmonth') sixMonth = calculatePerformance(currentPriceEffective, yGet(126));
        if (focusPeriod === 'fiftytwoweek') fiftyTwoWeek = calculatePerformance(currentPriceEffective, yGet(252));
        if (focusPeriod === 'ytd') {
          const now = new Date();
          const ts = new Date(`${now.getFullYear()}-01-01`).getTime();
          let base: number | null = null;
          for (let i = 0; i < yBars.length; i++) {
            const b = (yBars as any)[i];
            if (typeof b?.time === 'number' && b.time >= ts) { base = typeof b.close === 'number' ? b.close : null; break; }
          }
          ytd = calculatePerformance(currentPriceEffective, base);
        }
      }

      let status: 'positive' | 'negative' | 'neutral';
      if (daily > 0.5) {
        status = 'positive';
      } else if (daily < -0.5) {
        status = 'negative';
      } else {
        status = 'neutral';
      }

      const perf = {
        sector: sectorName,
        name: sectorName,
        daily: Number(daily.toFixed(2)),
        weekly: Number(weekly.toFixed(2)),
        monthly: Number(monthly.toFixed(2)),
        quarterly: Number(quarterly.toFixed(2)),
        sixMonth: Number((Number.isFinite(sixMonth) ? sixMonth : 0).toFixed(2)),
        ytd: Number((Number.isFinite(ytd) ? ytd : 0).toFixed(2)),
        fiftyTwoWeek: Number((Number.isFinite(fiftyTwoWeek) ? fiftyTwoWeek : 0).toFixed(2)),
        // Back-compat: yearly mirrors 52W
        yearly: Number((Number.isFinite(fiftyTwoWeek) ? fiftyTwoWeek : 0).toFixed(2)),
        marketCap: 0,
        volume: hasData ? (currentData as any).data.volume : (currentData as any).volume,
        topStocks: [currentData.symbol]
      } as const;

      // Return all periods regardless of focus (frontend will select which to display)
      return perf;
    }).filter((s): s is NonNullable<typeof s> => s !== null);

    // Sort by daily performance
    sectorPerformance.sort((a, b) => b.daily - a.daily);

    const avgPerformance = sectorPerformance.reduce((sum, sector) => sum + sector.daily, 0) / sectorPerformance.length;
    const positiveCount = sectorPerformance.filter(s => s.daily > 0).length;
    
    console.log(`✅ Sector analysis complete - Average Performance: ${avgPerformance.toFixed(2)}%`);
    console.log(`📈 Positive Sectors: ${positiveCount}/${sectorPerformance.length}`);

    const body = {
      success: true,
      sectors: sectorPerformance,
      lastUpdated: new Date().toISOString(),
      summary: {
        averagePerformance: Number(avgPerformance.toFixed(2)),
        positiveSectors: positiveCount,
        totalSectors: sectorPerformance.length,
        marketSentiment: avgPerformance > 0 ? 'Bullish' : 'Bearish'
      },
      timestamp: new Date().toISOString(),
      source: 'Tiingo API',
      dataType: 'REAL'
    };

    const res = NextResponse.json(body, { status: 200 });
    if (focusPeriod) {
      // Specific period requested: prefer fresh data
      res.headers.set('Cache-Control', 'no-store');
    } else {
      applyCacheHeaders(res, 300);
    }
    applyRateLimitHeaders(res, rl);
    return res;

  } catch (error) {
    console.error('❌ Error fetching sector performance:', error);
    // Last-resort: try Yahoo fallback without Tiingo
    try {
      const symbols = Object.values(SECTOR_ETFS);
      const fallback = await buildYahooFallback(symbols, '');
      if (fallback) {
        const res = NextResponse.json(fallback.body, { status: 200 });
        applyCacheHeaders(res, 300);
        return res;
      }
    } catch {}
    return NextResponse.json({ error: 'Failed to fetch sector performance' }, { status: 500 });
  }
}

// ----------------- Helpers: Yahoo Fallback + Cache headers -----------------
type SectorPerf = {
  sector: string;
  daily: number;
  weekly: number;
  monthly: number;
  quarterly: number;
  sixMonth: number;
  ytd: number;
  fiftyTwoWeek: number;
  yearly: number; // mirrors 52W for compatibility
  marketCap: number;
  volume: number;
  topStocks: string[];
};

type SectorResponse = {
  success: boolean;
  sectors: SectorPerf[];
  lastUpdated: string;
  summary: {
    averagePerformance: number;
    positiveSectors: number;
    totalSectors: number;
    marketSentiment: string;
  };
  timestamp: string;
  source: string;
  dataType: 'REAL' | 'FALLBACK';
};

const CACHE: { ts: number; data: SectorResponse } = { ts: 0, data: undefined as any };

function applyCacheHeaders(res: NextResponse, sMaxAge: number) {
  res.headers.set('Cache-Control', `s-maxage=${sMaxAge}, stale-while-revalidate=60`);
}

function applyRateLimitHeaders(res: NextResponse, rl: ReturnType<typeof rateLimit>) {
  const hdrs = rateLimitHeaders(rl);
  Object.entries(hdrs).forEach(([k, v]) => res.headers.set(k, v));
}

async function buildYahooFallback(symbols: string[], focusPeriod: string): Promise<{ body: SectorResponse } | null> {
  try {
    // Serve cached if fresh (< 5 minutes)
    if (CACHE.data && Date.now() - CACHE.ts < 5 * 60_000) {
      console.log('💾 Sector fallback cache hit');
      return { body: CACHE.data };
    }

    console.log('🔄 Building Yahoo fallback for sectors');
    const quotes = await getYahooQuotes(symbols);
    // Fetch 1y daily history for multi-period performance
    const histories: YahooHistory[] = await fetchMultipleHistory(symbols, '1y', '1d');

    const histMap = new Map(histories.map(h => [h.symbol.toUpperCase(), h]));

    const getCloseNDaysAgo = (h: YahooHistory | undefined, approxDays: number): number | null => {
      if (!h || !h.bars || h.bars.length < 2) return null;
      const bars = h.bars;
      // Find bar closest to N calendar days ago from latest bar
      const latestBar = bars[bars.length - 1];
      if (!latestBar || typeof latestBar.time !== 'number') return null;
      const targetTs = latestBar.time - (approxDays * 24 * 60 * 60 * 1000);
      let closestBar: typeof bars[0] | null = null;
      let minDiff = Infinity;
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        if (typeof bar?.time !== 'number') continue;
        const diff = Math.abs(bar.time - targetTs);
        if (diff < minDiff) {
          minDiff = diff;
          closestBar = bar;
        }
      }
      return closestBar && typeof closestBar.close === 'number' ? closestBar.close : null;
    };
    const getCloseOnOrAfter = (h: YahooHistory | undefined, isoDate: string): number | null => {
      if (!h || !h.bars || h.bars.length === 0) return null;
      const ts = new Date(isoDate).getTime();
      const bars = h.bars;
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (typeof b?.time === 'number' && b.time >= ts) {
          const v = b.close;
          return typeof v === 'number' ? v : null;
        }
      }
      return null;
    };

    const calcPerf = (current: number, past: number | null) => {
      if (!current || !past || past === 0) return 0;
      return ((current - past) / past) * 100;
    };

    const sectors: SectorPerf[] = Object.entries(SECTOR_ETFS).map(([sectorName, symbol]) => {
      const q = quotes.find(q => q.ticker.toUpperCase() === symbol);
      const h = histMap.get(symbol);
      const current = q?.price || 0;
      const daily = q?.changePercent ?? 0;
      const weekly = calcPerf(current, getCloseNDaysAgo(h, 7));
      const monthly = calcPerf(current, getCloseNDaysAgo(h, 30));
      const quarterly = calcPerf(current, getCloseNDaysAgo(h, 90));
      const sixMonth = calcPerf(current, getCloseNDaysAgo(h, 180));
      const fiftyTwoWeek = calcPerf(current, getCloseNDaysAgo(h, 365));
      const now = new Date();
      const ytdBase = getCloseOnOrAfter(h, `${now.getFullYear()}-01-01`);
      const ytd = calcPerf(current, ytdBase);

      const perf = {
        sector: sectorName,
        name: sectorName,
        daily: Number(daily.toFixed(2)),
        weekly: Number(weekly.toFixed(2)),
        monthly: Number(monthly.toFixed(2)),
        quarterly: Number(quarterly.toFixed(2)),
        sixMonth: Number((Number.isFinite(sixMonth) ? sixMonth : 0).toFixed(2)),
        ytd: Number((Number.isFinite(ytd) ? ytd : 0).toFixed(2)),
        fiftyTwoWeek: Number((Number.isFinite(fiftyTwoWeek) ? fiftyTwoWeek : 0).toFixed(2)),
        yearly: Number((Number.isFinite(fiftyTwoWeek) ? fiftyTwoWeek : 0).toFixed(2)),
        marketCap: 0,
        volume: q?.volume || 0,
        topStocks: [symbol]
      };

      // Always return all periods; frontend chooses which to display
      return perf as SectorPerf;
    });

    sectors.sort((a, b) => b.daily - a.daily);
    const avg = sectors.reduce((s, x) => s + x.daily, 0) / (sectors.length || 1);
    const pos = sectors.filter(s => s.daily > 0).length;

    const body: SectorResponse = {
      success: true,
      sectors,
      lastUpdated: new Date().toISOString(),
      summary: {
        averagePerformance: Number(avg.toFixed(2)),
        positiveSectors: pos,
        totalSectors: sectors.length,
        marketSentiment: avg > 0 ? 'Bullish' : 'Bearish'
      },
      timestamp: new Date().toISOString(),
      source: 'Yahoo Finance',
      dataType: 'FALLBACK'
    };

    CACHE.ts = Date.now();
    CACHE.data = body;
    return { body };
  } catch (e) {
    console.error('❌ Yahoo fallback failed:', e);
    return null;
  }
}
