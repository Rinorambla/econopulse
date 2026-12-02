// Research-firm leaderboard built only from real, verifiable data:
//
//   - Yahoo Finance `upgradeDowngradeHistory`: every rating action a research
//     firm published on a stock (grade, date, price target).
//   - Yahoo daily closes: what the stock (and the S&P 500) did afterwards.
//   - FMP `price-target-latest-news`: the newest individual analyst calls, with
//     the analyst's name, firm and source article.
//
// A firm's score is measured, not curated: each Buy / Sell rating issued in the
// last three years is held for 63 trading days (three months) and counted as a
// success when the stock moved the way the rating said.

import { unstable_cache } from 'next/cache'
import { getYahooCrumb } from './yahoo-options-direct'

export type AnalystSector =
  | 'Technology' | 'Healthcare' | 'Financials' | 'Industrials' | 'Energy'
  | 'Consumer' | 'Communication' | 'Materials' | 'Real Estate' | 'Utilities'

export const ANALYST_SECTORS: AnalystSector[] = [
  'Technology', 'Healthcare', 'Financials', 'Industrials', 'Energy',
  'Consumer', 'Communication', 'Materials', 'Real Estate', 'Utilities',
]

export type RatingAction = 'Buy' | 'Hold' | 'Sell'

export type Coverage = {
  ticker: string
  company: string
  action: RatingAction
  /** The firm's own wording, e.g. "Overweight". */
  grade: string
  /** Price target attached to the rating (null when the firm gave none). */
  priceTarget: number | null
  currentPrice: number | null
  /** Implied move from the current price to the target, in %. */
  expectedReturn: number | null
  date: string
}

export type FirmRow = {
  id: string
  name: string
  /** 1–5 composite of success rate, excess return and sample size. */
  rating: number
  sector: AnalystSector
  successRate: number
  /** Average 3-month return per rating, in the direction of the call (%). */
  avgReturn: number
  /** Same, in excess of the S&P 500 over the same window (%). */
  alpha: number
  /** Buy/Sell ratings measured. */
  ratings: number
  lastRating: string
  coverage: Coverage[]
}

export type CompanyTally = {
  ticker: string
  company: string
  buy: number
  hold: number
  sell: number
  total: number
  /** Median price target of the ratings issued in the last 180 days. */
  avgTarget: number | null
  avgExpected: number | null
}

export type SectorTally = {
  sector: AnalystSector
  /** Current ratings (latest per firm and stock, last 12 months). */
  ratings: number
  buyShare: number
  avgExpected: number | null
}

export type LatestCall = {
  symbol: string
  analyst: string
  firm: string
  priceTarget: number
  priceWhenPosted: number | null
  publishedDate: string
  title: string
  url: string
  publisher: string
}

export type Leaderboard = {
  asOf: string
  methodology: { horizonDays: number; windowYears: number; minRatings: number; universe: number; loaded: number }
  analysts: FirmRow[]
  boards: Partial<Record<AnalystSector, FirmRow[]>>
  companies: CompanyTally[]
  sectorStats: SectorTally[]
}

