'use client'

import React, { useEffect, useMemo, useState, useCallback } from 'react'
import Footer from '@/components/Footer'
import RequirePlan from '@/components/RequirePlan'
import {
  StarIcon,
  TrophyIcon,
  MagnifyingGlassIcon,
  ChartBarIcon,
  ChevronUpDownIcon,
  ChevronDownIcon,
  ChevronUpIcon,
} from '@heroicons/react/24/outline'
import { StarIcon as StarSolid } from '@heroicons/react/24/solid'
import { ThirteenFExplorer } from '@/components/analytics/ThirteenFExplorer'

// A research firm ranked by the measured outcome of its ratings.
type Analyst = {
  id: string
  name: string
  rating: number
  sector: string
  successRate: number
  avgReturn: number
  alpha: number
  ratings: number
  lastRating: string
  coverage?: Coverage[]
}

type RatingAction = 'Buy' | 'Hold' | 'Sell'

type Coverage = {
  ticker: string
  company: string
  action: RatingAction
  grade: string
  priceTarget: number | null
  currentPrice: number | null
  expectedReturn: number | null
  date: string
}

type CompanyTally = {
  ticker: string
  company: string
  buy: number
  hold: number
  sell: number
  total: number
  avgTarget: number | null
  avgExpected: number | null
}

type SectorTally = { sector: string; ratings: number; buyShare: number; avgExpected: number | null }

