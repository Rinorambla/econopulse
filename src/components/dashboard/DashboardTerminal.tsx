'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import TerminalShell from '@/components/TerminalShell';
import SecurityPanel from '@/components/SecurityPanel';
import { mono } from '@/app/fonts';
import { useTips } from '@/components/ui/Tips';
import MarketStrip, { type Vix } from './MarketStrip';
import RowDetail from './RowDetail';
import { COLUMN_COUNT, ScreenerRow, TableHead } from './ScreenerTable';
import {
  MINUS, OPTS_ROWS, OPT_SORT, ROW_SORT, isOptionable, marketState, parseVolume, toRows,
  type MarketData, type OptMetrics, type Row,
} from './model';

const DashboardCharts = dynamic(() => import('@/components/DashboardCharts'), {
  ssr: false,
  loading: () => <div className="p-6 text-center text-[11px] text-slate-500">Loading charts…</div>,
});
const ImportantNewsPopup = dynamic(() => import('@/components/ImportantNewsPopup'), { ssr: false });

const DATA_URL = '/api/dashboard-data?scope=full&limit=2000&crypto=1&forex=1';
const REFRESH_MS = 2 * 60 * 1000;
const SECTOR_WARM_MS = 7 * 60 * 1000;
const FIELD = 'h-7 rounded-[3px] border-x border-y border-[#232a3a] bg-[#141926] px-2 text-[12px] text-slate-200 placeholder-slate-500 focus:border-indigo-500/60 focus:outline-none focus:ring-1 focus:ring-indigo-500/50';

interface Session { state: 'open' | 'closed'; lastTrade: string | null }

function AsOf({ iso, stale, session }: { iso: string; stale: boolean; session: Session | null }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(id); }, []);
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const mins = Math.max(0, Math.round((Date.now() - t.getTime()) / 60000));
  const age = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
  const read = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  // Outside regular hours the equity rows are the last completed session, named by its New York date.
  const closed = session?.state === 'closed' && session.lastTrade
    ? new Date(session.lastTrade).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/New_York' })
    : null;
  return (
    <span
      data-tip={stale
        ? 'The last refresh did not go through.\nShowing the previous data; it will retry on its own.'
        : closed
          ? `US markets are closed: stocks and ETFs show the regular session of ${closed}.\nPre-market and after-hours trades are not mixed in. Crypto and FX keep updating.`
          : 'When these quotes were read.\nThey refresh on their own every two minutes.'}
      className={`hidden whitespace-nowrap text-[11px] tabular-nums sm:inline ${stale ? 'text-amber-300' : 'text-slate-500'}`}
    >
      {closed ? `Session of ${closed} · read ${read}` : `As of ${read} · ${age}`}
    </span>
  );
}

const GUIDE: Array<{ term: string; name: string; text: string }> = [
  { term: 'Last · Chg %', name: 'Price and change', text: 'The last trade of the regular session and its change on the previous close. Before the open and after the close the table shows the completed session: pre-market and after-hours trades are not mixed in.' },
  { term: 'Volume', name: 'Session volume', text: 'Shares traded in the session across all exchanges and, below it, the multiple of the 3-month average daily volume. While the market is open the multiple compares the volume so far with a full average day.' },
  { term: 'Trend', name: 'Moving-average trend', text: 'The last price against its 50-day average, and that average against the 200-day one. Strong up: price above the 50-day, and the 50-day above the 200-day. Up: price above the 50-day only. Down and strong down are the mirror cases. Hover a cell for both averages.' },
  { term: 'D/S', name: 'Demand / supply', text: 'Where the last price sits between today’s low and high, in fifths. The top fifth is high demand (buyers held the session), the bottom fifth high supply, the middle fifth balanced. Hover a cell for the exact position.' },
  { term: 'DEX', name: 'Directional Exposure Index', text: `A score from ${MINUS}100 to +100 that adds up today’s change, the trend, demand / supply and volume against its 3-month average. Above +20 the pressure is to the upside, below ${MINUS}20 to the downside. Open a row to see the four parts.` },
  { term: 'Opt Flow', name: 'Options flow', text: 'Volume balance from P/C Vol: Heavy Calls (≤ 0.5), Call Bias (≤ 0.8), Balanced, Put Bias (≥ 1.2), Heavy Puts (≥ 1.6).' },
  { term: 'P/C Vol · P/C OI', name: 'Put / call ratios', text: 'P/C Vol is put ÷ call volume of the latest session on the nearest expirations. P/C OI is put ÷ call open interest on every listed expiration. Below 0.8 is call-heavy, above 1.3 put-heavy. The bar under each figure shows the call share in green and the put share in red.' },
  { term: 'GEX', name: 'Gamma exposure', text: 'Net dealer gamma in dollars per 1% move, from open interest across all listed expirations (calls +, puts −). Positive: dealers sell rallies and buy dips, which dampens moves. Negative: dealers chase the move, which widens swings.' },
  { term: 'Skew', name: '25-delta skew', text: `25Δ put IV minus 25Δ call IV, in volatility points, on the expiration closest to 30 days. Above +3 is put skew (downside protection is expensive); below ${MINUS}1 is call skew (upside calls are bid).` },
  { term: 'Unus. ATM · Unus. OTM', name: 'Unusual activity', text: 'Session volume ÷ open interest for at-the-money strikes (within 2%) and out-of-the-money strikes (beyond 5%). 1.00 or more means volume at or above open interest, a sign of new positions; 0.40 or more is medium.' },
  { term: 'AI Score', name: 'Composite score', text: 'A 0 to 100 score that blends today’s momentum, its rank within the universe and volume conviction (volume against the instrument’s own 3-month average). Hover a score for its parts.' },
];