// Large-cap universe the ratings are measured on (ticker, company), by sector.
const SECTOR_UNIVERSE: Record<AnalystSector, Array<[string, string]>> = {
  Technology: [
    ['AAPL', 'Apple'], ['MSFT', 'Microsoft'], ['NVDA', 'Nvidia'], ['AVGO', 'Broadcom'],
    ['AMD', 'Advanced Micro Devices'], ['ORCL', 'Oracle'], ['CRM', 'Salesforce'], ['ADBE', 'Adobe'],
    ['INTC', 'Intel'], ['QCOM', 'Qualcomm'], ['MU', 'Micron'], ['PLTR', 'Palantir'],
    ['SMCI', 'Super Micro Computer'], ['NOW', 'ServiceNow'], ['CSCO', 'Cisco'], ['TXN', 'Texas Instruments'],
    ['AMAT', 'Applied Materials'], ['LRCX', 'Lam Research'], ['ASML', 'ASML'], ['DELL', 'Dell Technologies'],
  ],
  Healthcare: [
    ['LLY', 'Eli Lilly'], ['UNH', 'UnitedHealth'], ['JNJ', 'Johnson & Johnson'], ['MRK', 'Merck'],
    ['ABBV', 'AbbVie'], ['PFE', 'Pfizer'], ['TMO', 'Thermo Fisher'], ['ABT', 'Abbott'],
    ['DHR', 'Danaher'], ['AMGN', 'Amgen'], ['ISRG', 'Intuitive Surgical'], ['VRTX', 'Vertex'],
    ['GILD', 'Gilead'], ['REGN', 'Regeneron'], ['BSX', 'Boston Scientific'], ['MDT', 'Medtronic'],
    ['CVS', 'CVS Health'], ['BMY', 'Bristol Myers Squibb'],
  ],
  Financials: [
    ['JPM', 'JPMorgan Chase'], ['BAC', 'Bank of America'], ['WFC', 'Wells Fargo'], ['GS', 'Goldman Sachs'],
    ['MS', 'Morgan Stanley'], ['C', 'Citigroup'], ['BLK', 'BlackRock'], ['SCHW', 'Charles Schwab'],
    ['AXP', 'American Express'], ['SPGI', 'S&P Global'], ['BX', 'Blackstone'], ['KKR', 'KKR'],
    ['USB', 'U.S. Bancorp'], ['PNC', 'PNC Financial'], ['COF', 'Capital One'],
  ],
  Industrials: [
    ['CAT', 'Caterpillar'], ['BA', 'Boeing'], ['GE', 'GE Aerospace'], ['HON', 'Honeywell'],
    ['UNP', 'Union Pacific'], ['RTX', 'RTX'], ['DE', 'Deere'], ['LMT', 'Lockheed Martin'],
    ['UPS', 'UPS'], ['ETN', 'Eaton'], ['EMR', 'Emerson'], ['GD', 'General Dynamics'],
    ['CSX', 'CSX'], ['NOC', 'Northrop Grumman'], ['MMM', '3M'],
  ],
  Energy: [
    ['XOM', 'Exxon Mobil'], ['CVX', 'Chevron'], ['COP', 'ConocoPhillips'], ['SLB', 'Schlumberger'],
    ['EOG', 'EOG Resources'], ['MPC', 'Marathon Petroleum'], ['PSX', 'Phillips 66'], ['OXY', 'Occidental'],
    ['WMB', 'Williams'], ['KMI', 'Kinder Morgan'], ['VLO', 'Valero'], ['HAL', 'Halliburton'],
    ['DVN', 'Devon Energy'],
  ],
  Consumer: [
    ['AMZN', 'Amazon'], ['TSLA', 'Tesla'], ['HD', 'Home Depot'], ['MCD', "McDonald's"],
    ['NKE', 'Nike'], ['SBUX', 'Starbucks'], ['LOW', "Lowe's"], ['TGT', 'Target'],
    ['COST', 'Costco'], ['WMT', 'Walmart'], ['PG', 'Procter & Gamble'], ['KO', 'Coca-Cola'],
    ['PEP', 'PepsiCo'], ['MDLZ', 'Mondelez'], ['CL', 'Colgate-Palmolive'],
  ],
  Communication: [
    ['GOOGL', 'Alphabet'], ['META', 'Meta Platforms'], ['NFLX', 'Netflix'], ['DIS', 'Disney'],
    ['CMCSA', 'Comcast'], ['T', 'AT&T'], ['VZ', 'Verizon'], ['TMUS', 'T-Mobile US'],
    ['CHTR', 'Charter'], ['EA', 'Electronic Arts'], ['WBD', 'Warner Bros. Discovery'], ['TTWO', 'Take-Two'],
  ],
  Materials: [
    ['LIN', 'Linde'], ['FCX', 'Freeport-McMoRan'], ['NEM', 'Newmont'], ['SHW', 'Sherwin-Williams'],
    ['APD', 'Air Products'], ['ECL', 'Ecolab'], ['DOW', 'Dow'], ['DD', 'DuPont'],
    ['NUE', 'Nucor'], ['CTVA', 'Corteva'], ['ALB', 'Albemarle'],
  ],
  'Real Estate': [
    ['PLD', 'Prologis'], ['AMT', 'American Tower'], ['EQIX', 'Equinix'], ['WELL', 'Welltower'],
    ['SPG', 'Simon Property'], ['O', 'Realty Income'], ['PSA', 'Public Storage'], ['CCI', 'Crown Castle'],
    ['DLR', 'Digital Realty'], ['VICI', 'VICI Properties'],
  ],
  Utilities: [
    ['NEE', 'NextEra Energy'], ['DUK', 'Duke Energy'], ['SO', 'Southern Company'], ['D', 'Dominion Energy'],
    ['AEP', 'American Electric Power'], ['EXC', 'Exelon'], ['SRE', 'Sempra'], ['XEL', 'Xcel Energy'],
    ['ED', 'Consolidated Edison'], ['PEG', 'Public Service Enterprise'],
  ],
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
const HORIZON_BARS = 63
const WINDOW_YEARS = 3
const MIN_RATINGS = 30
const MIN_SECTOR_RATINGS = 10
const BENCHMARK = 'SPY'
const DAY = 86_400
// Targets older than this are left out of the street consensus.
const TARGET_MAX_AGE_DAYS = 180

// A target far outside the current price almost always predates a split or
// spin-off: its implied move is not meaningful and is left blank.
const impliedMove = (target: number | null, price: number | null): number | null => {
  if (!target || !price) return null
  const ratio = target / price
  return ratio >= 0.4 && ratio <= 3 ? +((ratio - 1) * 100).toFixed(1) : null
}
const median = (xs: number[]): number | null => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

// The same house appears under several spellings in the rating history.
const FIRM_ALIASES: Record<string, string> = {
  'B of A Securities': 'BofA Securities', 'Bank of America': 'BofA Securities', 'BofA Global Research': 'BofA Securities',
  'JP Morgan': 'JPMorgan', 'J.P. Morgan': 'JPMorgan',
  'Evercore ISI Group': 'Evercore ISI',
  'Keybanc': 'KeyBanc', 'KeyBanc Capital Markets': 'KeyBanc',
  'Stifel Nicolaus': 'Stifel',
  'RBC Capital': 'RBC Capital Markets',
  'Wells Fargo Securities': 'Wells Fargo',
  'Deutsche Bank Securities': 'Deutsche Bank',
  'BMO Capital': 'BMO Capital Markets',
  'Raymond James Financial': 'Raymond James',
  'Piper Jaffray': 'Piper Sandler',
  'Sanford C. Bernstein': 'Bernstein',
  'Truist Financial': 'Truist Securities',
  'Oppenheimer & Co.': 'Oppenheimer',
}
const firmName = (raw: string): string => {
  const f = raw.trim().replace(/\s+/g, ' ')
  return FIRM_ALIASES[f] || f
}

/** Maps a firm's own grade wording onto Buy / Hold / Sell. */
export function gradeToAction(grade: string): RatingAction | null {
  const g = grade.trim().toLowerCase()
  if (!g) return null
  if (/sell|underperform|underweight|reduce|negative|below average/.test(g)) return 'Sell'
  if (/buy|outperform|overweight|positive|accumulate|\badd\b|top pick|above average/.test(g)) return 'Buy'
  return 'Hold'
}

interface RatingEvent { t: number; firm: string; action: RatingAction; grade: string; target: number | null }
interface TickerData { ticker: string; company: string; sector: AnalystSector; events: RatingEvent[]; price: number | null }

async function fetchRatingHistory(ticker: string): Promise<{ events: RatingEvent[]; price: number | null } | null> {
  const auth = await getYahooCrumb()
  if (!auth) return null
  for (const host of ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']) {
    try {
      const url = `https://${host}/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=upgradeDowngradeHistory,financialData&crumb=${encodeURIComponent(auth.crumb)}`
      const res = await fetch(url, {
        signal: AbortSignal.timeout(7000),
        headers: { 'User-Agent': UA, Accept: 'application/json', Cookie: auth.cookie },
        cache: 'no-store',
      })
      if (!res.ok) continue
      const j: any = await res.json()
      const r = j?.quoteSummary?.result?.[0]
      if (!r) continue
      const events: RatingEvent[] = []
      for (const h of r.upgradeDowngradeHistory?.history || []) {
        const t = Number(h?.epochGradeDate)
        const action = gradeToAction(String(h?.toGrade || ''))
        const firm = firmName(String(h?.firm || ''))
        if (!isFinite(t) || t <= 0 || !action || !firm) continue
        const target = Number(h?.currentPriceTarget)
        events.push({ t, firm, action, grade: String(h.toGrade).trim(), target: isFinite(target) && target > 0 ? target : null })
      }
      const price = Number(r.financialData?.currentPrice?.raw)
      return { events, price: isFinite(price) && price > 0 ? price : null }
    } catch { /* try the other host */ }
  }
  return null
}

interface Closes { ts: number[]; cl: number[] }

async function fetchDailyCloses(symbols: string[]): Promise<Map<string, Closes>> {
  const out = new Map<string, Closes>()
  const batches: string[][] = []
  for (let i = 0; i < symbols.length; i += 20) batches.push(symbols.slice(i, i + 20))
  await Promise.all(batches.map(async (batch) => {
    try {
      const qs = new URLSearchParams({ symbols: batch.join(','), range: '5y', interval: '1d' })
      const r = await fetch(`https://query1.finance.yahoo.com/v7/finance/spark?${qs}`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(15000),
        cache: 'no-store',
      })
      if (!r.ok) return
      const js: any = await r.json()
      for (const item of js?.spark?.result || []) {
        const resp = item?.response?.[0]
        const tsRaw: number[] = resp?.timestamp || []
        const clRaw: Array<number | null> = resp?.indicators?.quote?.[0]?.close || []
        const ts: number[] = []
        const cl: number[] = []
        for (let i = 0; i < tsRaw.length; i++) {
          const c = clRaw[i]
          if (typeof c === 'number' && isFinite(c) && c > 0) { ts.push(tsRaw[i]); cl.push(c) }
        }
        if (ts.length > HORIZON_BARS) out.set(String(item.symbol).toUpperCase(), { ts, cl })
      }
    } catch { /* batch unavailable */ }
  }))
  return out
}