type LatestCall = {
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

type ApiData = {
  ok: boolean
  asOf: string
  provider: string
  sectors: string[]
  analysts: Analyst[]
  boards?: Record<string, Analyst[]>
  companies?: CompanyTally[]
  sectorStats?: SectorTally[]
  latestCalls?: LatestCall[]
  methodology?: { horizonDays: number; windowYears: number; minRatings: number; universe: number; loaded: number }
}

type SortKey = 'rank' | 'successRate' | 'avgReturn' | 'alpha' | 'ratings' | 'lastRating'

function fmtPct(n: number | null | undefined, digits = 1): string {
  if (n == null || !isFinite(n)) return '—'
  return `${n.toFixed(digits)}%`
}

const fmtSigned = (n: number | null | undefined): string =>
  n == null || !isFinite(n) ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`

function fmtDate(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

function Stars({ score }: { score: number }) {
  const filled = Math.round(score)
  return (
    <span className="inline-flex items-center gap-0.5" title={`${score.toFixed(2)} / 5`}>
      {Array.from({ length: 5 }).map((_, i) =>
        i < filled ? (
          <StarSolid key={i} className="h-3 w-3 text-amber-400" />
        ) : (
          <StarIcon key={i} className="h-3 w-3 text-slate-600" />
        )
      )}
      <span className="ml-1 text-[11px] font-semibold text-amber-300 tabular-nums">{score.toFixed(2)}</span>
    </span>
  )
}

export default function TopAnalystsPage() {
  const [data, setData] = useState<ApiData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sector, setSector] = useState('All')
  const [sortKey, setSortKey] = useState<SortKey>('rank')
  const [sortAsc, setSortAsc] = useState(true)
  const [expanded, setExpanded] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const r = await fetch('/api/top-analysts', { cache: 'no-store' })
      if (!r.ok) {
        const detail = await r.json().then((x) => x?.error).catch(() => null)
        throw new Error(typeof detail === 'string' ? detail : `HTTP ${r.status}`)
      }
      const j = (await r.json()) as ApiData
      setData(j)
    } catch (e: any) {
      setError(e?.message || 'Failed to load analyst rankings')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // Auto refresh every 5 minutes
  useEffect(() => {
    const id = setInterval(load, 5 * 60 * 1000)
    return () => clearInterval(id)
  }, [load])

  const sectors = useMemo(() => ['All', ...(data?.sectors || [])], [data])

  // Ranked firms (rank = position on the board). A sector filter switches to
  // that sector's own board, scored only on ratings issued in the sector.
  const ranked = useMemo(() => {
    const list = (sector !== 'All' && data?.boards?.[sector]) || data?.analysts || []
    return list.map((a, i) => ({ ...a, rank: i + 1 }))
  }, [data, sector])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    let rows = ranked.filter((a) =>
      !q ||
      a.name.toLowerCase().includes(q) ||
      a.sector.toLowerCase().includes(q) ||
      (a.coverage || []).some((c) => c.ticker.toLowerCase() === q)
    )

    rows = [...rows].sort((a, b) => {
      let cmp = 0
      switch (sortKey) {
        case 'successRate':
          cmp = a.successRate - b.successRate
          break
        case 'avgReturn':
          cmp = a.avgReturn - b.avgReturn
          break
        case 'alpha':
          cmp = a.alpha - b.alpha
          break
        case 'ratings':
          cmp = a.ratings - b.ratings
          break
        case 'lastRating':
          cmp = new Date(a.lastRating).getTime() - new Date(b.lastRating).getTime()
          break
        case 'rank':
        default:
          cmp = a.rank - b.rank
          break
      }
      return sortAsc ? cmp : -cmp
    })
    return rows
  }, [ranked, query, sortKey, sortAsc])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v)
    } else {
      setSortKey(key)
      // Rank ascending by default, metrics descending by default
      setSortAsc(key === 'rank')
    }
  }

  // Street view from every firm's latest rating per stock (last 12 months).
  const sectorStats = useMemo(
    () => [...(data?.sectorStats || [])].sort((a, b) => b.buyShare - a.buyShare),
    [data]
  )
  const companyStats = data?.companies || []

  // Selected analyst for the detail modal (their buy/sell calls)
  const [selected, setSelected] = useState<Analyst | null>(null)

  // Collapse the long list by default; show all when expanded or while searching/filtering
  const COLLAPSE_LIMIT = 15
  const isFiltering = query.trim() !== '' || sector !== 'All'
  const showAll = expanded || isFiltering
  const visibleRows = showAll ? filtered : filtered.slice(0, COLLAPSE_LIMIT)

  const SortHeader = ({ label, k, align = 'right' }: { label: string; k: SortKey; align?: 'left' | 'right' }) => (
    <button
      onClick={() => toggleSort(k)}
      className={`inline-flex items-center gap-1 font-bold uppercase tracking-wider text-[10.5px] text-gray-400 hover:text-white transition ${
        align === 'right' ? 'justify-end w-full' : ''
      }`}
    >
      {label}
      <ChevronUpDownIcon className={`h-3.5 w-3.5 ${sortKey === k ? 'text-blue-400' : 'text-slate-600'}`} />
    </button>
  )

  return (
    <RequirePlan min="premium">
      <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-white pt-4 sm:pt-6 pb-12 overflow-x-hidden">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          {/* Header */}
          <div className="flex flex-col md:flex-row md:items-end md:justify-between mb-6 gap-3">
            <div>
              <div className="flex items-center gap-2 text-blue-400 text-xs uppercase tracking-wider font-semibold mb-1">
                <TrophyIcon className="h-4 w-4" />
                <span>Top Analyst AI · Wall Street Leaderboard</span>
              </div>
              <h1 className="text-3xl md:text-4xl font-bold tracking-tight">Top Wall Street Analysts</h1>
              <p className="text-gray-400 text-sm mt-1">
                Wall Street research firms ranked by the measured outcome of their stock ratings.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {data?.asOf && (
                <span className="text-[11px] text-gray-500">
                  Updated{' '}
                  {new Date(data.asOf).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                  {' · auto-refresh'}
                </span>
              )}
            </div>
          </div>

          {error && (
            <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-red-200 text-sm">
              Failed to load analyst rankings: {error}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Leaderboard */}
            <section className="lg:col-span-2 rounded-xl bg-slate-800/40 border border-slate-700/60 overflow-hidden">
              {/* Filters */}
              <div className="flex flex-col sm:flex-row gap-3 p-4 border-b border-slate-700/60">
                <div className="relative flex-1">
                  <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search firm, sector or ticker…"
                    className="w-full rounded-lg bg-slate-900/70 border border-slate-700/60 pl-9 pr-3 py-2 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-blue-500/50"
                  />
                </div>
                <select
                  value={sector}
                  onChange={(e) => setSector(e.target.value)}
                  className="rounded-lg bg-slate-900/70 border border-slate-700/60 px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500/50"
                >
                  {sectors.map((s) => (
                    <option key={s} value={s}>
                      {s === 'All' ? 'All sectors' : s}
                    </option>
                  ))}
                </select>
              </div>

              {/* Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-700/60 bg-slate-900/40">
                      <th className="px-3 py-2.5 text-left">
                        <SortHeader label="#" k="rank" align="left" />
                      </th>
                      <th className="px-3 py-2.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-gray-400">
                        Research firm
                      </th>
                      <th className="px-3 py-2.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-gray-400 hidden lg:table-cell">
                        {sector === 'All' ? 'Top sector' : 'Sector'}
                      </th>
                      <th className="px-3 py-2.5 text-right">
                        <SortHeader label="Success" k="successRate" />
                      </th>
                      <th className="px-3 py-2.5 text-right">
                        <SortHeader label="Avg Return" k="avgReturn" />
                      </th>
                      <th className="px-3 py-2.5 text-right hidden md:table-cell">
                        <SortHeader label="vs S&P 500" k="alpha" />
                      </th>
                      <th className="px-3 py-2.5 text-right hidden sm:table-cell">
                        <SortHeader label="Ratings" k="ratings" />
                      </th>
                      <th className="px-3 py-2.5 text-right hidden lg:table-cell">
                        <SortHeader label="Last Rating" k="lastRating" />
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {loading && !data
                      ? Array.from({ length: 10 }).map((_, i) => (
                          <tr key={i} className="animate-pulse">
                            <td className="px-3 py-3" colSpan={8}>
                              <div className="h-3 bg-slate-700/40 rounded w-full" />
                            </td>
                          </tr>
                        ))
                      : visibleRows.map((a) => (
                          <tr
                            key={a.id}
                            onClick={() => setSelected(a)}
                            className="hover:bg-blue-500/10 transition cursor-pointer group"
                            title={`See ${a.name}'s current ratings`}
                          >
                            <td className="px-3 py-2.5">
                              <span className="inline-flex items-center justify-center min-w-[28px] h-6 rounded-md bg-slate-900/70 border border-slate-700/60 text-[12px] font-bold tabular-nums text-gray-300">
                                {a.rank}
                              </span>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="font-semibold text-white leading-tight group-hover:text-blue-300 transition">{a.name}</div>
                              <Stars score={a.rating} />
                              {a.coverage && a.coverage.length > 0 && (
                                <div className="text-[10px] text-blue-400/80 mt-0.5">
                                  Latest ratings: {a.coverage.slice(0, 5).map((c) => c.ticker).join(', ')}{a.coverage.length > 5 ? '…' : ''}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 hidden lg:table-cell">
                              <span className="inline-block rounded-md bg-slate-700/40 border border-slate-600/40 px-2 py-0.5 text-[11px] text-gray-300">
                                {a.sector}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-emerald-400">
                              {fmtPct(a.successRate)}
                            </td>
                            <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${a.avgReturn >= 0 ? 'text-blue-300' : 'text-rose-400'}`}>
                              {fmtSigned(a.avgReturn)}
                            </td>
                            <td className={`px-3 py-2.5 text-right font-semibold tabular-nums hidden md:table-cell ${a.alpha >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtSigned(a.alpha)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-gray-300 hidden sm:table-cell">
                              {a.ratings.toLocaleString('en-US')}
                            </td>
                            <td className="px-3 py-2.5 text-right text-gray-400 text-[12px] hidden lg:table-cell">
                              {fmtDate(a.lastRating)}
                            </td>
                          </tr>
                        ))}
                    {!loading && filtered.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-3 py-8 text-center text-gray-500 text-sm">
                          {error ? 'Rankings are unavailable right now.' : 'No firms match your filters.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Expand / collapse */}
              {!loading && !isFiltering && filtered.length > COLLAPSE_LIMIT && (
                <div className="border-t border-slate-700/60">
                  <button
                    onClick={() => setExpanded((v) => !v)}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-blue-300 hover:text-white hover:bg-blue-500/10 transition"
                  >
                    {expanded ? (
                      <>
                        Show less
                        <ChevronUpIcon className="h-4 w-4" />
                      </>
                    ) : (
                      <>
                        Show all {filtered.length} firms
                        <ChevronDownIcon className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </div>
              )}
            </section>

            {/* Sector conviction chart */}
            <section className="rounded-xl bg-slate-800/40 border border-slate-700/60 p-4 h-fit">
              <div className="flex items-center gap-2 mb-1">
                <ChartBarIcon className="h-5 w-5 text-blue-400" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-gray-300">Sectors Analysts Are Buying</h2>
              </div>
              <p className="text-[11px] text-gray-500 mb-4">Share of Buy ratings among each sector&apos;s current ratings · median implied upside to target</p>
              <div className="space-y-2.5">
                {loading && !data
                  ? Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="h-8 bg-slate-700/30 rounded animate-pulse" />
                    ))
                  : sectorStats.map((s, i) => {
                      const w = Math.max(6, s.buyShare)
                      return (
                        <div key={s.sector}>
                          <div className="flex items-center justify-between text-[11px] mb-0.5">
                            <span className="font-semibold text-gray-200">{s.sector}</span>
                            <span className="tabular-nums">
                              <span className="text-blue-300 font-semibold">{fmtPct(s.buyShare, 0)} Buy</span>
                              <span className="text-gray-600"> · upside {fmtSigned(s.avgExpected)}</span>
                            </span>
                          </div>
                          <div className="h-2.5 rounded bg-slate-900/60 overflow-hidden">
                            <div
                              className={`h-full rounded ${i === 0 ? 'bg-gradient-to-r from-blue-500 to-purple-500' : 'bg-gradient-to-r from-blue-600/80 to-blue-400/80'}`}
                              style={{ width: `${w}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
              </div>

              {/* Most-covered sectors by total ratings */}
              <div className="mt-5 pt-4 border-t border-slate-700/50">
                <h3 className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-2.5">Most Covered Sectors</h3>
                <div className="space-y-2">
                  {[...sectorStats]
                    .sort((a, b) => b.ratings - a.ratings)
                    .slice(0, 5)
                    .map((s) => {
                      const maxR = Math.max(...sectorStats.map((x) => x.ratings), 1)
                      const w = Math.max(6, (s.ratings / maxR) * 100)
                      return (
                        <div key={s.sector} className="flex items-center gap-2 text-[11px]">
                          <span className="w-24 truncate text-gray-300">{s.sector}</span>
                          <div className="flex-1 h-2 rounded bg-slate-900/60 overflow-hidden">
                            <div className="h-full rounded bg-purple-500/70" style={{ width: `${w}%` }} />
                          </div>
                          <span className="w-14 text-right tabular-nums text-gray-400">
                            {s.ratings.toLocaleString('en-US')}
                          </span>
                        </div>
                      )
                    })}
                </div>
              </div>

              {/* Most-covered companies (what analysts are buying / selling) */}
              <div className="mt-5 pt-4 border-t border-slate-700/50">
                <div className="flex items-center justify-between mb-1">
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Most Covered Companies</h3>
                  <div className="flex items-center gap-2 text-[9px] uppercase tracking-wider">
                    <span className="flex items-center gap-1 text-emerald-400"><span className="w-2 h-2 rounded-sm bg-emerald-500" />Buy</span>
                    <span className="flex items-center gap-1 text-gray-400"><span className="w-2 h-2 rounded-sm bg-slate-500" />Hold</span>
                    <span className="flex items-center gap-1 text-rose-400"><span className="w-2 h-2 rounded-sm bg-rose-500" />Sell</span>
                  </div>
                </div>
                <p className="text-[11px] text-gray-500 mb-3">Firms with a current rating per stock — buy/hold/sell split · median target vs price</p>
                <div className="space-y-2">
                  {loading && !data
                    ? Array.from({ length: 8 }).map((_, i) => (
                        <div key={i} className="h-7 bg-slate-700/30 rounded animate-pulse" />
                      ))
                    : companyStats.slice(0, 10).map((s) => {
                        const maxT = companyStats[0]?.total || 1
                        const w = Math.max(8, (s.total / maxT) * 100)
                        const buyW = (s.buy / s.total) * 100
                        const holdW = (s.hold / s.total) * 100
                        const sellW = (s.sell / s.total) * 100
                        return (
                          <div key={s.ticker}>
                            <div className="flex items-center justify-between text-[11px] mb-0.5">
                              <span className="font-semibold text-gray-200">
                                {s.ticker}
                                <span className="text-gray-500 font-normal"> · {s.company}</span>
                              </span>
                              <span className="tabular-nums text-gray-400">
                                {s.total} firms · <span className="text-blue-300">{fmtSigned(s.avgExpected)}</span>
                              </span>
                            </div>
                            <div className="h-2.5 rounded bg-slate-900/60 overflow-hidden flex" style={{ width: `${w}%` }} title={`${s.buy} Buy · ${s.hold} Hold · ${s.sell} Sell`}>
                              <div className="h-full bg-emerald-500" style={{ width: `${buyW}%` }} />
                              <div className="h-full bg-slate-500" style={{ width: `${holdW}%` }} />
                              <div className="h-full bg-rose-500" style={{ width: `${sellW}%` }} />
                            </div>
                          </div>
                        )
                      })}
                </div>
              </div>
            </section>
          </div>

          {/* ===== Latest individual analyst calls (named, sourced) ===== */}
          {(data?.latestCalls?.length ?? 0) > 0 && (
            <section className="mt-6 rounded-xl bg-slate-800/40 border border-slate-700/60 overflow-hidden">
              <div className="p-4 border-b border-slate-700/60">
                <h2 className="text-sm font-bold uppercase tracking-wider text-gray-300">Latest Analyst Calls</h2>
                <p className="text-[11px] text-gray-500 mt-0.5">The newest published price targets, with the analyst who issued them and the source article.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-700/60 bg-slate-900/40 text-[10.5px] font-bold uppercase tracking-wider text-gray-400">
                      <th className="px-3 py-2.5 text-left">Date</th>
                      <th className="px-3 py-2.5 text-left">Stock</th>
                      <th className="px-3 py-2.5 text-left">Analyst</th>
                      <th className="px-3 py-2.5 text-right">Price Target</th>
                      <th className="px-3 py-2.5 text-right">Implied</th>
                      <th className="px-3 py-2.5 text-left hidden md:table-cell">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {data!.latestCalls!.map((c) => {
                      const implied = c.priceWhenPosted ? (c.priceTarget / c.priceWhenPosted - 1) * 100 : null
                      return (
                        <tr key={`${c.symbol}-${c.analyst}-${c.publishedDate}`} className="hover:bg-slate-800/40 transition">
                          <td className="px-3 py-2.5 text-[12px] text-gray-400 whitespace-nowrap">{fmtDate(c.publishedDate)}</td>
                          <td className="px-3 py-2.5 font-bold text-white">{c.symbol}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-gray-200 leading-tight">{c.analyst}</div>
                            <div className="text-[11px] text-gray-500">{c.firm}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-gray-200">${c.priceTarget.toLocaleString('en-US')}</td>
                          <td className={`px-3 py-2.5 text-right tabular-nums font-semibold ${implied == null ? 'text-gray-500' : implied >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtSigned(implied)}</td>
                          <td className="px-3 py-2.5 hidden md:table-cell max-w-[360px]">
                            {c.url ? (
                              <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-[12px] text-blue-300 hover:text-blue-200 hover:underline line-clamp-1" title={c.title}>
                                {c.title || c.publisher}
                              </a>
                            ) : (
                              <span className="text-[12px] text-gray-400 line-clamp-1">{c.title}</span>
                            )}
                            <div className="text-[10px] text-gray-600">{c.publisher}</div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ===== How the numbers are produced ===== */}
          {data?.methodology && (
            <section className="mt-6 rounded-xl bg-slate-900/50 border border-slate-700/60 p-4 text-[12px] text-gray-400 leading-relaxed">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-gray-300 mb-1.5">How the ranking is computed</h2>
              Every figure is measured from published data. For {data.methodology.loaded} large-cap US stocks we read each research firm&apos;s rating
              history over the last {data.methodology.windowYears} years. Each Buy or Sell rating is held for {data.methodology.horizonDays} trading days
              (about three months): <span className="text-emerald-400">Success</span> is the share of ratings where the stock moved the way the rating said,{' '}
              <span className="text-blue-300">Avg Return</span> is the average return per rating in the direction of the call, and{' '}
              <span className="text-emerald-400">vs S&amp;P 500</span> is that return in excess of the index over the same days. Reiterations within 30 days count once, Hold
              ratings are not scored, and firms need at least {data.methodology.minRatings} scored ratings and a rating in the last 12 months to be ranked.
              Stars blend success rate (45%), excess return (45%) and sample size (10%). Current ratings and price targets are each firm&apos;s latest per stock.
              Sources: Yahoo Finance rating history and prices; Financial Modeling Prep for the latest analyst calls.
            </section>
          )}

          {/* ===== 13F institutional holdings, by quarter ===== */}
          <section className="mt-6 rounded-xl bg-slate-800/40 border border-slate-700/60 overflow-hidden">
            <div className="flex items-start gap-2 p-4 border-b border-slate-700/60">
              <ChartBarIcon className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-bold uppercase tracking-wider text-gray-300">
                  13F Institutional Holdings · By Quarter
                </h2>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  Explore what top institutional managers hold each quarter, straight from their SEC Form 13F filings.
                  Pick a manager and a quarter to see positions, share counts and values.
                </p>
              </div>
            </div>
            <div className="p-4 overflow-x-auto">
              <ThirteenFExplorer />
            </div>
          </section>

          <p className="text-[11px] text-gray-500 text-center mt-6">
            Rankings are recomputed from published rating history every six hours; live prices refresh with them.
            For information only — not investment advice.
          </p>
        </div>
        <Footer />
      </div>

      {/* ===== Firm detail modal: its latest rating on each stock ===== */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="w-full sm:max-w-2xl max-h-[88vh] overflow-hidden rounded-t-2xl sm:rounded-2xl bg-slate-900 border border-slate-700/60 shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal header */}
            <div className="flex items-start justify-between gap-3 p-4 sm:p-5 border-b border-slate-700/60">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-bold text-white">{selected.name}</h3>
                  <Stars score={selected.rating} />
                </div>
                <p className="text-[12px] text-gray-400 mt-0.5">
                  Research firm · <span className="text-gray-300">{selected.sector}</span>
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[11px]">
                  <span className="text-gray-400">Success: <span className="text-emerald-400 font-semibold">{fmtPct(selected.successRate)}</span></span>
                  <span className="text-gray-400">Avg return: <span className="text-blue-300 font-semibold">{fmtSigned(selected.avgReturn)}</span></span>
                  <span className="text-gray-400">vs S&amp;P 500: <span className={`font-semibold ${selected.alpha >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtSigned(selected.alpha)}</span></span>
                  <span className="text-gray-400">Scored ratings: <span className="text-gray-200 font-semibold">{selected.ratings.toLocaleString('en-US')}</span></span>
                </div>
              </div>
              <button
                onClick={() => setSelected(null)}
                className="shrink-0 h-8 w-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-gray-400 hover:text-white flex items-center justify-center transition"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            {/* Summary chips */}
            {(() => {
              const cov = selected.coverage || []
              const buy = cov.filter((c) => c.action === 'Buy').length
              const hold = cov.filter((c) => c.action === 'Hold').length
              const sell = cov.filter((c) => c.action === 'Sell').length
              return (
                <div className="flex items-center gap-2 px-4 sm:px-5 py-3 border-b border-slate-700/60 text-[12px]">
                  <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold">{buy} Buy</span>
                  <span className="px-2.5 py-1 rounded-md bg-slate-600/20 border border-slate-500/30 text-gray-300 font-semibold">{hold} Hold</span>
                  <span className="px-2.5 py-1 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 font-semibold">{sell} Sell</span>
                  <span className="ml-auto text-gray-500">{cov.length} latest ratings</span>
                </div>
              )
            })()}

            {/* Coverage list */}
            <div className="overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-900">
                  <tr className="border-b border-slate-700/60 text-[10px] uppercase tracking-wider text-gray-500">
                    <th className="px-4 sm:px-5 py-2 text-left">Stock</th>
                    <th className="px-3 py-2 text-center">Action</th>
                    <th className="px-3 py-2 text-right hidden sm:table-cell">Current</th>
                    <th className="px-3 py-2 text-right">Price Target</th>
                    <th className="px-3 py-2 text-right">Implied</th>
                    <th className="px-4 sm:px-5 py-2 text-right hidden sm:table-cell">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {(selected.coverage || []).map((c) => {
                    const badge =
                      c.action === 'Buy' ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : c.action === 'Sell' ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                      : 'bg-slate-600/20 border-slate-500/30 text-gray-300'
                    return (
                      <tr key={c.ticker} className="hover:bg-slate-800/40 transition">
                        <td className="px-4 sm:px-5 py-2.5">
                          <div className="font-bold text-white">{c.ticker}</div>
                          <div className="text-[11px] text-gray-500">{c.company}</div>
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold ${badge}`}>{c.action}</span>
                          {c.grade && c.grade !== c.action && <div className="text-[10px] text-gray-500 mt-0.5">{c.grade}</div>}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-400 hidden sm:table-cell">{c.currentPrice ? `$${c.currentPrice.toLocaleString('en-US')}` : '—'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-200">{c.priceTarget != null ? `$${c.priceTarget.toLocaleString('en-US')}` : '—'}</td>
                        <td className={`px-3 py-2.5 text-right tabular-nums font-semibold ${c.expectedReturn == null ? 'text-gray-500' : c.expectedReturn >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {fmtSigned(c.expectedReturn)}
                        </td>
                        <td className="px-4 sm:px-5 py-2.5 text-right text-[12px] text-gray-400 hidden sm:table-cell">{fmtDate(c.date)}</td>
                      </tr>
                    )
                  })}
                  {(!selected.coverage || selected.coverage.length === 0) && (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-gray-500 text-sm">No coverage data available.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 sm:px-5 py-2.5 border-t border-slate-700/60 text-[10px] text-gray-600 text-center">
              Latest rating and price target published by the firm for each stock (last 12 months). For information only — not investment advice.
            </div>
          </div>
        </div>
      )}
    </RequirePlan>
  )
}