export default function DashboardTerminal() {
  const [data, setData] = useState<MarketData[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [lastUpdated, setLastUpdated] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [vix, setVix] = useState<Vix | null>(null);

  const [search, setSearch] = useState('');
  const [sector, setSector] = useState('All');
  const [minVolume, setMinVolume] = useState('');
  const [perfMin, setPerfMin] = useState('');
  const [perfMax, setPerfMax] = useState('');
  const [sortKey, setSortKey] = useState('performance');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [optsByTicker, setOptsByTicker] = useState<Record<string, OptMetrics>>({});
  // Tickers already asked for, so overlapping effect runs never request one twice.
  const optsRequested = useRef<Set<string>>(new Set());
  const optsRetries = useRef(0);
  const [optsRetryTick, setOptsRetryTick] = useState(0);
  const [sparks, setSparks] = useState<Record<string, number[]>>({});

  const [selected, setSelected] = useState<string | null>(null);
  // Inline quote drawer (chart + technicals + news): stays on the dashboard.
  const [quoteSymbol, setQuoteSymbol] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [chartsOpen, setChartsOpen] = useState(false);

  const tips = useTips();
  const paneRef = useRef<HTMLDivElement | null>(null);
  const chartsRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  // ── Data ───────────────────────────────────────────────────────────────────

  const sectorsWarmedAt = useRef(0);
  const load = useCallback(async () => {
    try {
      const res = await fetch(DATA_URL, { cache: 'no-store', signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: { data?: MarketData[]; lastUpdated?: string; session?: Session | null; cacheStatus?: string } = await res.json();
      if (!Array.isArray(json.data) || !json.data.length) throw new Error('empty');
      setData(json.data);
      setLastUpdated(json.lastUpdated || new Date().toISOString());
      setSession(json.session ?? null);
      // The server fell back to its previous snapshot: say so rather than pass it off as fresh.
      setFailed(json.cacheStatus === 'STALE');
    } catch {
      // Whatever is on screen stays; the header says the refresh did not go through.
      setFailed(true);
    } finally {
      setLoading(false);
    }
    // Keeps the weekly and monthly sector snapshots warm, as before; not awaited.
    if (Date.now() - sectorsWarmedAt.current >= SECTOR_WARM_MS) {
      sectorsWarmedAt.current = Date.now();
      for (const period of ['weekly', 'monthly']) fetch(`/api/sector-performance?period=${period}`, { cache: 'no-store' }).catch(() => {});
    }
  }, []);

  const loadVix = useCallback(async () => {
    try {
      const r = await fetch('/api/vix', { signal: AbortSignal.timeout(8000) });
      const j = r.ok ? await r.json() : null;
      // The route answers with a placeholder when Yahoo is unreachable: only a real quote is shown.
      if (j?.success && Number.isFinite(j?.data?.price)) setVix({ price: j.data.price, change: Number.isFinite(j.data.change) ? j.data.change : null });
    } catch { /* the VIX cell stays empty */ }
  }, []);

  useEffect(() => {
    load();
    loadVix();
    const id = setInterval(() => { load(); loadVix(); }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, loadVix]);

  const rows = useMemo(() => toRows(data), [data]);
  const state = useMemo(() => marketState(rows), [rows]);
  const sectors = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of rows) if (r.sector) count.set(r.sector, (count.get(r.sector) || 0) + 1);
    return [...count.entries()].sort((a, b) => (a[0] === 'Other' ? 1 : b[0] === 'Other' ? -1 : a[0].localeCompare(b[0])));
  }, [rows]);

  const minPerf = perfMin.trim() !== '' && Number.isFinite(Number(perfMin)) ? Number(perfMin) : null;
  const maxPerf = perfMax.trim() !== '' && Number.isFinite(Number(perfMax)) ? Number(perfMax) : null;
  const minVol = parseVolume(minVolume);
  const filtersOn = !!search || sector !== 'All' || !!minVolume || !!perfMin || !!perfMax;

  const optSortDep = OPT_SORT[sortKey] ? optsByTicker : null;
  const view = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = rows.filter((r) => {
      if (sector !== 'All' && r.sector !== sector) return false;
      if (q && !r.ticker.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false;
      if (minVol != null && (r.vol == null || r.vol < minVol)) return false;
      if (minPerf != null && (r.perf == null || r.perf < minPerf)) return false;
      if (maxPerf != null && (r.perf == null || r.perf > maxPerf)) return false;
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    const optGetter = OPT_SORT[sortKey];
    const getter = ROW_SORT[sortKey] || ROW_SORT.performance;
    const valueOf = (r: Row) => (optGetter ? (optSortDep?.[r.ticker] ? optGetter(optSortDep[r.ticker]) : null) : getter(r));
    // Rows without a value always sink to the bottom, whichever way the column is sorted.
    return out
      .map((r) => ({ r, v: valueOf(r) }))
      .sort((a, b) => {
        if (a.v == null && b.v == null) return 0;
        if (a.v == null) return 1;
        if (b.v == null) return -1;
        if (typeof a.v === 'number' && typeof b.v === 'number') return (a.v - b.v) * dir;
        return String(a.v).localeCompare(String(b.v)) * dir;
      })
      .map((x) => x.r);
  }, [rows, sector, search, minVol, minPerf, maxPerf, sortKey, sortDir, optSortDep]);

  // Options analytics for the top rows of the current view, 20 tickers per call.
  const optsRef = useRef(optsByTicker);
  optsRef.current = optsByTicker;
  useEffect(() => {
    let abort = false;
    const run = async () => {
      const want = view.slice(0, OPTS_ROWS).map((x) => x.ticker)
        .filter((t) => isOptionable(t) && !optsRef.current[t] && !optsRequested.current.has(t));
      let unresolved = false;
      for (let i = 0; i < want.length && !abort; i += 20) {
        const chunk = want.slice(i, i + 20);
        chunk.forEach((t) => optsRequested.current.add(t));
        let got: Record<string, OptMetrics & { pending?: boolean }> = {};
        try {
          const res = await fetch(`/api/options-metrics?symbols=${encodeURIComponent(chunk.join(','))}`, { cache: 'no-store', signal: AbortSignal.timeout(28000) });
          if (res.ok) got = (await res.json())?.data || {};
        } catch { /* the chunk stays eligible for a retry */ }
        const out: Record<string, OptMetrics> = {};
        for (const t of chunk) {
          const v = got[t];
          // Timed-out or failed lookups stay eligible for a later retry.
          if (!v || v.pending) { optsRequested.current.delete(t); unresolved = true; } else out[t] = v;
        }
        if (Object.keys(out).length) setOptsByTicker((prev) => ({ ...prev, ...out }));
      }
      if (unresolved && !abort && optsRetries.current < 3) {
        optsRetries.current += 1;
        setTimeout(() => setOptsRetryTick((n) => n + 1), 6000);
      }
    };
    run();
    return () => { abort = true; };
  }, [view, optsRetryTick]);

  // 1M sparklines for the visible slice (batched, cached server-side).
  const sparksRef = useRef(sparks);
  sparksRef.current = sparks;
  useEffect(() => {
    let abort = false;
    const run = async () => {
      const want = view.slice(0, 75).map((x) => x.ticker).filter((t) => !sparksRef.current[t] && !t.includes('/'));
      for (let i = 0; i < want.length && !abort; i += 20) {
        try {
          const r = await fetch(`/api/sparkline?symbols=${encodeURIComponent(want.slice(i, i + 20).join(','))}`, { cache: 'no-store' });
          if (!r.ok) continue;
          const js = await r.json();
          if (abort) return;
          if (js?.data) setSparks((prev) => ({ ...prev, ...js.data }));
        } catch { /* sparklines are optional */ }
      }
    };
    run();
    return () => { abort = true; };
  }, [view]);

  // ── Interaction ────────────────────────────────────────────────────────────

  const sortKeyRef = useRef(sortKey);
  sortKeyRef.current = sortKey;
  const toggleSort = useCallback((key: string) => {
    if (sortKeyRef.current === key) { setSortDir((d) => (d === 'asc' ? 'desc' : 'asc')); return; }
    setSortKey(key);
    setSortDir(key === 'ticker' ? 'asc' : 'desc');
  }, []);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const toggleRow = useCallback((ticker: string) => {
    const opening = selectedRef.current !== ticker;
    setSelected(opening ? ticker : null);
    // Rows outside the auto-loaded slice get their options analytics on demand.
    if (opening && !optsRef.current[ticker] && isOptionable(ticker) && !optsRequested.current.has(ticker)) {
      optsRequested.current.add(ticker);
      (async () => {
        try {
          const res = await fetch(`/api/options-metrics?symbol=${encodeURIComponent(ticker)}`, { cache: 'no-store' });
          const v = res.ok ? (await res.json())?.data?.[ticker] : null;
          if (!v || v.pending) { optsRequested.current.delete(ticker); return; }
          setOptsByTicker((prev) => ({ ...prev, [ticker]: v }));
        } catch { optsRequested.current.delete(ticker); }
      })();
    }
  }, []);

  const openQuote = useCallback((symbol: string) => setQuoteSymbol(symbol), []);
  const closeDetail = useCallback(() => setSelected(null), []);
  const setRange = useCallback((min: number | null, max: number | null) => {
    setPerfMin(min == null ? '' : String(min));
    setPerfMax(max == null ? '' : String(max));
  }, []);
  const resetFilters = () => { setSearch(''); setSector('All'); setMinVolume(''); setPerfMin(''); setPerfMax(''); };

  // Sidebar watchlist clicks and the topbar search open the inline drawer (no navigation).
  useEffect(() => {
    const onOpen = (e: Event) => {
      const ce = e as CustomEvent<{ symbol: string }>;
      if (ce?.detail?.symbol) { ce.preventDefault(); setQuoteSymbol(ce.detail.symbol); }
    };
    window.addEventListener('terminal:openQuote', onOpen);
    return () => window.removeEventListener('terminal:openQuote', onOpen);
  }, []);

  // "/" jumps to the filter; Escape closes whatever is open, innermost first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName || '');
      if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); searchRef.current?.focus(); return; }
      if (e.key !== 'Escape') return;
      if (showGuide) setShowGuide(false);
      else if (quoteSymbol) setQuoteSymbol(null);
      else if (typing) (e.target as HTMLElement).blur();
      else if (selectedRef.current) setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showGuide, quoteSymbol]);

  // The open row's panel is as wide as the visible pane, however far the table is scrolled sideways.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const measure = () => el.style.setProperty('--pane-w', `${el.clientWidth}px`);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading]);

  useEffect(() => {
    if (chartsOpen) chartsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [chartsOpen]);

  // ── Render ─────────────────────────────────────────────────────────────────

  const right = (
    <>
      {lastUpdated && <AsOf iso={lastUpdated} stale={failed} session={session} />}
      <button
        onClick={() => setShowGuide(true)}
        className="inline-flex h-7 items-center gap-1.5 rounded-[3px] border-x border-y border-[#232a3a] px-2.5 text-[11px] text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
      >
        Column guide
      </button>
    </>
  );

  return (
    <TerminalShell title="Dashboard" search right={right}>
      <div className={`${mono.variable} text-slate-200`} {...tips.handlers}>
        <ImportantNewsPopup />

        <div className="flex flex-col xl:h-[calc(100dvh-3.5rem)]">
          {loading ? (
            <div aria-busy="true" aria-label="Loading market data">
              <div className="h-[118px] border-b border-[#1d232e]" />
              <div className="h-11 border-b border-[#1d232e]" />
              {Array.from({ length: 14 }, (_, i) => (
                <div key={i} className="flex h-[38px] items-center gap-6 border-b border-[#161b24] px-3">
                  <span className="h-5 w-5 animate-pulse rounded-full bg-slate-800" />
                  <span className="h-2 w-16 animate-pulse rounded-sm bg-slate-800" />
                  <span className="h-2 flex-1 animate-pulse rounded-sm bg-slate-800/50" style={{ maxWidth: `${55 + ((i * 37) % 40)}%` }} />
                </div>
              ))}
            </div>
          ) : !state ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-24 text-center">
              <p className="text-[14px] font-medium text-slate-200">Market data is not available right now</p>
              <p className="max-w-sm text-[12px] leading-relaxed text-slate-500">
                The price feed did not answer. The page tries again on its own every few minutes; you can also ask now.
              </p>
              <button
                onClick={() => { setLoading(true); load(); }}
                className="mt-1 inline-flex h-8 items-center rounded-[3px] bg-slate-100 px-3.5 text-[12px] font-medium text-[#0b0e14] transition-colors hover:bg-white"
              >
                Try again
              </button>
            </div>
          ) : (
            <>
              <MarketStrip state={state} vix={vix} min={minPerf} max={maxPerf} onRange={setRange} onOpen={openQuote} />

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-2 border-b border-[#1d232e] px-3 py-2 sm:px-4">
                <div className="relative">
                  <input
                    ref={searchRef}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter ticker or name"
                    aria-label="Filter by ticker or name"
                    className={`${FIELD} w-[190px] pr-7`}
                  />
                  <kbd className="ep-mono pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 rounded-[2px] border-x border-y border-[#2b3445] px-1 text-[10px] leading-[14px] text-slate-500">/</kbd>
                </div>
                <select value={sector} onChange={(e) => setSector(e.target.value)} aria-label="Sector" className={`${FIELD} max-w-[190px] pr-1`}>
                  <option value="All">All sectors</option>
                  {sectors.map(([s, n]) => <option key={s} value={s}>{s === 'Other' ? 'Unclassified' : s} ({n})</option>)}
                </select>
                <input value={minVolume} onChange={(e) => setMinVolume(e.target.value)} placeholder="Min volume, e.g. 5M" aria-label="Minimum volume" className={`${FIELD} w-[150px]`} />
                <div className="flex items-center gap-1.5">
                  <input value={perfMin} onChange={(e) => setPerfMin(e.target.value)} inputMode="decimal" placeholder="Chg ≥ %" aria-label="Minimum change, percent" className={`${FIELD} w-[84px]`} />
                  <span className="text-slate-600">–</span>
                  <input value={perfMax} onChange={(e) => setPerfMax(e.target.value)} inputMode="decimal" placeholder="Chg ≤ %" aria-label="Maximum change, percent" className={`${FIELD} w-[84px]`} />
                </div>
                {filtersOn && (
                  <button onClick={resetFilters} className="h-7 rounded-[3px] px-2 text-[12px] text-slate-400 transition-colors hover:bg-white/5 hover:text-white">
                    Clear filters
                  </button>
                )}
                <div className="ml-auto flex items-center gap-3">
                  <span className="text-[12px] tabular-nums text-slate-500">
                    <span className="text-slate-200">{view.length}</span> of {rows.length}
                  </span>
                  <button
                    onClick={() => setChartsOpen((v) => !v)}
                    aria-pressed={chartsOpen}
                    className={`h-7 rounded-[3px] border-x border-y px-2.5 text-[11px] transition-colors ${chartsOpen ? 'border-indigo-500/50 bg-indigo-500/10 text-indigo-200' : 'border-[#232a3a] text-slate-300 hover:border-slate-500 hover:text-white'}`}
                  >
                    {chartsOpen ? 'Hide charts' : 'Show charts'}
                  </button>
                </div>
              </div>

              {/* Table */}
              <div ref={paneRef} onScroll={tips.hide} className="min-h-0 flex-1 overflow-auto overscroll-contain max-xl:max-h-[78dvh]">
                <table className="w-full border-separate border-spacing-0 text-[11.5px]">
                  <TableHead sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
                  <tbody>
                    {view.map((row, i) => {
                      const opt = optsByTicker[row.ticker];
                      const open = selected === row.ticker;
                      return (
                        <Fragment key={row.ticker}>
                          <ScreenerRow
                            row={row}
                            opt={opt}
                            spark={sparks[row.ticker]}
                            pending={!opt && i < OPTS_ROWS && isOptionable(row.ticker)}
                            selected={open}
                            onToggle={toggleRow}
                            onOpen={openQuote}
                          />
                          {open && (
                            <tr>
                              <td colSpan={COLUMN_COUNT} className="border-b border-indigo-400/25 bg-[#0d111b] p-0">
                                <div className="sticky left-0 w-[var(--pane-w,100%)] max-w-[1080px]">
                                  <RowDetail row={row} opt={opt} onClose={closeDetail} />
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    {!view.length && (
                      <tr>
                        <td colSpan={COLUMN_COUNT} className="px-4 py-14 text-center text-[12px] text-slate-500">
                          <div className="sticky left-0 mx-auto w-[var(--pane-w,100%)] max-w-md">
                            Nothing matches these filters.{' '}
                            <button onClick={resetFilters} className="text-slate-200 underline decoration-slate-600 underline-offset-4 hover:text-white">Clear them</button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {chartsOpen && state && (
          <div ref={chartsRef} className="scroll-mt-14 border-t border-[#1d232e] p-3 sm:p-4">
            <DashboardCharts enrichedData={rows} />
          </div>
        )}

        {/* Inline quote drawer */}
        {quoteSymbol && (
          <div className="fixed inset-0 z-50">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setQuoteSymbol(null)} />
            <div className="absolute right-0 top-0 h-full w-full max-w-3xl overflow-y-auto border-l border-[#1d232e] bg-[#0b0e14] shadow-2xl">
              <div className="sticky top-0 z-10 flex h-11 items-center justify-between border-b border-[#1d232e] bg-[#0d1017] px-3">
                <span className="text-[13px] font-semibold text-white">{quoteSymbol}</span>
                <div className="flex items-center gap-3">
                  <a href={`/security/${encodeURIComponent(quoteSymbol)}`} className="group">
                    <span className="text-[11px] text-indigo-300 group-hover:text-indigo-200 group-hover:underline">Open full page</span>
                  </a>
                  <button onClick={() => setQuoteSymbol(null)} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-white">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 2l10 10M12 2 2 12" /></svg>
                  </button>
                </div>
              </div>
              <div className="p-3">
                <SecurityPanel symbol={quoteSymbol} chartHeight={380} stacked />
              </div>
            </div>
          </div>
        )}

        {/* Column guide */}
        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setShowGuide(false)}>
            <div role="dialog" aria-modal="true" aria-label="Column guide" className="max-h-[84vh] w-full max-w-xl overflow-y-auto rounded-[4px] border-x border-y border-[#232a3a] bg-[#0d1017] shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="sticky top-0 flex h-11 items-center justify-between border-b border-[#1d232e] bg-[#0d1017] px-4">
                <h3 className="text-[13px] font-semibold text-white">Column guide</h3>
                <button onClick={() => setShowGuide(false)} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-white">
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 2l10 10M12 2 2 12" /></svg>
                </button>
              </div>
              <dl className="px-4">
                {GUIDE.map((g) => (
                  <div key={g.term} className="grid gap-x-4 gap-y-1 border-b border-[#1d232e] py-3 last:border-b-0 sm:grid-cols-[132px_1fr]">
                    <dt className="ep-mono text-[11px] text-slate-200">{g.term}</dt>
                    <dd className="text-[12px] leading-[1.55] text-slate-400">
                      <span className="font-medium text-slate-200">{g.name}.</span> {g.text}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="border-t border-[#1d232e] px-4 py-3 text-[11px] leading-[1.55] text-slate-500">
                Every options figure is computed from the listed chain; a dash means the ticker has no listed options. They load for the
                first {OPTS_ROWS} rows of the view; open any other row to load its figures.
              </p>
            </div>
          </div>
        )}

        {tips.layer}
      </div>
    </TerminalShell>
  );
}