/** Index of the first bar at or after `t` (bars.ts ascending), or -1. */
function firstBarAtOrAfter(ts: number[], t: number): number {
  let lo = 0, hi = ts.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (ts[mid] < t) lo = mid + 1; else hi = mid }
  return lo < ts.length ? lo : -1
}

interface Acc { n: number; wins: number; sumRet: number; sumAlpha: number }
const newAcc = (): Acc => ({ n: 0, wins: 0, sumRet: 0, sumAlpha: 0 })

/** Fraction of `values` strictly below `v` (0–1). */
const pctRank = (values: number[], v: number): number =>
  values.length <= 1 ? 0.5 : values.filter((x) => x < v).length / (values.length - 1)

function rankFirms(stats: Map<string, Acc>, minRatings: number, isActive: (firm: string) => boolean): Array<{ firm: string; rating: number; successRate: number; avgReturn: number; alpha: number; ratings: number }> {
  const rows = Array.from(stats.entries())
    .filter(([firm, a]) => a.n >= minRatings && isActive(firm))
    .map(([firm, a]) => ({ firm, ratings: a.n, successRate: (a.wins / a.n) * 100, avgReturn: (a.sumRet / a.n) * 100, alpha: (a.sumAlpha / a.n) * 100 }))
  const success = rows.map((r) => r.successRate)
  const alpha = rows.map((r) => r.alpha)
  const size = rows.map((r) => Math.log(r.ratings))
  return rows
    .map((r) => {
      const score = 0.45 * pctRank(success, r.successRate) + 0.45 * pctRank(alpha, r.alpha) + 0.1 * pctRank(size, Math.log(r.ratings))
      return { ...r, rating: +(1 + 4 * score).toFixed(2), successRate: +r.successRate.toFixed(1), avgReturn: +r.avgReturn.toFixed(1), alpha: +r.alpha.toFixed(1) }
    })
    .sort((a, b) => b.rating - a.rating || b.successRate - a.successRate)
}

