export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

import { NextResponse, NextRequest } from 'next/server';
import { getTiingoMarketData } from '@/lib/tiingo';
import { fetchSessionQuotes, type SessionQuote } from '@/lib/session-quotes';
import { marketCache, getCacheKey } from '@/lib/cache';
import { getClientIp, rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { SP500_ALL_SYMBOLS, SP500_SECTORS } from '@/lib/sp500-stocks';

// One instrument of the screener. Every figure is either reported by the feed
// for the regular session or computed from those figures with a fixed formula;
// a field is left out when its inputs are missing, never filled with a guess.
interface MarketDataItem {
  ticker: string;
  name: string;
  price: string;
  change: string;
  performance: string;
  volume: string;
  rawVolume?: number;
  /** Position against the 50- and 200-day averages; '' when they are not available. */
  trend: string;
  /** Where the last price sits in the session's range; '' when there is no range. */
  demandSupply: string;
  sector: string;
  direction?: string;
  category?: string; // Core / Factor / Thematic / Commodity / International / Crypto / Forex / LargeCap
  previousClose?: number;
  dayHigh?: number;
  dayLow?: number;
  /** 0 = at the session low, 1 = at the session high. */
  rangePosition?: number;
  /** Average daily volume over three months. */
  avgVolume?: number;
  /** Session volume ÷ average daily volume. */
  relVolume?: number;
  ma50?: number;
  ma200?: number;
  aiSignal?: {
    momentum: number;          // 0-100, today's change confirmed by relative volume
    relativeStrength: number;  // 0-100 percentile vs universe
    volatility: 'Low'|'Normal'|'High'|'Extreme';
    breakout: boolean;
    meanReversion: 'Overbought'|'Oversold'|'Neutral';
    compositeScore: number;    // 0-100 composite
    label: 'STRONG BUY'|'BUY'|'HOLD'|'SELL'|'STRONG SELL';
    rationale: string;
    version: string;           // version tag for methodology tracking
  };
}

// Request timeout wrapper
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeoutHandle: NodeJS.Timeout | undefined;
  
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`${label} timeout after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([promise, timeoutPromise]);
    if (timeoutHandle) clearTimeout(timeoutHandle);
    return result;
  } catch (error) {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    throw error;
  }
}

// CORE SYMBOL UNIVERSE (balanced breadth, fast response)
const CORE_SYMBOLS = [
  // === MAJOR INDICES & BROAD MARKET ETFs ===
  'SPY','QQQ','IWM','DIA','VTI','VOO','VEA','VWO','EFA','EEM','ITOT','SPLG','SPDW','SPEM','SPTM',

  // === SECTOR ETFs ===
  'XLK','XLF','XLE','XLI','XLV','XLY','XLP','XLB','XLU','XLRE','VGT','VFH','VDE','VIS','VHT','VCR','VDC','VAW','VPU','VNQ',

  // === FACTOR / STYLE ===
  'RSP','MTUM','QUAL','VLUE','USMV','SPLV','VYM','DVY','SCHD','IWF','IWD','MGK','MGV',

  // === BOND & FIXED INCOME ETFs ===
  'AGG','BND','TLT','SHY','IEF','TIP','LQD','HYG','EMB','VGIT','VGSH','VGLT','VTEB',

  // === COMMODITIES & PRECIOUS METALS ETFs ===
  'GLD','SLV','GDX','GDXJ','IAU','DBO','USO','UNG','PDBC','OIH','XME',

  // === COMMODITY / RESOURCE THEMES ===
  'DBA','WEAT','CORN','SOYB','CPER','URA','LIT','TAN','ICLN','WOOD','PHO','XOP','XRT','XHB','SIL',

  // === THEMATIC / TECH / INNOVATION ===
  'SOXX','SMH','CLOU','SKYY','HACK','CIBR','BOTZ','ROBO','ARKK','ARKW','XBI','IBB','ITA','XAR','KWEB','KRE','IHI','XPH',

  // === INTERNATIONAL & EMERGING MARKETS ETFs ===
  'IEFA','IEMG','IXUS','VXUS','FXI','EWJ','EWZ','RSX','INDA','MCHI','EWY','EWT','EWH','EWW','EZA','EWC','EWU','EWG','EWQ','EWI','EWL','EWS','EWK','EWD',

  // === GROWTH & VALUE ETFs (core duplicates kept intentionally for clarity) ===
  'VUG','VTV','IVW','IVE','VBK','VBR','SPYG','SPYV',

  // === MEGA / LARGE CAP INDIVIDUAL STOCKS ===
  'AAPL','MSFT','GOOGL','AMZN','TSLA','NVDA','META','NFLX','JPM','BAC','V','MA','JNJ','PG','UNH','HD',
  'WMT','DIS','PFE','ABBV','ORCL','CRM','ADBE','INTC','AMD','CSCO','KO','PEP','NKE','MCD','COST','T','VZ','BA','GE','CAT','MS','GS','BK','BLK','SCHW','AVGO','ASML','SAP','BHP','RIO','SHEL'
];

// EXTENDED SYMBOLS (added when scope=full) – curated large caps, additional themes, commodities, volatility
const EXTENDED_SYMBOLS = [
  // ── Full S&P 500 breadth (all 503 constituents) ──
  ...SP500_ALL_SYMBOLS,
  // ── Nasdaq-100 extras not already covered ──
  'ADSK','ASML','AZN','BIIB','CDNS','CHTR','CPRT','CRWD','CTAS','CTSH','DDOG','DXCM','EA','EXC','FANG','FAST',
  'FTNT','GFS','GILD','HON','IDXX','ILMN','INTU','ISRG','KDP','KLAC','LCID','LRCX','LULU','MDLZ','MELI','MNST',
  'MRVL','MU','NXPI','ODFL','ON','PANW','PCAR','PDD','PEP','PYPL','REGN','ROST','SIRI','SNPS','TEAM','TMUS',
  'TTD','TTWO','VRSK','VRTX','WBA','WBD','WDAY','XEL','ZM','ZS',
  // ── Russell 1000 / Mid-large cap extras ──
  'AAP','ACAD','ACGL','ACI','ACM','ADM','AFG','AFRM','AGCO','AGNC','AKAM','ALK','ALSN','APLS','ARMK','ASH',
  'AVTR','AXTA','AYI','BALL','BCO','BERY','BFAM','BG','BIO','BJ','BLDR','BLD','BMRN','BOX','BPMC','BRBR',
  'BURL','CACI','CAH','CCL','CDW','CFR','CHE','CHRW','CIEN','CLF','CNH','CNM','COHR','COKE','COTY','CRBG',
  'CROX','CRUS','CW','CZR','DBX','DDS','DECK','DG','DKS','DLB','DNB','DOCU','DPZ','DT','DXC','EHC','ELS',
  'ENTG','ENV','EPAM','EQH','ERIE','ESI','EVR','EXEL','EXP','FAF','FCN','FHB','FIVE','FIX','FLR','FN','FNF',
  'FOUR','FRPT','FTI','FYBR','GAP','GGG','GH','GME','GMED','GNRC','GNTX','GPK','GTLB','GTLS','GXO','HALO',
  'HBI','HEI','HIMS','HLI','HOOD','HQY','HRB','HUBB','HUN','IAC','IBKR','ICUI','IGT','INFA','INSP','IOT',
  'IPGP','ITRI','JAZZ','JEF','JLL','KBR','KMPR','KNSL','LAMR','LECO','LEG','LEN','LFUS','LITE','LNTH','LPLA',
  'LSCC','M','MASI','MAT','MDB','MEDP','MIDD','MKL','MMS','MORN','MRO','MTCH','MTH','MTSI','MUSA','NCLH',
  'NDSN','NET','NFE','NLY','NOG','NOVT','NTLA','NTRA','NTNX','NVAX','NVT','OC','OGS','OKTA','OLLI','OMC',
  'OWL','PAYC','PCG','PCTY','PCVX','PEN','PFGC','PINS','PLNT','PNR','POOL','PPC','PRGS','PSTG','PVH','QGEN',
  'QRVO','R','RBA','RBC','RCL','RGA','RHI','RIVN','RKLB','RMBS','RNG','RPRX','RRX','RTO','S','SAIA','SAIC',
  'SBAC','SCI','SCSS','SEIC','SF','SFM','SHC','SHOO','SITE','SJM','SKX','SMG','SNAP','SNDR','SOFI','SQ',
  'SRPT','SSD','SSNC','STAA','STAG','STE','STLD','STN','STT','SUM','SWK','SWN','TAP','TDC','TECH','TER',
  'TFII','TFX','TGNA','THC','THG','THO','TKR','TKO','TNL','TOL','TPL','TPR','TPX','TREX','TRGP','TRH','TRMB',
  'TROW','TRU','TTEK','TWLO','TWO','TXG','U','UAA','UFPI','UHS','UI','ULTA','UNM','UPST','URI','VC','VEEV',
  'VFC','VICI','VIR','VKTX','VMI','VNT','VOYA','VST','VVV','W','WAL','WBS','WCC','WEX','WH','WMS','WOLF',
  'WSO','WTRG','WWD','XPO','XRAY','YETI','YUMC','ZBRA','ZG','ZI','ZWS',
  // ── Mega-cap individual stocks not in SP500 (ADRs / foreign) ──
  'TSM','BABA','JD','PDD','NIO','TCEHY','ASML','SAP','BHP','RIO','SHEL','TM','SONY','NVO','AZN','BP','UL','HSBC',
  'TD','RY','BNS','BMO','CM','CP','CNQ','SU','MFG','MUFG','SMFG','HMC','NTES','BIDU','LI','XPEV','TME',
  // ── Crypto-adjacent equities ──
  'COIN','MSTR','MARA','RIOT','HUT','CIFR','CLSK','BITF','HOOD','SOFI',
  // ── Additional Thematic / Factor / Niche ETFs ──
  'VIXY','UVXY','SVXY','BUG','CIBR','FIVG','CLOU','CLEAN','PHO','GRID','IDRV','PAVE','DRIV','FINX','XT','XTL',
  // ── Additional Commodities / Agri ──
  'JO','SGG','NIB','CANE','GLDM','KRBN','PALL','PPLT','SIVR',
  // ── Additional International single-country / regional ETFs ──
  'EPU','EIRL','EIS','ENZL','EPOL','ECH','EPI','SCHE','SCHF','SCHC','ASEA','VPL','GXC','ASHR','MCHI','INDA','EWZ','RSX','TUR',
  // ── REIT / Real Estate breadth ──
  'SCHH','IYR','REET','XLRE','PSR','RWO','RWX',
  // ── Additional Bonds / Yield curve ──
  'BIL','SHV','IEF','ZROZ','EDV','HYG','JNK','BKLN','SRLN','PFF','PGX','CWB','MBB','SCHZ','GOVT','MUB','BAB',
  // ── Leveraged / Inverse (liquid, options-heavy) ──
  'TQQQ','SQQQ','SPXL','SPXS','UPRO','SPXU','SOXL','SOXS','TNA','TZA','LABU','LABD','FAS','FAZ','TECL','TECS',
  'UDOW','SDOW','QLD','SSO','SDS','QID','TBT','TMF','TMV','NUGT','DUST','JNUG','JDST','BOIL','KOLD','UCO','SCO',
  // ── Income / Covered-call / Buffer ETFs ──
  'JEPI','JEPQ','QYLD','XYLD','RYLD','DIVO','SCHY','IDV','SPYD','HDV','NOBL','SDY','DGRO','DGRW','MOAT','COWZ','CALF',
  // ── Active / Growth / Innovation extras ──
  'ARKG','ARKF','ARKQ','ARKX','PRNT','IZRL','BLOK','BITQ','DAPP','WGMI','IPO','SPAK','FFTY','QQQJ','QQQM','ONEQ',
  // ── AI / Semis / Next-gen tech ──
  'AIQ','IGV','WCLD','XSW','IYW','FTEC','QTEC','PSI','XSD','SMCI','PLTR','SNOW','AI','BBAI','IONQ','QBTS','RGTI',
  'ARM','AVAV','KTOS','ACHR','JOBY','LUNR','RDW','ASTS','GSAT','VSAT','SATS',
  // ── Nuclear / Uranium / Energy transition ──
  'URNM','URNJ','NLR','SMR','OKLO','CCJ','UEC','DNN','NXE','LEU','BWXT','VRT','ETN','PWR','FSLR','ENPH','SEDG','RUN','NOVA','BE','PLUG','FCEL',
  // ── Pharma / Biotech extras ──
  'NVS','SNY','GSK','TAK','TEVA','RHHBY','BAYRY','MRNA','BNTX','NVAX','ALNY','INCY','NBIX','PCRX','RARE','IONS','ARWR','BEAM','CRSP','EDIT','NTLA',
  // ── Financials / Fintech extras ──
  'NU','PAGS','STNE','MELI','SE','GRAB','UBER','LYFT','DASH','ABNB','BKNG','EXPE','TCOM','DKNG','FLUT','PENN','CZR','LVS','WYNN','MGM',
  // ── Consumer / Retail extras ──
  'CMG','SBUX','YUM','QSR','DPZ','WING','CAVA','SHAK','TXRH','DRI','EAT','CELH','MNST','KDP','STZ','BF-B','TPB','PM','MO','BTI',
  // ── Industrials / Defense extras ──
  'LMT','RTX','NOC','GD','LHX','HII','TDG','HEI','AXON','CW','TXT','EMR','ROK','PH','DOV','IEX','XYL','AME','FTV','ITT',
  // ── Energy majors & midstream ──
  'XOM','CVX','COP','EOG','SLB','HAL','BKR','OXY','DVN','FANG','HES','MRO','APA','CTRA','EQT','AR','RRC','SWN',
  'KMI','WMB','OKE','ET','EPD','MPLX','PAA','ENB','TRP','LNG','TELL','FLNG',
  // ── Materials / Miners extras ──
  'FCX','NEM','GOLD','AEM','KGC','AU','HMY','PAAS','AG','HL','CDE','MP','ALB','SQM','LAC','VALE','SCCO','TECK','AA','CENX','X','NUE','STLD','CMC'
];

// Remove duplicates and ensure unique symbols
function buildUniverse(scope: string, limit?: number) {
  const base = [...CORE_SYMBOLS];
  if (scope === 'full') base.push(...EXTENDED_SYMBOLS);
  const uniq = [...new Set(base)];
  const maxEnv = parseInt(process.env.MAX_SYMBOL_UNIVERSE || '',10);
  const hardCap = !isNaN(maxEnv) ? maxEnv : 2000; // expanded universe: S&P500 + Nasdaq100 + Russell1000 extras + ETFs + thematics
  const appliedLimit = Math.min(limit || hardCap, hardCap);
  return uniq.slice(0, appliedLimit);
}

// Crypto and FX rows keep their plain tickers; the feed has its own notation for them.
const CRYPTO_SYMBOLS: string[] = ['BTCUSD','ETHUSD','SOLUSD','XRPUSD'];
const FOREX_PAIRS: string[] = ['EURUSD','GBPUSD','USDJPY','USDCHF','USDCAD'];

type Kind = 'equity' | 'crypto' | 'forex';
interface Instrument { ticker: string; feed: string; kind: Kind }

function listInstruments(universe: string[], crypto: boolean, forex: boolean): Instrument[] {
  const out: Instrument[] = universe.map((t) => ({ ticker: t, feed: t.replace('.', '-').toUpperCase(), kind: 'equity' }));
  if (crypto) for (const t of CRYPTO_SYMBOLS) out.push({ ticker: t, feed: `${t.slice(0, -3)}-USD`, kind: 'crypto' });
  if (forex) for (const t of FOREX_PAIRS) out.push({ ticker: t, feed: `${t}=X`, kind: 'forex' });
  return out;
}

interface Snapshot {
  rows: MarketDataItem[];
  /** When the quotes were read from the feed. */
  fetchedAt: string;
  /** State of the US equity session the rows describe, and its last trade. */
  session: { state: 'open' | 'closed'; lastTrade: string | null };
  /** False when the primary feed was down and only price, change and volume could be filled in. */
  complete: boolean;
}

const SNAPSHOT_TTL = 60_000;
const DEGRADED_TTL = 5 * 60_000;
const LAST_GOOD_TTL = 60 * 60_000;
const CDN_CACHE = 'public, s-maxage=60, stale-while-revalidate=120';

// Concurrent requests on a cold cache share one fetch.
const inflight = new Map<string, Promise<Snapshot>>();

function toRow(inst: Instrument, q: SessionQuote): MarketDataItem {
  const digits = inst.kind === 'forex' ? (q.price >= 20 ? 3 : 5) : q.price < 1 ? 4 : 2;
  const position = rangePosition(q.price, q.dayLow, q.dayHigh);
  const relVolume = q.volume != null && q.avgVolume != null ? q.volume / q.avgVolume : null;
  const listed = getTickerName(inst.ticker);
  const name =
    inst.kind === 'crypto' ? `${inst.ticker.slice(0, -3)} / USD`
    : inst.kind === 'forex' ? `${inst.ticker.slice(0, 3)}/${inst.ticker.slice(3)}`
    : listed !== inst.ticker ? listed : q.name || inst.ticker;
  return {
    ticker: inst.ticker,
    name,
    price: q.price.toFixed(digits),
    change: q.change.toFixed(digits),
    performance: q.changePercent.toFixed(2) + '%',
    volume: q.volume != null ? formatVolume(q.volume) : '—',
    rawVolume: q.volume ?? undefined,
    trend: trendOf(q.price, q.ma50, q.ma200),
    demandSupply: demandSupplyOf(position),
    sector: inst.kind === 'crypto' ? 'Cryptocurrency' : inst.kind === 'forex' ? 'Forex' : sectorOf(inst.ticker, q.quoteType),
    direction: q.change >= 0 ? 'up' : 'down',
    category: inst.kind === 'crypto' ? 'Crypto' : inst.kind === 'forex' ? 'Forex' : deriveCategory(inst.ticker),
    previousClose: q.previousClose ?? undefined,
    dayHigh: q.dayHigh ?? undefined,
    dayLow: q.dayLow ?? undefined,
    rangePosition: position != null ? +position.toFixed(3) : undefined,
    avgVolume: q.avgVolume ?? undefined,
    relVolume: relVolume != null ? +relVolume.toFixed(2) : undefined,
    ma50: q.ma50 ?? undefined,
    ma200: q.ma200 ?? undefined,
  };
}

// Used only while the primary feed is unreachable: last price, change and volume.
function toFallbackRow(item: any): MarketDataItem | null {
  const ticker = String(item?.symbol || '').toUpperCase();
  const price = Number(item?.price);
  if (!ticker || !(price > 0)) return null;
  const change = Number(item.change) || 0;
  const volume = Number(item.volume) || 0;
  return {
    ticker,
    name: getTickerName(ticker),
    price: price.toFixed(price < 1 ? 4 : 2),
    change: change.toFixed(2),
    performance: (Number(item.changePercent) || 0).toFixed(2) + '%',
    volume: volume > 0 ? formatVolume(volume) : '—',
    rawVolume: volume > 0 ? volume : undefined,
    trend: '',
    demandSupply: '',
    sector: sectorOf(ticker, null),
    direction: change >= 0 ? 'up' : 'down',
    category: deriveCategory(ticker),
  };
}

async function loadSnapshot(universe: string[], crypto: boolean, forex: boolean): Promise<Snapshot> {
  const list = listInstruments(universe, crypto, forex);
  const quotes = await fetchSessionQuotes(list.map((i) => i.feed));

  const rows: MarketDataItem[] = [];
  for (const inst of list) {
    const q = quotes.get(inst.feed);
    if (q) rows.push(toRow(inst, q));
  }

  let complete = true;
  if (rows.length < list.length / 2) {
    complete = false;
    const have = new Set(rows.map((r) => r.ticker));
    const missing = universe.filter((t) => !have.has(t));
    console.warn(`dashboard-data: primary feed returned ${rows.length}/${list.length} quotes, filling ${missing.length} from the fallback feed`);
    const fallback = await withTimeout(getTiingoMarketData(missing), 45000, 'Fallback quotes').catch(() => [] as any[]);
    for (const item of fallback || []) {
      const row = toFallbackRow(item);
      if (row && !have.has(row.ticker)) { rows.push(row); have.add(row.ticker); }
    }
  }

  addSignals(rows);

  // The US equity session sets the clock of the page; crypto and FX trade around it.
  const equities = list.filter((i) => i.kind === 'equity').map((i) => quotes.get(i.feed)).filter((q): q is SessionQuote => !!q);
  const reference = quotes.get('SPY') || equities[0];
  const lastTrade = equities.reduce((max, q) => Math.max(max, q.marketTime ?? 0), 0);
  return {
    rows,
    fetchedAt: new Date().toISOString(),
    session: {
      state: reference?.marketState === 'REGULAR' ? 'open' : 'closed',
      lastTrade: lastTrade ? new Date(lastTrade).toISOString() : null,
    },
    complete,
  };
}

export async function GET(req: NextRequest) {
  const rl = rateLimit(`dashboard-data:${getClientIp(req as unknown as Request)}`, 60, 60_000);
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) });

  const startTime = Date.now();
  const url = new URL(req.url);
  const scope = (url.searchParams.get('scope') || 'core').toLowerCase(); // core | full
  const limitParam = url.searchParams.get('limit');
  const limit = limitParam ? parseInt(limitParam, 10) : undefined;
  const includeCrypto = url.searchParams.get('crypto') === '1';
  const includeForex = url.searchParams.get('forex') === '1';
  const universe = buildUniverse(scope, limit).slice(0, 1500);
  const key = getCacheKey('market_data', { scope, symbols: universe.length, crypto: includeCrypto, forex: includeForex });

  let snapshot: Snapshot | null = marketCache.get(key);
  let cacheStatus = 'HIT';
  if (!snapshot) {
    cacheStatus = 'MISS';
    // After a failed load the feeds are left alone for a minute instead of being retried by every request.
    const downKey = `${key}|down`;
    if (!marketCache.get(downKey)) {
      try {
        let pending = inflight.get(key);
        if (!pending) {
          pending = loadSnapshot(universe, includeCrypto, includeForex).finally(() => inflight.delete(key));
          inflight.set(key, pending);
        }
        const fresh = await withTimeout(pending, 55000, 'Dashboard request');
        if (fresh.rows.length) {
          snapshot = fresh;
          marketCache.set(key, fresh, fresh.complete ? SNAPSHOT_TTL : DEGRADED_TTL);
          if (fresh.complete) marketCache.set(`${key}|last`, fresh, LAST_GOOD_TTL);
        } else {
          marketCache.set(downKey, true, SNAPSHOT_TTL);
        }
      } catch (error) {
        console.error(`dashboard-data failed after ${Date.now() - startTime}ms:`, error);
        marketCache.set(downKey, true, SNAPSHOT_TTL);
      }
    }
    // Nothing fresh: the last complete snapshot, stamped with the time it was actually read.
    if (!snapshot) {
      snapshot = marketCache.get(`${key}|last`);
      cacheStatus = snapshot ? 'STALE' : 'EMPTY';
    }
  }

  const rows = snapshot?.rows ?? [];
  const cacheable = !!snapshot && snapshot.complete && cacheStatus !== 'STALE';
  return NextResponse.json({
    data: rows,
    economicPortfolios: getEconomicPortfolios(),
    summary: summarize(rows),
    lastUpdated: snapshot?.fetchedAt ?? new Date().toISOString(),
    session: snapshot?.session ?? null,
    cacheStatus,
    universe: {
      scope,
      symbols: universe.length,
      crypto: includeCrypto ? CRYPTO_SYMBOLS.length : 0,
      forex: includeForex ? FOREX_PAIRS.length : 0
    }
  }, {
    headers: {
      ...rateLimitHeaders(rl),
      'Cache-Control': cacheable ? CDN_CACHE : 'no-store',
      'CDN-Cache-Control': cacheable ? CDN_CACHE : 'no-store',
      'Vercel-CDN-Cache-Control': cacheable ? CDN_CACHE : 'no-store',
      'X-Cache-Status': cacheStatus,
      'X-Duration': String(Date.now() - startTime)
    }
  });
}

// Economic portfolios (simplified)
function getEconomicPortfolios() {
  return {
    'GOLDILOCKS_ECONOMY': {
      name: 'Goldilocks Economy',
      description: 'Moderate growth, low inflation scenario',
      performance: { daily: '0.85%', weekly: '2.1%', monthly: '4.2%', quarterly: '8.5%', yearly: '12.8%' },
      holdings: [
        { ticker: 'QQQ', name: 'Invesco QQQ Trust', weight: 25, price: 385.50, performance: { daily: '1.2%' }, change: 4.62 },
        { ticker: 'XLK', name: 'Technology Select Sector SPDR Fund', weight: 20, price: 185.25, performance: { daily: '0.9%' }, change: 1.67 },
        { ticker: 'XLY', name: 'Consumer Discretionary SPDR', weight: 20, price: 155.80, performance: { daily: '0.7%' }, change: 1.09 },
        { ticker: 'IEF', name: 'iShares 7-10 Year Treasury Bond ETF', weight: 20, price: 95.45, performance: { daily: '0.2%' }, change: 0.19 },
        { ticker: 'SMH', name: 'VanEck Semiconductor ETF', weight: 15, price: 225.30, performance: { daily: '1.5%' }, change: 3.38 }
      ]
    },
    'RECESSION': {
      name: 'Recession',
      description: 'Economic contraction with defensive positioning',
      performance: { daily: '-0.25%', weekly: '-1.2%', monthly: '-2.8%', quarterly: '-4.5%', yearly: '2.1%' },
      holdings: [
        { ticker: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF', weight: 30, price: 85.20, performance: { daily: '0.8%' }, change: 0.68 },
        { ticker: 'SHY', name: 'iShares 1-3 Year Treasury Bond ETF', weight: 25, price: 82.15, performance: { daily: '0.1%' }, change: 0.08 },
        { ticker: 'XLU', name: 'Utilities Select Sector SPDR Fund', weight: 20, price: 65.80, performance: { daily: '0.3%' }, change: 0.20 },
        { ticker: 'XLP', name: 'Consumer Staples SPDR', weight: 15, price: 75.90, performance: { daily: '0.2%' }, change: 0.15 },
        { ticker: 'GLD', name: 'SPDR Gold Trust', weight: 10, price: 195.50, performance: { daily: '-0.5%' }, change: -0.98 }
      ]
    },
    'STAGFLATION': {
      name: 'Stagflation',
      description: 'High inflation with stagnant growth',
      performance: { daily: '-0.45%', weekly: '-1.8%', monthly: '-3.5%', quarterly: '-2.1%', yearly: '5.2%' },
      holdings: [
        { ticker: 'DBC', name: 'Invesco DB Commodity Index', weight: 30, price: 25.80, performance: { daily: '1.2%' }, change: 0.31 },
        { ticker: 'XLE', name: 'Energy Select Sector SPDR Fund', weight: 25, price: 78.90, performance: { daily: '2.1%' }, change: 1.66 },
        { ticker: 'TIP', name: 'iShares TIPS Bond ETF', weight: 20, price: 115.40, performance: { daily: '0.3%' }, change: 0.35 },
        { ticker: 'GLD', name: 'SPDR Gold Trust', weight: 15, price: 195.50, performance: { daily: '0.8%' }, change: 1.56 },
        { ticker: 'VTV', name: 'Vanguard Value ETF', weight: 10, price: 165.20, performance: { daily: '-0.2%' }, change: -0.33 }
      ]
    },
    'REFLATION': {
      name: 'Reflation',
      description: 'Rising inflation with economic recovery',
      performance: { daily: '1.15%', weekly: '3.2%', monthly: '6.8%', quarterly: '12.4%', yearly: '18.6%' },
      holdings: [
        { ticker: 'XLI', name: 'Industrial Select Sector SPDR Fund', weight: 25, price: 125.60, performance: { daily: '1.8%' }, change: 2.26 },
        { ticker: 'XLF', name: 'Financial Select Sector SPDR Fund', weight: 25, price: 42.30, performance: { daily: '1.5%' }, change: 0.63 },
        { ticker: 'IWM', name: 'iShares Russell 2000 ETF', weight: 20, price: 215.80, performance: { daily: '1.2%' }, change: 2.59 },
        { ticker: 'EEM', name: 'iShares MSCI Emerging Markets ETF', weight: 15, price: 41.90, performance: { daily: '0.9%' }, change: 0.38 },
        { ticker: 'DBC', name: 'Invesco DB Commodity Index', weight: 15, price: 25.80, performance: { daily: '2.1%' }, change: 0.54 }
      ]
    },
    'DEFLATION': {
      name: 'Deflation',
      description: 'Falling prices and economic contraction',
      performance: { daily: '-0.65%', weekly: '-2.1%', monthly: '-5.2%', quarterly: '-8.9%', yearly: '1.8%' },
      holdings: [
        { ticker: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF', weight: 40, price: 85.20, performance: { daily: '1.2%' }, change: 1.02 },
        { ticker: 'LQD', name: 'iShares iBoxx Investment Grade Corp', weight: 25, price: 105.80, performance: { daily: '0.5%' }, change: 0.53 },
        { ticker: 'SHY', name: 'iShares 1-3 Year Treasury Bond ETF', weight: 20, price: 82.15, performance: { daily: '0.1%' }, change: 0.08 },
        { ticker: 'XLU', name: 'Utilities Select Sector SPDR Fund', weight: 10, price: 65.80, performance: { daily: '0.2%' }, change: 0.13 },
        { ticker: 'VTI', name: 'Vanguard Total Stock Market ETF', weight: 5, price: 285.70, performance: { daily: '-1.1%' }, change: -3.14 }
      ]
    },
    'DISINFLATION_SOFT_LANDING': {
      name: 'Disinflation Soft Landing',
      description: 'Controlled inflation decline with stable growth',
      performance: { daily: '0.75%', weekly: '2.8%', monthly: '5.1%', quarterly: '9.8%', yearly: '15.2%' },
      holdings: [
        { ticker: 'VTI', name: 'Vanguard Total Stock Market ETF', weight: 30, price: 285.70, performance: { daily: '0.8%' }, change: 2.29 },
        { ticker: 'QQQ', name: 'Invesco QQQ Trust', weight: 25, price: 385.50, performance: { daily: '1.1%' }, change: 4.24 },
        { ticker: 'IEF', name: 'iShares 7-10 Year Treasury Bond ETF', weight: 20, price: 95.45, performance: { daily: '0.3%' }, change: 0.29 },
        { ticker: 'FXF', name: 'Invesco CurrencyShares Swiss Franc', weight: 15, price: 92.30, performance: { daily: '0.2%' }, change: 0.18 },
        { ticker: 'IXUS', name: 'iShares Core MSCI Total International', weight: 10, price: 68.90, performance: { daily: '0.5%' }, change: 0.34 }
      ]
    },
    'DOLLAR_WEAKNESS_GLOBAL_REBALANCING': {
      name: 'Weak Dollar & Global Rotation',
      description: 'Weak USD with international diversification',
      performance: { daily: '0.95%', weekly: '3.5%', monthly: '7.2%', quarterly: '14.1%', yearly: '22.3%' },
      holdings: [
        { ticker: 'EEM', name: 'iShares MSCI Emerging Markets ETF', weight: 30, price: 41.90, performance: { daily: '1.5%' }, change: 0.63 },
        { ticker: 'FXF', name: 'Invesco CurrencyShares Swiss Franc', weight: 25, price: 92.30, performance: { daily: '0.8%' }, change: 0.74 },
        { ticker: 'IXUS', name: 'iShares Core MSCI Total International', weight: 20, price: 68.90, performance: { daily: '1.2%' }, change: 0.83 },
        { ticker: 'DBC', name: 'Invesco DB Commodity Index', weight: 15, price: 25.80, performance: { daily: '1.8%' }, change: 0.46 },
        { ticker: 'BIL', name: 'SPDR Bloomberg 1-3 Month T-Bill ETF', weight: 10, price: 91.45, performance: { daily: '0.1%' }, change: 0.09 }
      ]
    }
  };
}

// Helper functions
function getTickerName(ticker: string): string {
  const names: { [key: string]: string } = {
    // === MAJOR INDICES & BROAD MARKET ETFs ===
    'SPY': 'SPDR S&P 500', 'QQQ': 'Invesco QQQ Trust', 'IWM': 'iShares Russell 2000',
    'DIA': 'SPDR Dow Jones', 'VTI': 'Vanguard Total Stock Market', 'VOO': 'Vanguard S&P 500',
    'VEA': 'Vanguard FTSE Developed', 'VWO': 'Vanguard FTSE Emerging', 'EFA': 'iShares MSCI EAFE',
    'EEM': 'iShares MSCI Emerging Markets', 'ITOT': 'iShares Core S&P Total US',
    'SPLG': 'SPDR Portfolio S&P 500', 'SPDW': 'SPDR Portfolio World ex-US',
    'SPEM': 'SPDR Portfolio Emerging Markets', 'SPTM': 'SPDR Portfolio S&P 1500',
    
    // === SECTOR ETFs ===
    'XLK': 'Technology Select Sector', 'XLF': 'Financial Select Sector', 'XLE': 'Energy Select Sector',
    'XLI': 'Industrial Select Sector', 'XLV': 'Health Care Select Sector', 'XLY': 'Consumer Discretionary Select',
    'XLP': 'Consumer Staples Select', 'XLB': 'Materials Select Sector', 'XLU': 'Utilities Select Sector',
    'XLRE': 'Real Estate Select Sector', 'VGT': 'Vanguard Information Technology', 'VFH': 'Vanguard Financials',
    'VDE': 'Vanguard Energy', 'VIS': 'Vanguard Industrials', 'VHT': 'Vanguard Health Care',
    'VCR': 'Vanguard Consumer Discretionary', 'VDC': 'Vanguard Consumer Staples', 'VAW': 'Vanguard Materials',
    'VPU': 'Vanguard Utilities', 'VNQ': 'Vanguard Real Estate',
    
    // === BOND & FIXED INCOME ETFs ===
    'AGG': 'iShares Core US Aggregate Bond', 'BND': 'Vanguard Total Bond Market',
    'TLT': 'iShares 20+ Year Treasury', 'SHY': 'iShares 1-3 Year Treasury',
    'IEF': 'iShares 7-10 Year Treasury', 'TIP': 'iShares TIPS Bond',
    'LQD': 'iShares Investment Grade Corporate', 'HYG': 'iShares High Yield Corporate',
    'EMB': 'iShares JP Morgan USD Emerging Markets', 'VGIT': 'Vanguard Intermediate-Term Treasury',
    'VGSH': 'Vanguard Short-Term Treasury', 'VGLT': 'Vanguard Long-Term Treasury',
    'VTEB': 'Vanguard Tax-Exempt Bond',
    
    // === COMMODITIES & PRECIOUS METALS ETFs ===
    'GLD': 'SPDR Gold Trust', 'SLV': 'iShares Silver Trust', 'GDX': 'VanEck Gold Miners',
    'GDXJ': 'VanEck Junior Gold Miners', 'IAU': 'iShares Gold Trust', 'DBO': 'Invesco DB Oil Fund',
    'USO': 'United States Oil Fund', 'UNG': 'United States Natural Gas', 'PDBC': 'Invesco Optimum Yield Diversified Commodity',
    'OIH': 'VanEck Oil Services', 'XME': 'SPDR S&P Metals & Mining',
    
    // === INTERNATIONAL & EMERGING MARKETS ETFs ===
    'IEFA': 'iShares Core MSCI EAFE', 'IEMG': 'iShares Core MSCI Emerging Markets',
    'IXUS': 'iShares Core MSCI Total International', 'VXUS': 'Vanguard Total International Stock',
    'FXI': 'iShares China Large-Cap', 'EWJ': 'iShares MSCI Japan', 'EWZ': 'iShares MSCI Brazil',
    'RSX': 'VanEck Russia', 'INDA': 'iShares MSCI India', 'MCHI': 'iShares MSCI China',
    
    // === GROWTH & VALUE ETFs ===
    'VUG': 'Vanguard Growth', 'VTV': 'Vanguard Value', 'IVW': 'iShares S&P 500 Growth',
    'IVE': 'iShares S&P 500 Value', 'VBK': 'Vanguard Small-Cap Growth', 'VBR': 'Vanguard Small-Cap Value',
    'IWF': 'iShares Russell 1000 Growth', 'IWD': 'iShares Russell 1000 Value',
    'MGK': 'Vanguard Mega Cap Growth', 'MGV': 'Vanguard Mega Cap Value',
    'SPYG': 'SPDR S&P 500 Growth', 'SPYV': 'SPDR S&P 500 Value',
    
    // === INDIVIDUAL STOCKS ===
    'AAPL': 'Apple Inc.', 'MSFT': 'Microsoft Corp', 'GOOGL': 'Alphabet Inc.',
    'NVDA': 'NVIDIA Corp', 'TSLA': 'Tesla Inc.', 'META': 'Meta Platforms',
    'AMZN': 'Amazon.com Inc.', 'NFLX': 'Netflix Inc.',
    'JPM': 'JPMorgan Chase', 'BAC': 'Bank of America', 'V': 'Visa Inc.', 'MA': 'Mastercard Inc.',
    'JNJ': 'Johnson & Johnson', 'PG': 'Procter & Gamble', 'UNH': 'UnitedHealth Group', 'HD': 'Home Depot'
  };
  return names[ticker] || ticker;
}

function deriveCategory(symbol: string): string {
  if (symbol.endsWith('USD') || symbol.length === 6 && /[A-Z]{6}/.test(symbol)) return 'Crypto';
  if (/^EURUSD|GBPUSD|USDJPY|USDCHF|USDCAD$/.test(symbol)) return 'Forex';
  // Thematic lists
  const factor = new Set(['RSP','MTUM','QUAL','VLUE','USMV','SPLV','VYM','DVY','SCHD']);
  if (factor.has(symbol)) return 'Factor';
  const thematic = new Set(['SOXX','SMH','CLOU','SKYY','HACK','CIBR','BOTZ','ROBO','ARKK','ARKW','XBI','IBB','ITA','XAR','KWEB','KRE','IHI','XPH']);
  if (thematic.has(symbol)) return 'Thematic';
  const commodity = new Set(['GLD','SLV','GDX','GDXJ','IAU','DBO','USO','UNG','PDBC','DBA','WEAT','CORN','SOYB','CPER','URA','LIT','TAN','ICLN','WOOD','PHO','XOP','XRT','XHB','SIL','XME','OIH']);
  if (commodity.has(symbol)) return 'Commodity';
  const international = new Set(['VEA','VWO','EFA','EEM','IEFA','IEMG','IXUS','VXUS','FXI','EWJ','EWZ','RSX','INDA','MCHI','EWY','EWT','EWH','EWW','EZA','EWC','EWU','EWG','EWQ','EWI','EWL','EWS','EWK','EWD']);
  if (international.has(symbol)) return 'International';
  const largeCap = new Set(['AAPL','MSFT','GOOGL','AMZN','TSLA','NVDA','META','NFLX','JPM','BAC','V','MA','JNJ','PG','UNH','HD','WMT','DIS','PFE','ABBV','ORCL','CRM','ADBE','INTC','AMD','CSCO','KO','PEP','NKE','MCD','COST','T','VZ','BA','GE','CAT','MS','GS','BK','BLK','SCHW','AVGO','ASML','SAP','BHP','RIO','SHEL']);
  if (largeCap.has(symbol)) return 'LargeCap';
  return 'Core';
}

function getSectorForTicker(ticker: string): string {
  const sectorMap: { [key: string]: string } = {
    // === INDIVIDUAL STOCKS BY SECTOR ===
    'AAPL': 'Technology', 'MSFT': 'Technology', 'GOOGL': 'Technology', 'NVDA': 'Technology', 'META': 'Technology', 'NFLX': 'Technology',
    'JPM': 'Financial Services', 'BAC': 'Financial Services', 'V': 'Financial Services', 'MA': 'Financial Services',
    'JNJ': 'Health Care', 'UNH': 'Health Care',
    'AMZN': 'Consumer Discretionary', 'TSLA': 'Consumer Discretionary', 'HD': 'Consumer Discretionary',
    'PG': 'Consumer Staples',
    
    // === BROAD MARKET INDEX ETFs ===
    'SPY': 'Index Fund', 'QQQ': 'Index Fund', 'IWM': 'Index Fund', 'DIA': 'Index Fund',
    'VTI': 'Index Fund', 'VOO': 'Index Fund', 'ITOT': 'Index Fund', 'SPLG': 'Index Fund', 'SPTM': 'Index Fund',
    
    // === INTERNATIONAL ETFs ===
    'VEA': 'International', 'VWO': 'International', 'EFA': 'International', 'EEM': 'International',
    'SPDW': 'International', 'SPEM': 'International', 'IEFA': 'International', 'IEMG': 'International',
    'IXUS': 'International', 'VXUS': 'International', 'FXI': 'International', 'EWJ': 'International',
    'EWZ': 'International', 'RSX': 'International', 'INDA': 'International', 'MCHI': 'International',
    
    // === SECTOR ETFs ===
    'XLK': 'Technology', 'VGT': 'Technology',
    'XLF': 'Financial Services', 'VFH': 'Financial Services',
    'XLE': 'Energy', 'VDE': 'Energy',
    'XLI': 'Industrials', 'VIS': 'Industrials',
    'XLV': 'Health Care', 'VHT': 'Health Care',
    'XLY': 'Consumer Discretionary', 'VCR': 'Consumer Discretionary',
    'XLP': 'Consumer Staples', 'VDC': 'Consumer Staples',
    'XLB': 'Materials', 'VAW': 'Materials', 'XME': 'Materials',
    'XLU': 'Utilities', 'VPU': 'Utilities',
    'XLRE': 'Real Estate', 'VNQ': 'Real Estate',
    
    // === GROWTH & VALUE ETFs ===
    'VUG': 'Growth ETF', 'VTV': 'Value ETF', 'IVW': 'Growth ETF', 'IVE': 'Value ETF',
    'VBK': 'Growth ETF', 'VBR': 'Value ETF', 'IWF': 'Growth ETF', 'IWD': 'Value ETF',
    'MGK': 'Growth ETF', 'MGV': 'Value ETF', 'SPYG': 'Growth ETF', 'SPYV': 'Value ETF',
    
    // === BOND & FIXED INCOME ETFs ===
    'AGG': 'Fixed Income', 'BND': 'Fixed Income', 'TLT': 'Fixed Income', 'SHY': 'Fixed Income',
    'IEF': 'Fixed Income', 'TIP': 'Fixed Income', 'LQD': 'Fixed Income', 'HYG': 'Fixed Income',
    'EMB': 'Fixed Income', 'VGIT': 'Fixed Income', 'VGSH': 'Fixed Income', 'VGLT': 'Fixed Income',
    'VTEB': 'Fixed Income',
    
    // === COMMODITIES & PRECIOUS METALS ETFs ===
    'GLD': 'Commodities', 'SLV': 'Commodities', 'GDX': 'Commodities', 'GDXJ': 'Commodities',
    'IAU': 'Commodities', 'DBO': 'Commodities', 'USO': 'Commodities', 'UNG': 'Commodities',
    'PDBC': 'Commodities', 'OIH': 'Energy'
  };
  return sectorMap[ticker] || 'Other';
}

function formatVolume(volume: number): string {
  if (volume >= 1e9) return (volume / 1e9).toFixed(1) + 'B';
  if (volume >= 1e6) return (volume / 1e6).toFixed(1) + 'M';
  if (volume >= 1e3) return (volume / 1e3).toFixed(1) + 'K';
  return volume.toString();
}

/** Rank of a value within an ascending list, 0 to 100. */
function percentileOf(value: number, sorted: number[]): number {
  if (sorted.length <= 1) return 50;
  let lo = 0, hi = sorted.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (sorted[mid] <= value) lo = mid; else hi = mid - 1; }
  return +(lo / (sorted.length - 1) * 100).toFixed(1);
}

// Trend: the price against its 50-day average, and that average against the 200-day one.
//   Strong Up    price above the 50-day, 50-day above the 200-day
//   Up           price above the 50-day, 50-day still below the 200-day
//   Down         price below the 50-day, 50-day still above the 200-day
//   Strong Down  price below the 50-day, 50-day below the 200-day
function trendOf(price: number, ma50: number | null, ma200: number | null): string {
  if (ma50 == null) return '';
  const above = price >= ma50;
  if (ma200 == null) return above ? 'Up' : 'Down';
  if (above) return ma50 >= ma200 ? 'Strong Up' : 'Up';
  return ma50 < ma200 ? 'Strong Down' : 'Down';
}

/** 0 at the session low, 1 at the session high; null when the session has no range yet. */
function rangePosition(price: number, low: number | null, high: number | null): number | null {
  if (low == null || high == null || !(high > low)) return null;
  return Math.max(0, Math.min(1, (price - low) / (high - low)));
}

// Demand / supply: which side holds the session, read from where the last price
// sits between the day's low and high (fifths of the range).
function demandSupplyOf(position: number | null): string {
  if (position == null) return '';
  if (position >= 0.8) return 'High Demand';
  if (position >= 0.6) return 'Moderate Demand';
  if (position > 0.4) return 'Balanced';
  if (position > 0.2) return 'Moderate Supply';
  return 'High Supply';
}

const SP500_SECTOR_LABEL: Record<string, string> = { Healthcare: 'Health Care', Financial: 'Financial Services', Communication: 'Communication Services' };
const SP500_SECTOR_OF = new Map<string, string>();
for (const [sector, symbols] of Object.entries(SP500_SECTORS)) {
  for (const s of symbols) SP500_SECTOR_OF.set(s, SP500_SECTOR_LABEL[sector] || sector);
}

function sectorOf(ticker: string, quoteType: string | null): string {
  const listed = getSectorForTicker(ticker);
  if (listed !== 'Other') return listed;
  return SP500_SECTOR_OF.get(ticker) || (quoteType === 'ETF' ? 'ETF' : 'Other');
}

function summarize(rows: MarketDataItem[]) {
  const perfs = rows.map((r) => parseFloat(r.performance)).filter((p) => Number.isFinite(p));
  const bullish = perfs.filter((p) => p > 0).length;
  const bearish = perfs.filter((p) => p < 0).length;
  // Share volume only: crypto volume is quoted in dollars.
  const shares = rows.reduce((sum, r) => sum + (r.category === 'Crypto' ? 0 : r.rawVolume || 0), 0);
  return {
    avgPerformance: (perfs.length ? perfs.reduce((a, b) => a + b, 0) / perfs.length : 0).toFixed(2) + '%',
    totalVolume: formatVolume(shares),
    bullishCount: bullish,
    bearishCount: bearish,
    marketSentiment: !perfs.length ? 'Neutral' : bullish > bearish * 1.2 ? 'Bullish' : bearish > bullish * 1.2 ? 'Bearish' : 'Neutral'
  };
}

// === AI signal (multi-factor) ===
// Today's change, its rank within the universe, and volume conviction: the
// instrument's volume against its own three-month average, ranked the same way.
function addSignals(rows: MarketDataItem[]): void {
  const versionTag = 'ai-signal-v3-2026-12';
  const perfOf = (d: MarketDataItem) => parseFloat(d.performance) || 0;
  const relVolumes = rows.map((d) => d.relVolume).filter((v): v is number => v != null).sort((a, b) => a - b);
  const convictionOf = (d: MarketDataItem) => (d.relVolume != null ? percentileOf(d.relVolume, relVolumes) : 50);

  // Strength = change amplified by volume conviction
  const strengthScores = rows.map((d) => perfOf(d) * (1 + (convictionOf(d) - 50) / 200));
  const sortedStrength = [...strengthScores].sort((a, b) => a - b);

  rows.forEach((d, idx) => {
    const perf = perfOf(d);
    const vp = convictionOf(d);
    // Momentum: perf mapped to 0..100, volume-confirmed
    const baseMom = Math.max(0, Math.min(100, ((perf + 5) / 10) * 100));
    const volBoost = (vp - 50) / 100 * 15; // ±7.5 from volume
    const momentum = Math.max(0, Math.min(100, baseMom + (perf > 0 ? volBoost : -volBoost)));
    const relativeStrength = percentileOf(strengthScores[idx], sortedStrength);
    const absPerf = Math.abs(perf);
    const volatility: 'Low'|'Normal'|'High'|'Extreme' = absPerf < 0.5 ? 'Low' : absPerf < 1.5 ? 'Normal' : absPerf < 3 ? 'High' : 'Extreme';
    const breakout = perf > 2.5 && vp > 40;
    const meanReversion: 'Overbought'|'Oversold'|'Neutral' = perf > 3 ? 'Overbought' : perf < -3 ? 'Oversold' : 'Neutral';
    // Composite: blend momentum, RS, and volume conviction
    let composite = 0.4 * momentum + 0.4 * relativeStrength + 0.2 * vp;
    if (volatility === 'Extreme') composite *= 0.9;
    composite = Math.round(composite);
    let label: 'STRONG BUY'|'BUY'|'HOLD'|'SELL'|'STRONG SELL';
    if (composite >= 80) label = 'STRONG BUY';
    else if (composite >= 60) label = 'BUY';
    else if (composite >= 40) label = 'HOLD';
    else if (composite >= 20) label = 'SELL';
    else label = 'STRONG SELL';
    const rationaleParts: string[] = [];
    rationaleParts.push(`Perf ${perf.toFixed(2)}% (RS ${relativeStrength.toFixed(0)})`);
    if (breakout) rationaleParts.push('Breakout');
    if (meanReversion === 'Overbought') rationaleParts.push('Overbought');
    if (meanReversion === 'Oversold') rationaleParts.push('Oversold');
    rationaleParts.push(`Vol ${volatility}`);
    d.aiSignal = {
      momentum: +momentum.toFixed(1),
      relativeStrength: +relativeStrength.toFixed(1),
      volatility,
      breakout,
      meanReversion,
      compositeScore: composite,
      label,
      rationale: rationaleParts.join(' | '),
      version: versionTag
    };
  });
}