async function computeLeaderboard(): Promise<Leaderboard> {
  const universe: Array<{ ticker: string; company: string; sector: AnalystSector }> = []
  for (const sector of ANALYST_SECTORS) for (const [ticker, company] of SECTOR_UNIVERSE[sector]) universe.push({ ticker, company, sector })

  const started = Date.now()
  const closesP = fetchDailyCloses([...universe.map((u) => u.ticker), BENCHMARK])
  const data: TickerData[] = []
  let next = 0
  const worker = async () => {
    while (next < universe.length && Date.now() - started < 28_000) {
      const u = universe[next++]
      const h = await fetchRatingHistory(u.ticker)
      if (h && h.events.length) data.push({ ...u, events: h.events, price: h.price })
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  const closes = await closesP
  const bench = closes.get(BENCHMARK)
  // Never cache a thin sample: a partial universe would skew every ranking.
  if (!bench || data.length < universe.length * 0.6) throw new Error('rating_history_unavailable')

  const nowSec = Math.floor(Date.now() / 1000)
  const windowStart = nowSec - WINDOW_YEARS * 365 * DAY
  const overall = new Map<string, Acc>()
  const bySector = new Map<AnalystSector, Map<string, Acc>>()
  const lastRating = new Map<string, number>()
  const sectorCount = new Map<string, Map<AnalystSector, number>>()
  // firm → ticker → latest rating
  const current = new Map<string, Map<string, { ev: RatingEvent; td: TickerData }>>()

  for (const td of data) {
    const bars = closes.get(td.ticker)
    const events = [...td.events].sort((a, b) => a.t - b.t)
    const lastKept = new Map<string, RatingEvent>()
    for (const ev of events) {
      if (ev.t > (lastRating.get(ev.firm) || 0)) lastRating.set(ev.firm, ev.t)
      if (ev.t >= nowSec - 365 * DAY) {
        const m = current.get(ev.firm) || new Map()
        m.set(td.ticker, { ev, td })
        current.set(ev.firm, m)
      }
      if (ev.t < windowStart || ev.action === 'Hold' || !bars) continue
      // A reiteration within 30 days is the same call, not a new one.
      const prev = lastKept.get(ev.firm)
      if (prev && prev.action === ev.action && ev.t - prev.t < 30 * DAY) continue
      const entry = firstBarAtOrAfter(bars.ts, ev.t)
      if (entry < 0 || entry + HORIZON_BARS >= bars.cl.length) continue
      const bEntry = firstBarAtOrAfter(bench.ts, bars.ts[entry])
      const bExit = firstBarAtOrAfter(bench.ts, bars.ts[entry + HORIZON_BARS])
      if (bEntry < 0 || bExit < 0) continue
      lastKept.set(ev.firm, ev)
      const ret = bars.cl[entry + HORIZON_BARS] / bars.cl[entry] - 1
      const benchRet = bench.cl[bExit] / bench.cl[bEntry] - 1
      const dir = ev.action === 'Buy' ? 1 : -1
      const add = (acc: Acc) => { acc.n++; if (dir * ret > 0) acc.wins++; acc.sumRet += dir * ret; acc.sumAlpha += dir * (ret - benchRet) }
      const o = overall.get(ev.firm) || newAcc(); add(o); overall.set(ev.firm, o)
      const sm = bySector.get(td.sector) || new Map<string, Acc>()
      const s = sm.get(ev.firm) || newAcc(); add(s); sm.set(ev.firm, s); bySector.set(td.sector, sm)
      const sc = sectorCount.get(ev.firm) || new Map<AnalystSector, number>()
      sc.set(td.sector, (sc.get(td.sector) || 0) + 1); sectorCount.set(ev.firm, sc)
    }
  }

  // Firms that stopped publishing (mergers, closures) drop off the board.
  const isActive = (firm: string) => (lastRating.get(firm) || 0) >= nowSec - 365 * DAY

  const coverageOf = (firm: string, sector?: AnalystSector): Coverage[] =>
    Array.from(current.get(firm)?.values() || [])
      .filter(({ td }) => !sector || td.sector === sector)
      .map(({ ev, td }) => ({
        ticker: td.ticker,
        company: td.company,
        action: ev.action,
        grade: ev.grade,
        priceTarget: ev.target,
        currentPrice: td.price,
        expectedReturn: impliedMove(ev.target, td.price),
        date: new Date(ev.t * 1000).toISOString().slice(0, 10),
      }))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, sector ? 12 : 25)

  const topSector = (firm: string): AnalystSector =>
    Array.from(sectorCount.get(firm)?.entries() || []).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Technology'

  const toRows = (ranked: ReturnType<typeof rankFirms>, sector?: AnalystSector): FirmRow[] =>
    ranked.map((r) => ({
      id: r.firm.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: r.firm,
      rating: r.rating,
      sector: sector || topSector(r.firm),
      successRate: r.successRate,
      avgReturn: r.avgReturn,
      alpha: r.alpha,
      ratings: r.ratings,
      lastRating: new Date((lastRating.get(r.firm) || nowSec) * 1000).toISOString().slice(0, 10),
      coverage: coverageOf(r.firm, sector),
    }))

  const boards: Leaderboard['boards'] = {}
  for (const sector of ANALYST_SECTORS) {
    const sm = bySector.get(sector)
    if (sm) boards[sector] = toRows(rankFirms(sm, MIN_SECTOR_RATINGS, isActive), sector)
  }

  // Street view per stock / sector from every firm's latest rating (12 months).
  const companyMap = new Map<string, { td: TickerData; buy: number; hold: number; sell: number; targets: number[] }>()
  for (const m of current.values()) {
    for (const { ev, td } of m.values()) {
      const c = companyMap.get(td.ticker) || { td, buy: 0, hold: 0, sell: 0, targets: [] }
      if (ev.action === 'Buy') c.buy++; else if (ev.action === 'Sell') c.sell++; else c.hold++
      if (ev.target && ev.t >= nowSec - TARGET_MAX_AGE_DAYS * DAY && impliedMove(ev.target, td.price) != null) c.targets.push(ev.target)
      companyMap.set(td.ticker, c)
    }
  }
  const companies: CompanyTally[] = Array.from(companyMap.values()).map((c) => {
    const avgTarget = median(c.targets)
    return {
      ticker: c.td.ticker,
      company: c.td.company,
      buy: c.buy, hold: c.hold, sell: c.sell,
      total: c.buy + c.hold + c.sell,
      avgTarget: avgTarget != null ? +avgTarget.toFixed(2) : null,
      avgExpected: impliedMove(avgTarget, c.td.price),
    }
  }).sort((a, b) => b.total - a.total)

  const sectorStats: SectorTally[] = ANALYST_SECTORS.map((sector) => {
    const cs = Array.from(companyMap.values()).filter((c) => c.td.sector === sector)
    const total = cs.reduce((a, c) => a + c.buy + c.hold + c.sell, 0)
    const buys = cs.reduce((a, c) => a + c.buy, 0)
    const ups = cs
      .map((c) => impliedMove(median(c.targets), c.td.price))
      .filter((x): x is number => x != null)
    const avg = median(ups)
    return { sector, ratings: total, buyShare: total ? +((buys / total) * 100).toFixed(1) : 0, avgExpected: avg != null ? +avg.toFixed(1) : null }
  }).filter((s) => s.ratings > 0)

  return {
    asOf: new Date().toISOString(),
    methodology: { horizonDays: HORIZON_BARS, windowYears: WINDOW_YEARS, minRatings: MIN_RATINGS, universe: universe.length, loaded: data.length },
    analysts: toRows(rankFirms(overall, MIN_RATINGS, isActive)),
    boards,
    companies,
    sectorStats,
  }
}

// Rating history moves slowly: one computation serves every instance for six hours.
const cachedLeaderboard = unstable_cache(computeLeaderboard, ['analyst-leaderboard-v2'], { revalidate: 6 * 3600 })
let inflight: Promise<Leaderboard> | null = null

export function getAnalystLeaderboard(): Promise<Leaderboard> {
  if (!inflight) inflight = cachedLeaderboard().finally(() => { inflight = null })
  return inflight
}

// ── Latest individual analyst calls (FMP) ───────────────────────────────────
let callsCache: { at: number; data: LatestCall[] } | null = null
const CALLS_TTL = 20 * 60 * 1000

export async function getLatestAnalystCalls(): Promise<LatestCall[]> {
  if (callsCache && Date.now() - callsCache.at < CALLS_TTL) return callsCache.data
  const key = process.env.FMP_API_KEY
  if (!key) return callsCache?.data || []
  const out: LatestCall[] = []
  // The plan caps a page at 10 rows; take the first three pages.
  for (let page = 0; page < 3; page++) {
    try {
      const r = await fetch(`https://financialmodelingprep.com/stable/price-target-latest-news?page=${page}&limit=10&apikey=${key}`, {
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      })
      if (!r.ok) break
      const j: any = await r.json()
      if (!Array.isArray(j) || !j.length) break
      for (const x of j) {
        const pt = Number(x?.priceTarget)
        if (!x?.symbol || !x?.analystName || !isFinite(pt) || pt <= 0) continue
        const posted = Number(x.priceWhenPosted)
        out.push({
          symbol: String(x.symbol),
          analyst: String(x.analystName),
          firm: String(x.analystCompany || ''),
          priceTarget: pt,
          priceWhenPosted: isFinite(posted) && posted > 0 ? posted : null,
          publishedDate: String(x.publishedDate || ''),
          title: String(x.newsTitle || ''),
          url: /^https?:\/\//.test(String(x.newsURL || '')) ? String(x.newsURL) : '',
          publisher: String(x.newsPublisher || ''),
        })
      }
    } catch { break }
  }
  const seen = new Set<string>()
  const data = out.filter((c) => { const k = `${c.symbol}|${c.analyst}|${c.publishedDate}`; if (seen.has(k)) return false; seen.add(k); return true })
  if (data.length) callsCache = { at: Date.now(), data }
  return data.length ? data : callsCache?.data || []
}
