// Restored original custom dashboard implementation (recovered from commit 20e02f9)
// If you need to revert to the Visual AI dashboard, reintroduce the export to '../visual-ai/page'.
'use client';

import { useState, useEffect, useMemo, useRef, Fragment } from 'react';
import dynamic from 'next/dynamic';
import { ArrowUpIcon, ArrowDownIcon } from '@heroicons/react/24/outline';
import TerminalShell from '@/components/TerminalShell';
import SecurityPanel from '@/components/SecurityPanel';
import RequirePlan from '@/components/RequirePlan';

const KeyLevels = dynamic(() => import('@/components/KeyLevels'), { ssr: false });

interface MarketData {
	ticker: string;
	name: string;
	performance: string;
	price?: string;
	change?: string;
	volume?: string;
	trend: string;
	demandSupply: string;
	optionsSentiment: string;
	gammaRisk: string;
	unusualAtm: string;
	unusualOtm: string;
			unusualCombo?: string|null;
	otmSkew: string;
	intradayFlow: string;
	putCallRatio: string;
	sector?: string;
	category?: string;
	lastUpdated?: number;
	direction?: string;
	peTrailing?: number|null;
	peForward?: number|null;
	peHistory?: number[];
	peNormalized?: number|null;
	peSignal?: string;
	peExplanation?: string;
	aiSignal?: {
		momentum: number;
		relativeStrength: number;
		volatility: 'Low'|'Normal'|'High'|'Extreme';
		breakout: boolean;
		meanReversion: 'Overbought'|'Oversold'|'Neutral';
		compositeScore: number;
		label: 'STRONG BUY'|'BUY'|'HOLD'|'SELL'|'STRONG SELL';
		rationale: string;
		version: string;
	};
	sentimentData?: {
		score: number;
		sentiment: string;
		confidence: number;
	};
	peAIPrediction?: {
		pe3: number|null;
		pe6: number|null;
		pe12: number|null;
		probability: number;
		sentimentImpact: string;
	};
}

interface DashboardResponse {
	data: MarketData[];
	economicPortfolios?: any;
	spxValuation?: any;
	summary: {
		avgPerformance: string;
		totalVolume: string;
		bullishCount: number;
		bearishCount: number;
		marketSentiment: string;
	};
	lastUpdated: string;
}

// Options analytics for one ticker, computed server-side from real chain data
// (OCC open interest + Yahoo chains). 'unavailable' = no listed options / no data.
type OptMetrics = {
	dataSource: 'live'|'unavailable';
	putCallRatioVol: string|null;
	putCallRatioOI: string|null;
	gammaExposure: number|null;
	gammaLabel: 'Low'|'Medium'|'High'|'Extreme'|null;
	callSkew: 'Call Skew'|'Put Skew'|'Neutral'|null;
	skew25: number|null;
	optionsSentiment: string|null;
	unusualAtm: 'Low'|'Medium'|'High'|null;
	unusualOtm: 'Low'|'Medium'|'High'|null;
	unusualAtmRatio: number|null;
	unusualOtmRatio: number|null;
	callVolume: number|null;
	putVolume: number|null;
	callOI: number|null;
	putOI: number|null;
	atmIv: number|null;
	expirations: string[];
	oiSource: 'occ'|'yahoo'|null;
	asOf: string|null;
};

// Rows of the current view whose options analytics load automatically.
const OPTS_ROWS = 160;
// US-listed equity/ETF tickers only (crypto pairs, FX and foreign listings have no options chain).
const isOptionable = (t: string) => /^[A-Z]{1,5}([.\-][A-Z])?$/.test(t);

const num = (v: string|null) => (v != null && isFinite(parseFloat(v)) ? parseFloat(v) : null);
const OPT_SORT: Record<string, (o: OptMetrics) => number|null> = {
	optionsSentiment: o => num(o.putCallRatioVol),
	putCallRatio: o => num(o.putCallRatioVol),
	putCallOI: o => num(o.putCallRatioOI),
	gammaRisk: o => o.gammaExposure,
	otmSkew: o => o.skew25,
	unusualAtm: o => o.unusualAtmRatio,
	unusualOtm: o => o.unusualOtmRatio,
};

// Signed dollar gamma, e.g. "+$1.25B" / "−$340M".
const fmtGex = (gex: number) => {
	const abs = Math.abs(gex);
	const body = abs >= 1e9 ? `${(abs / 1e9).toFixed(2)}B` : abs >= 1e6 ? `${(abs / 1e6).toFixed(0)}M` : `${(abs / 1e3).toFixed(0)}K`;
	return `${gex >= 0 ? '+' : '−'}$${body}`;
};
const fmtInt = (x: number|null|undefined) => (x == null ? '—' : Math.round(x).toLocaleString('en-US'));

export default function DashboardPage() {
	const [data, setData] = useState<MarketData[]>([]);
	const [summary, setSummary] = useState<DashboardResponse['summary'] | null>(null);
	// Removed multi-view states (portfolios/news/fedwatch/etc.) to focus on a single, high-signal professional dashboard
	const [loading, setLoading] = useState(true);
	const [lastUpdated, setLastUpdated] = useState<string>('');
	const [vixData, setVixData] = useState<{ price: number; volatilityLevel: string; color: string; }>({ price: 18.5, volatilityLevel: 'Moderate', color: 'yellow' });
	const [selectedSector, setSelectedSector] = useState<string>('All');
	const [searchTerm, setSearchTerm] = useState<string>('');
	const [selectedMarket, setSelectedMarket] = useState<string>('All');
	const [selectedCategory, setSelectedCategory] = useState<string>('All');
	const [wideSymbols] = useState<boolean>(false);

	// Analyst-grade enhancements
	const [minVolume, setMinVolume] = useState<string>('');
	const [perfMin, setPerfMin] = useState<string>('');
	const [perfMax, setPerfMax] = useState<string>('');
	const [sortKey, setSortKey] = useState<string>('performance');
	const [sortDir, setSortDir] = useState<'asc'|'desc'>('desc');
	const [showInfo, setShowInfo] = useState(false);
	const [autoRefreshSec, setAutoRefreshSec] = useState<number>(420); // 7 min default to reduce load
	// Lazy charts (dynamic import + intersection observer)
	const [chartsReady, setChartsReady] = useState(false);
	const chartsRef = useRef<HTMLDivElement | null>(null);
	const DashboardCharts = useMemo(() => dynamic(() => import('@/components/DashboardCharts'), {
		ssr: false,
		loading: () => <div className="mt-6 bg-slate-800 border border-slate-700 rounded p-6 text-center text-[11px] text-gray-400">Loading analytics…</div>
	}), []);
	const ImportantNewsPopup = useMemo(() => dynamic(() => import('@/components/ImportantNewsPopup'), { ssr: false }), [])
	const SentimentPanel = useMemo(() => dynamic(() => import('@/components/SentimentPanel'), { ssr: false, loading: () => <div className="bg-slate-800 border border-slate-700 rounded p-3 text-[11px] text-gray-400">Loading sentiment…</div> }), [])


	const [optsByTicker, setOptsByTicker] = useState<Record<string, OptMetrics>>({});
	// Tickers already asked for, so overlapping effect runs never request one twice.
	const optsRequested = useRef<Set<string>>(new Set());
	const optsRetries = useRef(0);
	const [optsRetryTick, setOptsRetryTick] = useState(0);
	useEffect(() => {
		// Charts are now opt-in via the "Show charts" toggle to keep dashboard fitting one screen.
		// No auto-mount on scroll.
	}, [chartsReady]);

// ============================================================================
// Data Fetch
// ============================================================================

	const fetchLiveData = async () => {
		try {
			setLoading(true);
			// Request a larger universe of symbols for richer coverage
			const ctrl = new AbortController();
			const t = setTimeout(() => ctrl.abort(), 15000);
			const response = await fetch('/api/dashboard-data?scope=full&limit=2000&crypto=1&forex=1', { cache: 'no-store', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal });
			// Also refresh sector snapshots for weekly/monthly panels
			await Promise.all([
				fetch('/api/sector-performance?period=weekly', { cache:'no-store' }),
				fetch('/api/sector-performance?period=monthly', { cache:'no-store' })
			]);
			clearTimeout(t);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const result: DashboardResponse = await response.json();
			setData(result.data || []);
			setSummary(result.summary || null);
			setLastUpdated(result.lastUpdated || new Date().toISOString());
		} catch (e) {
			setData([]); setSummary(null);
		} finally { setLoading(false); }
	};

	const fetchVixData = async () => { try { const c = new AbortController(); const t = setTimeout(()=>c.abort(), 8000); const r = await fetch('/api/vix', { signal: c.signal }); clearTimeout(t); if (r.ok) { const j = await r.json(); if (j.success && j.data) setVixData({ price: j.data.price, volatilityLevel: j.data.volatilityLevel, color: j.data.color }); } } catch {} };

// Initial + interval refresh
	useEffect(() => {
		fetchLiveData();
		fetchVixData();
		const refreshInterval = setInterval(() => {
			fetchLiveData();
			fetchVixData();
		}, autoRefreshSec * 1000);
		return () => clearInterval(refreshInterval);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [autoRefreshSec]);

// No visible countdown per requirements; silent background refresh only

	const getTrendColor = (t: string) => t === 'UPTREND' ? 'text-green-500 bg-green-100' : t === 'DOWNTREND' ? 'text-red-500 bg-red-100' : 'text-yellow-500 bg-yellow-100';
	// Robust color helper: parse numeric value from strings like "+1.2%", "-0.3", "0%", "—" etc.
	const getPerformanceColor = (val: string | number | undefined | null) => {
		if (val === undefined || val === null) return 'text-gray-300';
		let n: number;
		if (typeof val === 'number') {
			n = val;
		} else {
			const t = val.trim();
			if (!t || t === '—' || t.toLowerCase() === 'na' || t.toLowerCase() === 'n/a') return 'text-gray-300';
			// Remove currency symbols, percent and commas, keep sign and decimal
			const cleaned = t.replace(/[$€£,%\s]/g, '');
			n = Number(cleaned);
		}
		if (Number.isNaN(n)) return 'text-gray-300';
		if (n > 0) return 'text-green-500';
		if (n < 0) return 'text-red-500';
		return 'text-gray-300';
	};
	const getUniqueSectors = () => [...new Set(data.map(d => d.sector).filter(Boolean))].sort();
	const getUniqueMarkets = () => { const m = new Set<string>(); data.forEach(item => { if (/[.](AS|DE|SW|PA|L)$/.test(item.ticker)) m.add('European'); else if (['TSM','BABA','TCEHY','JD','BIDU','NIO'].includes(item.ticker)) m.add('Asian'); else if (item.sector === 'Commodities' || /(XAU|XAG|BRENT|WTI)/.test(item.ticker)) m.add('Commodities'); else if (item.ticker.includes('/')) m.add('Cryptocurrency'); else m.add('US'); }); return Array.from(m).sort(); };
	const getUniqueCategories = () => [...new Set(data.map(d=> d.category).filter(Boolean))].sort();
// Parsing helpers
	const parsePerf = (p?: string) => {
		if (!p) return 0;
		const n = parseFloat(p.replace(/[%+]/g,'').trim());
		return p.startsWith('-') ? -Math.abs(n) : n;
	};
	const parseVolume = (v?: string) => {
		if (!v) return 0; return parseFloat(v.replace(/[,\s]/g,''));
	};

	const enrichedData = useMemo(() => {
		if (!data.length) return [] as (MarketData & { rs:number })[];
		// Compute relative strength using composite of perf + volume
		const perfValues = data.map(d => parsePerf(d.performance));
		const sorted = [...perfValues].sort((a,b)=>a-b);
		// Binary search percentile (avoids indexOf tie bug)
		const percentile = (val:number) => {
			if (sorted.length <= 1) return 50;
			let lo = 0, hi = sorted.length - 1;
			while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (sorted[mid] <= val) lo = mid; else hi = mid - 1; }
			return lo / (sorted.length - 1) * 100;
		};
		return data.map(d => ({ ...d, rs: Math.round(percentile(parsePerf(d.performance))) }));
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [data]);



	// (Chart datasets + helpers moved to lazy component)

	// ======= Generic small tooltip components (avoid native title for multiline & styling) =======
	const SmallTooltip: React.FC<{ lines: string[]; className?: string; }> = ({ lines, className='' }) => (
		<div className={`pointer-events-none whitespace-pre text-[10px] leading-tight bg-slate-900/95 border border-slate-600 shadow-xl rounded px-2 py-1 text-slate-200 max-w-[220px] ${className}`}>
			{lines.map((l,i)=>(<div key={i}>{l}</div>))}
		</div>
	);

	const AIScoreBadge: React.FC<{ item: MarketData & { rs: number } }> = ({ item }) => {
		const sig = item.aiSignal;
		if (!sig) return <span>—</span>;
		return (
			<span className="relative group inline-flex">
				<span className="inline-flex items-center justify-center px-1 py-0.5 rounded bg-indigo-700/40 text-indigo-300 font-semibold min-w-[28px] text-[10px]" aria-label="AI Composite Score">
					{sig.compositeScore}
				</span>
				<div className="absolute z-20 opacity-0 group-hover:opacity-100 transition-opacity duration-150 -bottom-1 left-1/2 -translate-x-1/2 translate-y-full">
					<SmallTooltip lines={[
						`Momentum: ${sig.momentum}`,
						`RS: ${sig.relativeStrength}`,
						`Vol: ${sig.volatility}  MR: ${sig.meanReversion}`,
						`Breakout: ${sig.breakout ? 'Yes' : 'No'}`
					]} />
				</div>
			</span>
		);
	};

	const AISignalBadge: React.FC<{ item: MarketData & { rs: number } }> = ({ item }) => {
		const sig = item.aiSignal;
		if (!sig) return <span>—</span>;
		const base = 'inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold tracking-tight border';
		const cls = sig.label === 'STRONG BUY'
			? 'bg-green-600/30 text-green-300 border-green-500/40'
			: sig.label === 'BUY'
			? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/30'
			: sig.label === 'HOLD'
			? 'bg-slate-600/30 text-slate-200 border-slate-500/30'
			: sig.label === 'SELL'
			? 'bg-orange-600/30 text-orange-300 border-orange-500/30'
			: 'bg-red-700/30 text-red-300 border-red-600/40';
		return <span className={`${base} ${cls}`} aria-label={`AI Signal ${sig.label}`}>{sig.label}</span>;
	};

		// (Chart tooltip moved)

	const filteredData = useMemo(() => {
		return enrichedData.filter(item => {
			if (selectedSector !== 'All' && item.sector !== selectedSector) return false;
			if (selectedMarket !== 'All') {
				const isEuropean = /[.](AS|DE|SW|PA|L)$/.test(item.ticker);
				const isAsian = ['TSM','BABA','TCEHY','JD','BIDU','NIO'].includes(item.ticker);
				const isCommodity = item.sector === 'Commodities' || /(XAU|XAG|BRENT|WTI)/.test(item.ticker);
				const isCrypto = item.ticker.includes('/');
				if (selectedMarket === 'European' && !isEuropean) return false;
				if (selectedMarket === 'Asian' && !isAsian) return false;
				if (selectedMarket === 'Commodities' && !isCommodity) return false;
				if (selectedMarket === 'Cryptocurrency' && !isCrypto) return false;
				if (selectedMarket === 'US' && (isEuropean||isAsian||isCommodity||isCrypto)) return false;
			}
			if (searchTerm && !item.ticker.toLowerCase().includes(searchTerm.toLowerCase()) && !item.name.toLowerCase().includes(searchTerm.toLowerCase())) return false;
			if (selectedCategory !== 'All' && item.category !== selectedCategory) return false;
			if (minVolume) { const vol = parseVolume(item.volume); if (vol < parseFloat(minVolume)) return false; }
			const perf = parsePerf(item.performance);
			if (perfMin && perf < parseFloat(perfMin)) return false;
			if (perfMax && perf > parseFloat(perfMax)) return false;
			return true;
		}).sort((a,b)=> {
			const dir = sortDir === 'asc' ? 1 : -1;
			const optGetter = OPT_SORT[sortKey];
			if (optGetter) {
				// Rows without options data always sink to the bottom.
				const oa = optsByTicker[a.ticker], ob = optsByTicker[b.ticker];
				const va = oa ? optGetter(oa) : null, vb = ob ? optGetter(ob) : null;
				if (va == null && vb == null) return 0;
				if (va == null) return 1;
				if (vb == null) return -1;
				return (va - vb) * dir;
			}
			const map: Record<string, (x: typeof a) => number|string> = {
				performance: (x)=>parsePerf(x.performance),
				volume: (x)=>parseVolume(x.volume),
				price: (x)=>parseFloat(x.price||'0'),
				rs: (x)=>x.rs,
				ticker: (x)=>x.ticker
			};
			const getter = map[sortKey] || map.performance;
			const av = getter(a); const bv = getter(b);
			if (typeof av === 'number' && typeof bv === 'number') return (av - bv)*dir;
			return String(av).localeCompare(String(bv))*dir;
		});
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [enrichedData, selectedSector, selectedMarket, searchTerm, minVolume, perfMin, perfMax, sortKey, sortDir, OPT_SORT[sortKey] ? optsByTicker : null]);

	// Load options analytics for the top rows of the current view, 20 tickers per call.
	useEffect(() => {
		let abort = false;
		const run = async () => {
			const want = filteredData.slice(0, OPTS_ROWS).map(x => x.ticker)
				.filter(t => isOptionable(t) && !optsByTicker[t] && !optsRequested.current.has(t));
			let unresolved = false;
			for (let i = 0; i < want.length && !abort; i += 20) {
				const chunk = want.slice(i, i + 20);
				chunk.forEach(t => optsRequested.current.add(t));
				let got: Record<string, OptMetrics & { pending?: boolean }> = {};
				try {
					const res = await fetch(`/api/options-metrics?symbols=${encodeURIComponent(chunk.join(','))}`, { cache: 'no-store', signal: AbortSignal.timeout(28000) });
					if (res.ok) got = (await res.json())?.data || {};
				} catch {}
				const out: Record<string, OptMetrics> = {};
				for (const t of chunk) {
					const v = got[t];
					// Timed-out or failed lookups stay eligible for a later retry.
					if (!v || v.pending) { optsRequested.current.delete(t); unresolved = true; } else out[t] = v;
				}
				if (Object.keys(out).length) setOptsByTicker(prev => ({ ...prev, ...out }));
			}
			if (unresolved && !abort && optsRetries.current < 3) {
				optsRetries.current += 1;
				setTimeout(() => setOptsRetryTick(n => n + 1), 6000);
			}
		};
		run();
		return () => { abort = true; };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [filteredData, optsRetryTick]);

	const toggleSort = (key:string) => {
		if (sortKey === key) setSortDir(d=> d==='asc'?'desc':'asc'); else { setSortKey(key); setSortDir('desc'); }
	};

	// 1M sparklines for the visible slice (batched, cached server-side)
	const [sparks, setSparks] = useState<Record<string, number[]>>({});
	useEffect(() => {
		let abort = false;
		const run = async () => {
			const want = filteredData.slice(0, 75).map(x => x.ticker).filter(t => !sparks[t] && !t.includes('/'));
			for (let i = 0; i < want.length && !abort; i += 25) {
				const chunk = want.slice(i, i + 25);
				try {
					const r = await fetch(`/api/sparkline?symbols=${encodeURIComponent(chunk.join(','))}`, { cache: 'no-store' });
					if (!r.ok) continue;
					const js = await r.json();
					if (abort) return;
					if (js?.data) setSparks(prev => ({ ...prev, ...js.data }));
				} catch {}
			}
		};
		run();
		return () => { abort = true; };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [filteredData]);

	const Sparkline: React.FC<{ closes?: number[] }> = ({ closes }) => {
		if (!closes || closes.length < 2) return <span className="text-gray-600">—</span>;
		const w = 64, h = 20;
		const min = Math.min(...closes), max = Math.max(...closes);
		const span = max - min || 1;
		const pts = closes.map((c, i) => `${(i / (closes.length - 1)) * w},${h - ((c - min) / span) * (h - 2) - 1}`).join(' ');
		const up = closes[closes.length - 1] >= closes[0];
		return (
			<svg width={w} height={h} className="block">
				<polyline points={pts} fill="none" stroke={up ? '#34d399' : '#f87171'} strokeWidth="1.2" />
			</svg>
		);
	};

	const getPCRClass = (val: string | null | undefined) => {
		if (!val) return 'text-gray-300';
		const num = parseFloat(val);
		if (!isFinite(num)) return 'text-gray-300';
		if (num < 0.8) return 'text-emerald-400';
		if (num > 1.3) return 'text-red-400';
		return 'text-yellow-300';
	};

	// export CSV removed per request

	// (Market Sentiment & Risk block moved to /market-dna)

	// Selected ticker for DEX/GEX modal
	const [selectedRow, setSelectedRow] = useState<null | { item: MarketData; opt: any; dex: number }>(null);
	// Inline quote drawer (chart + technicals + news) — stays on the dashboard
	const [quoteSymbol, setQuoteSymbol] = useState<string | null>(null);

	// Sidebar watchlist clicks + topbar search open the inline drawer (no navigation)
	useEffect(() => {
		const onOpen = (e: Event) => {
			const ce = e as CustomEvent<{ symbol: string }>;
			if (ce?.detail?.symbol) { ce.preventDefault(); setQuoteSymbol(ce.detail.symbol); }
		};
		window.addEventListener('terminal:openQuote', onOpen);
		return () => window.removeEventListener('terminal:openQuote', onOpen);
	}, []);

	if (loading) return <div className="min-h-screen bg-[var(--background)] flex items-center justify-center"><div className="text-white text-xl">Loading dashboard...</div></div>;

	return (
		<RequirePlan min="premium">
			<TerminalShell
				title="Dashboard"
				search
				right={(
					<>
						<span className="hidden sm:inline text-[10px] text-gray-400">Updated: {lastUpdated ? new Date(lastUpdated).toLocaleTimeString() : '—'}</span>
						<button onClick={() => setShowInfo(true)} className="flex items-center gap-1 px-2 py-1 text-gray-300 hover:text-white hover:bg-slate-700 rounded border border-[#232a3a] transition-colors" title="Column guide">
							<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5"><circle cx="10" cy="10" r="9" fill="none" stroke="currentColor" strokeWidth="1.5"/><text x="10" y="14.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor">i</text></svg>
							<span className="text-[10px]">Guide</span>
						</button>
					</>
				)}
			>
			<div className="text-white">

				{/* Market Sentiment & Risk block moved to /market-dna */}
				{summary && (
					<div className="w-full px-3 pt-2 grid grid-cols-2 lg:grid-cols-5 gap-2">
						{(() => {
							const parseNum = (s: string) => {
								const cleaned = s.replace(/[%+,\s]/g, '')
								const n = Number(cleaned)
								return Number.isFinite(n) ? n : 0
							}
							const avgPerfNum = parseNum(summary.avgPerformance)
							const avgPerfColor = avgPerfNum > 0 ? 'text-green-500' : avgPerfNum < 0 ? 'text-red-500' : 'text-white'
							const items: Array<[string, string, string, string]> = [
								['Avg Performance', summary.avgPerformance, avgPerfColor, '📈'],
								['Volume', summary.totalVolume, 'text-white', '📦'],
								['Bull/Bear', `${summary.bullishCount}/${summary.bearishCount}`, 'text-white', '⚖️'],
								['Sentiment', summary.marketSentiment, summary.marketSentiment === 'Bullish' ? 'text-green-500' : summary.marketSentiment === 'Bearish' ? 'text-red-500' : 'text-yellow-500', '🧭'],
								['Status','LIVE','text-green-500', '⚡']
							]
							return items.map(([l,v,c,icon],i)=> (
								<div key={i} className="bg-gradient-to-br from-slate-800/90 to-slate-900/90 rounded-lg p-2 ring-1 ring-white/10 border border-slate-700/70">
									<div className="text-[10px] text-gray-400 flex items-center gap-1"><span>{icon}</span>{l}</div>
									<div className={`text-sm font-bold ${c}`}>{v}</div>
								</div>
							))
						})()}
					</div>
				)}

				{/* Real-time Sentiment block (Composite + Put/Call) removed per request */}

				{/* Global Market Drivers module removed in favor of WorldDriversMap */}

			{/* Important News popup (impactful headlines) */}
			<ImportantNewsPopup />

			{/* Advanced Filters */}
								<div className="w-full px-3 pt-2 pb-3">
												{/* Sector diagnostics removed */}
									<div className="bg-gradient-to-br from-slate-800/95 to-slate-900/95 rounded-lg p-2.5 mb-2 grid gap-2 md:grid-cols-6 lg:grid-cols-8 text-[11px] ring-1 ring-white/10 border border-slate-700/70">
										<input value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} placeholder="Search Ticker / Name" className="px-2 py-1 bg-slate-700 border border-slate-600 rounded focus:outline-none focus:ring-1 focus:ring-blue-500" />
										<select value={selectedSector} onChange={e=>setSelectedSector(e.target.value)} className="px-2 py-1 bg-slate-700 border border-slate-600 rounded"><option value="All">Sector: All</option>{getUniqueSectors().map(s=> <option key={s}>{s}</option>)}</select>
										{/* Market and Category filters removed per request */}
										<input value={minVolume} onChange={e=>setMinVolume(e.target.value)} placeholder="Min Vol" className="px-2 py-1 bg-slate-700 border border-slate-600 rounded" />
										<input value={perfMin} onChange={e=>setPerfMin(e.target.value)} placeholder="Perf ≥%" className="px-2 py-1 bg-slate-700 border border-slate-600 rounded" />
										<input value={perfMax} onChange={e=>setPerfMax(e.target.value)} placeholder="Perf ≤%" className="px-2 py-1 bg-slate-700 border border-slate-600 rounded" />
										<div className="flex items-center gap-2">
											<button onClick={()=>{setSelectedSector('All');setSelectedMarket('All');setSearchTerm('');setMinVolume('');setPerfMin('');setPerfMax('');}} className="w-full bg-slate-700 hover:bg-slate-600 border border-slate-600 rounded px-2 py-1">Reset</button>
										</div>
										<div className="flex items-center justify-end text-gray-400">{filteredData.length} / {data.length}</div>
									</div>
									{/* Data Table */}
									<div className="bg-slate-800 rounded border border-slate-700 overflow-hidden">
										<div className="overflow-auto" style={{ minHeight: '300px' }}>
											<table className="w-full text-[11px] leading-tight">
												<thead className="bg-slate-700 sticky top-0 z-10 shadow">
													<tr>
														{[
															{k:'ticker', l:'Ticker / Name'},
															{k:'price', l:'Price / Δ'},
															{k:'spark', l:'1M'},
															// performance removed per request
															{k:'volume', l:'Volume'},
															{k:'trend', l:'Trend'},
															{k:'demandSupply', l:'D/S'},
														{k:'dex', l:'DEX'},
														{k:'optionsSentiment', l:'Opt Flow', t:'Call vs put volume balance of the latest session'},
														{k:'putCallRatio', l:'P/C Vol', t:'Put / call volume, nearest expirations'},
														{k:'putCallOI', l:'P/C OI', t:'Put / call open interest, all listed expirations (OCC)'},
														{k:'gammaRisk', l:'GEX', t:'Net dealer gamma, USD per 1% move'},
														{k:'otmSkew', l:'Skew', t:'25-delta put IV minus call IV, vol points (~30-day expiry)'},
														{k:'unusualAtm', l:'Unus. ATM', t:'At-the-money volume vs open interest'},
														{k:'unusualOtm', l:'Unus. OTM', t:'Out-of-the-money volume vs open interest'},
															// RS% removed per request
															{k:'aiScore', l:'AI Score'}
														].map(col => (
															<th key={col.k} title={(col as { t?: string }).t} onClick={()=> toggleSort(col.k)} className="px-2 py-1 text-left font-semibold text-gray-300 cursor-pointer select-none whitespace-nowrap">
																<div className="flex items-center gap-1">
																	<span>{col.l}</span>
																	{sortKey === col.k && (sortDir === 'asc' ? <ArrowUpIcon className="h-3 w-3"/> : <ArrowDownIcon className="h-3 w-3"/>)}
																</div>
															</th>
														))}
													</tr>
												</thead>
												<tbody className="divide-y divide-slate-700">
																{filteredData.map((item, rowIdx) => {
																	const opt = optsByTicker[item.ticker];
																	const computeDex = () => {
																		const perf = parsePerf(item.performance);
																		const volStr = item.volume || '0';
																		const volNum = parseFloat(volStr) * (volStr.includes('B') ? 1e9 : volStr.includes('M') ? 1e6 : volStr.includes('K') ? 1e3 : 1);
																		const trendW = item.trend === 'Strong Up' ? 1 : item.trend === 'Strong Down' ? -1 : item.trend === 'Up' ? 0.4 : item.trend === 'Down' ? -0.4 : 0;
																		const dsW = item.demandSupply === 'High Demand' ? 1 : item.demandSupply === 'Moderate Demand' ? 0.4 : item.demandSupply === 'High Supply' ? -1 : item.demandSupply === 'Moderate Supply' ? -0.4 : 0;
																		const volW = volNum > 50e6 ? 8 : volNum > 10e6 ? 5 : volNum > 1e6 ? 2 : 0;
																		const raw = (perf * 8) + (trendW * 18) + (dsW * 14) + (perf > 0 ? volW : -volW);
																		return Math.max(-100, Math.min(100, Math.round(raw)));
																	};
																	return (
														<Fragment key={item.ticker}>
														<tr onClick={() => {
															if (selectedRow?.item.ticker === item.ticker) { setSelectedRow(null); return; }
															setSelectedRow({ item, opt, dex: computeDex() });
															// Lazy-load options analytics for rows outside the auto-loaded slice
															if (!opt && isOptionable(item.ticker) && !optsRequested.current.has(item.ticker)) {
																optsRequested.current.add(item.ticker);
																(async () => {
																	try {
																		const res = await fetch(`/api/options-metrics?symbol=${encodeURIComponent(item.ticker)}`, { cache: 'no-store' });
																		const v = res.ok ? (await res.json())?.data?.[item.ticker] : null;
																		if (!v || v.pending) { optsRequested.current.delete(item.ticker); return; }
																		setOptsByTicker(prev => ({ ...prev, [item.ticker]: v }));
																	} catch { optsRequested.current.delete(item.ticker); }
																})();
															}
														}} className="hover:bg-slate-700/40 cursor-pointer">
															<td className="px-2 py-1 min-w-[110px]">
																<div className="flex items-center gap-1.5">
																	<img
																		src={`https://assets.parqet.com/logos/symbol/${item.ticker}?format=jpg`}
																		alt=""
																		className="w-5 h-5 rounded-full bg-slate-700 object-cover flex-shrink-0"
																		onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
																		loading="lazy"
																	/>
																					<a href={`/security/${encodeURIComponent(item.ticker)}`} onClick={(e)=> { e.preventDefault(); e.stopPropagation(); setQuoteSymbol(item.ticker); }} className="font-bold text-white tracking-tight hover:text-indigo-300 hover:underline" title={item.name}>{item.ticker}</a>
																	{item.direction && <span className="text-[9px] text-gray-500">{item.direction}</span>}
																</div>
																{item.sector && <span className="text-[9px] text-blue-400/70">{item.sector}</span>}
															</td>
															<td className="px-2 py-1">
																<div className="flex flex-col">
																	<span className="text-white font-medium">{item.price ? `$${item.price}` : '—'}</span>
																	<span className={`text-[10px] ${getPerformanceColor(item.change)}`}>{item.change?`${item.change.startsWith('$')? '': '$'}${item.change}`:'—'}</span>
																</div>
															</td>
															<td className="px-2 py-1"><Sparkline closes={sparks[item.ticker]} /></td>
															{/* Performance column removed */}
															<td className="px-2 py-1 tabular-nums">{item.volume || '—'}</td>
															<td className="px-2 py-1"><span className={`inline-flex px-1 py-0.5 rounded ${getTrendColor(item.trend)} font-semibold`}>{item.trend}</span></td>
																			<td className="px-2 py-1 text-gray-300">{item.demandSupply}</td>
															<td className="px-2 py-1 text-center">{(() => {
																const perf = parsePerf(item.performance);
															const volStr = item.volume || '0';
															const volNum = parseFloat(volStr) * (volStr.includes('B') ? 1e9 : volStr.includes('M') ? 1e6 : volStr.includes('K') ? 1e3 : 1);
															const trendW = item.trend === 'Strong Up' ? 1 : item.trend === 'Strong Down' ? -1 : item.trend === 'Up' ? 0.4 : item.trend === 'Down' ? -0.4 : 0;
															const dsW = item.demandSupply === 'High Demand' ? 1 : item.demandSupply === 'Moderate Demand' ? 0.4 : item.demandSupply === 'High Supply' ? -1 : item.demandSupply === 'Moderate Supply' ? -0.4 : 0;
															const volW = volNum > 50e6 ? 8 : volNum > 10e6 ? 5 : volNum > 1e6 ? 2 : 0;
															const raw = (perf * 8) + (trendW * 18) + (dsW * 14) + (perf > 0 ? volW : -volW);
																const dex = Math.max(-100, Math.min(100, Math.round(raw)));
																const cls = dex > 20 ? 'text-emerald-400 font-semibold' : dex < -20 ? 'text-red-400 font-semibold' : 'text-gray-300';
																return <span className={cls}>{dex > 0 ? '+' : ''}{dex}</span>;
															})()}</td>
																{(() => {
																	const live = opt && opt.dataSource === 'live' ? opt : null;
																	const pending = !opt && rowIdx < OPTS_ROWS && isOptionable(item.ticker);
																	const blank = pending
																		? <span className="inline-block w-7 h-2 rounded bg-slate-700/70 animate-pulse align-middle" />
																		: <span className="text-gray-600">—</span>;
																	const tip = (node: React.ReactNode, lines: string[]) => (
																		<span className="relative group inline-flex items-center">
																			{node}
																			<div className="absolute z-20 opacity-0 group-hover:opacity-100 transition-opacity duration-150 -bottom-1 left-1/2 -translate-x-1/2 translate-y-full">
																				<SmallTooltip lines={lines} />
																			</div>
																		</span>
																	);
																	const flow = live?.optionsSentiment;
																	const flowCls = !flow ? '' : /Calls|Call Bias/.test(flow) ? 'text-emerald-400' : /Puts|Put Bias/.test(flow) ? 'text-red-400' : 'text-gray-300';
																	const gex = live?.gammaExposure;
																	const skew = live?.skew25;
																	const skewCls = live?.callSkew === 'Put Skew' ? 'text-red-400' : live?.callSkew === 'Call Skew' ? 'text-emerald-400' : 'text-gray-300';
																	const levelCls = (l: string) => l === 'High' ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : l === 'Medium' ? 'bg-sky-500/10 text-sky-300 border-sky-500/25' : 'text-gray-400 border-slate-600/50';
																	const level = (l: OptMetrics['unusualAtm'] | undefined, ratio: number|null|undefined, what: string) => l
																		? tip(<span className={`inline-flex px-1 py-0.5 rounded border text-[10px] font-semibold ${levelCls(l)}`}>{l}</span>, [
																			`${what} volume / open interest: ${ratio != null ? ratio.toFixed(2) : 'n/a'}`,
																			'High ≥ 1.00 · Medium ≥ 0.40',
																		])
																		: blank;
																	return (
																		<>
																			<td className="px-2 py-1 whitespace-nowrap">
																				{flow ? tip(<span className={`font-semibold ${flowCls}`}>{flow}</span>, [
																					`Call volume: ${fmtInt(live?.callVolume)}`,
																					`Put volume: ${fmtInt(live?.putVolume)}`,
																				]) : blank}
																			</td>
																			<td className="px-2 py-1 tabular-nums">
																				{live?.putCallRatioVol ? tip(<span className={`font-semibold ${getPCRClass(live.putCallRatioVol)}`}>{live.putCallRatioVol}</span>, [
																					`Put ${fmtInt(live.putVolume)} / Call ${fmtInt(live.callVolume)}`,
																					`Expirations: ${live.expirations.join(', ') || '—'}`,
																				]) : blank}
																			</td>
																			<td className="px-2 py-1 tabular-nums">
																				{live?.putCallRatioOI ? tip(<span className={`font-semibold ${getPCRClass(live.putCallRatioOI)}`}>{live.putCallRatioOI}</span>, [
																					`Put OI ${fmtInt(live.putOI)} / Call OI ${fmtInt(live.callOI)}`,
																					live.oiSource === 'occ' ? 'All listed expirations · source OCC' : 'Nearest expirations',
																				]) : blank}
																			</td>
																			<td className="px-2 py-1 tabular-nums whitespace-nowrap">
																				{gex != null ? tip(<span className={`font-semibold ${gex >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{fmtGex(gex)}</span>, [
																					`Net gamma per 1% move · ${live?.gammaLabel ?? ''}`,
																					gex >= 0 ? 'Dealers long gamma (stabilizing)' : 'Dealers short gamma (amplifying)',
																				]) : blank}
																			</td>
																			<td className="px-2 py-1 tabular-nums whitespace-nowrap">
																				{skew != null ? tip(<span className={`font-semibold ${skewCls}`}>{skew > 0 ? '+' : ''}{skew.toFixed(1)}</span>, [
																					`${live?.callSkew ?? ''}: 25Δ put IV − call IV`,
																					`ATM IV: ${live?.atmIv != null ? (live.atmIv * 100).toFixed(1) + '%' : 'n/a'}`,
																				]) : blank}
																			</td>
																			<td className="px-2 py-1">{level(live?.unusualAtm, live?.unusualAtmRatio, 'ATM')}</td>
																			<td className="px-2 py-1">{level(live?.unusualOtm, live?.unusualOtmRatio, 'OTM')}</td>
																		</>
																	);
																})()}
															{/* RS% column removed */}
															<td className="px-2 py-1 text-center"><AIScoreBadge item={item} /></td>
														</tr>
														{selectedRow?.item.ticker === item.ticker && (() => {
															const { opt: selOpt, dex } = selectedRow;
															const sOpt = optsByTicker[item.ticker] || selOpt;
															const perf = parsePerf(item.performance);
															const volStr = item.volume || '0';
															const volNum = parseFloat(volStr) * (volStr.includes('B') ? 1e9 : volStr.includes('M') ? 1e6 : volStr.includes('K') ? 1e3 : 1);
															const trendW = item.trend === 'Strong Up' ? 1 : item.trend === 'Strong Down' ? -1 : item.trend === 'Up' ? 0.4 : item.trend === 'Down' ? -0.4 : 0;
															const dsW = item.demandSupply === 'High Demand' ? 1 : item.demandSupply === 'Moderate Demand' ? 0.4 : item.demandSupply === 'High Supply' ? -1 : item.demandSupply === 'Moderate Supply' ? -0.4 : 0;
															const volW = volNum > 50e6 ? 8 : volNum > 10e6 ? 5 : volNum > 1e6 ? 2 : 0;
															const components = [
																{ label: 'Performance', value: perf * 8, raw: `${perf.toFixed(2)}%` },
																{ label: 'Trend', value: trendW * 18, raw: item.trend },
																{ label: 'Demand/Supply', value: dsW * 14, raw: item.demandSupply },
																{ label: 'Volume', value: perf > 0 ? volW : -volW, raw: item.volume || '—' },
															];
															const maxAbs = Math.max(...components.map(c => Math.abs(c.value)), 1);
															const gex = sOpt?.gammaExposure;
															const gexFmt = gex != null && isFinite(gex) ? fmtGex(gex) : null;
															return (
																<tr>
																	<td colSpan={15} className="p-0 bg-[#0a0e16] border-y border-blue-500/20">
																		{/* sticky-left pins the panel to the visible viewport while the table scrolls sideways */}
																		<div className="sticky left-0 w-full max-w-[calc(100vw-24px)] sm:max-w-[calc(100vw-260px)] xl:max-w-[960px] p-3 sm:p-4" onClick={e => e.stopPropagation()}>
																			<div className="flex items-start justify-between mb-3">
																				<div className="flex items-center gap-2">
																					<img src={`https://assets.parqet.com/logos/symbol/${item.ticker}?format=jpg`} alt="" className="w-6 h-6 rounded-full bg-slate-700" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
																					<h3 className="text-base font-bold text-white">{item.ticker}</h3>
																					{item.sector && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-600/20 text-blue-300 border border-blue-500/30">{item.sector}</span>}
																					<span className="text-[11px] text-gray-400">{item.name}</span>
																				</div>
																				<button onClick={() => setSelectedRow(null)} className="text-gray-400 hover:text-white text-xl leading-none px-1">×</button>
																			</div>
																			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
																				<div className="bg-slate-800/60 rounded-lg p-3 ring-1 ring-white/5">
																					<div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">DEX (Demand Exposure)</div>
																					<div className={`text-2xl font-bold tabular-nums ${dex > 20 ? 'text-emerald-400' : dex < -20 ? 'text-red-400' : 'text-gray-300'}`}>{dex > 0 ? '+' : ''}{dex}</div>
																					<div className="text-[10px] text-gray-500 mt-1">
																						{dex > 50 ? 'Strong demand pressure' : dex > 20 ? 'Net buying' : dex < -50 ? 'Strong supply pressure' : dex < -20 ? 'Net selling' : 'Balanced'}
																					</div>
																				</div>
																				<div className="bg-slate-800/60 rounded-lg p-3 ring-1 ring-white/5">
																					<div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">GEX (Gamma Exposure)</div>
																					{gexFmt ? (
																						<>
																							<div className={`text-2xl font-bold tabular-nums ${gex! > 0 ? 'text-emerald-400' : 'text-red-400'}`}>{gexFmt}</div>
																							<div className="text-[10px] text-gray-500 mt-1">per 1% move · {gex! > 0 ? 'dealers long gamma → stabilizing' : 'dealers short gamma → volatile'}</div>
																						</>
																					) : (
																						sOpt || !isOptionable(item.ticker) ? (
																							<>
																								<div className="text-xl font-bold text-gray-500">n/a</div>
																								<div className="text-[10px] text-gray-500 mt-1">No listed options data for this ticker</div>
																							</>
																						) : (
																							<>
																								<div className="text-xl font-bold text-gray-400 flex items-center gap-2">
																									<span className="inline-block w-3 h-3 border-2 border-blue-400/60 border-t-transparent rounded-full animate-spin" />
																								</div>
																								<div className="text-[10px] text-gray-500 mt-1">Loading live exposure…</div>
																							</>
																						)
																					)}
																				</div>
																			</div>
																			<div className="bg-slate-800/40 rounded-lg p-3 ring-1 ring-white/5 mb-3">
																				<div className="text-[11px] font-semibold text-gray-300 mb-2">DEX components</div>
																				<div className="space-y-2">
																					{components.map(c => {
																						const pct = (Math.abs(c.value) / maxAbs) * 100;
																						const positive = c.value >= 0;
																						return (
																							<div key={c.label}>
																								<div className="flex justify-between text-[10px] mb-1">
																									<span className="text-gray-400">{c.label} <span className="text-gray-500">({c.raw})</span></span>
																									<span className={`tabular-nums ${positive ? 'text-emerald-400' : 'text-red-400'}`}>{positive ? '+' : ''}{c.value.toFixed(1)}</span>
																								</div>
																								<div className="relative h-2 bg-slate-700/50 rounded-full overflow-hidden">
																									<div className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-600" />
																									<div className={`absolute top-0 bottom-0 ${positive ? 'left-1/2 bg-emerald-500' : 'right-1/2 bg-red-500'} rounded-full`} style={{ width: `${pct / 2}%` }} />
																								</div>
																							</div>
																						);
																					})}
																				</div>
																			</div>
																			{sOpt?.dataSource === 'live' && (
																				<div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] mb-3">
																					<div className="bg-slate-800/40 rounded p-2"><div className="text-gray-500">P/C volume</div><div className="text-white font-semibold tabular-nums">{sOpt.putCallRatioVol ?? '—'}</div><div className="text-gray-500 tabular-nums">P {fmtInt(sOpt.putVolume)} · C {fmtInt(sOpt.callVolume)}</div></div>
																					<div className="bg-slate-800/40 rounded p-2"><div className="text-gray-500">P/C open interest</div><div className="text-white font-semibold tabular-nums">{sOpt.putCallRatioOI ?? '—'}</div><div className="text-gray-500 tabular-nums">P {fmtInt(sOpt.putOI)} · C {fmtInt(sOpt.callOI)}</div></div>
																					<div className="bg-slate-800/40 rounded p-2"><div className="text-gray-500">ATM IV · 25Δ skew</div><div className="text-white font-semibold tabular-nums">{sOpt.atmIv != null ? `${(sOpt.atmIv * 100).toFixed(1)}%` : '—'} · {sOpt.skew25 != null ? `${sOpt.skew25 > 0 ? '+' : ''}${sOpt.skew25.toFixed(1)}` : '—'}</div><div className="text-gray-500">{sOpt.callSkew ?? '—'}</div></div>
																					<div className="bg-slate-800/40 rounded p-2"><div className="text-gray-500">Source</div><div className="text-white font-semibold">{sOpt.oiSource === 'occ' ? 'OCC + Yahoo' : 'Yahoo'}</div><div className="text-gray-500">{sOpt.asOf ? `Last trade ${new Date(sOpt.asOf).toLocaleString()}` : '—'}</div></div>
																				</div>
																			)}
																			<div className="mt-2 pt-3 border-t border-slate-700/60">
																				<div className="text-xs font-semibold text-white mb-2 flex items-center gap-2">
																					<span>🎯 Options Key Levels</span>
																					<span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-600/20 text-blue-300 border border-blue-500/30">PRO</span>
																				</div>
																				<div className="overflow-x-auto">
																					<KeyLevels symbol={item.ticker} hintPrice={parseFloat(String(item.price || '').replace(/[^0-9.\-]/g, '')) || undefined} />
																				</div>
																			</div>
																		</div>
																	</td>
																</tr>
															);
														})()}
														</Fragment>
																	);
																})}
													{!filteredData.length && (
														<tr><td colSpan={15} className="px-4 py-6 text-center text-gray-500">No results match current filters.</td></tr>
													)}
												</tbody>
											</table>
										</div>
									</div>
									{/* Footnotes removed per request */}
								{/* Lazy charts mount — collapsible to keep dashboard one-screen */}
								<div className="mt-2 flex justify-center">
									<button
										onClick={() => setChartsReady(v => !v)}
										className="text-[11px] text-gray-400 hover:text-white px-3 py-1 rounded border border-slate-700 hover:border-slate-500 bg-slate-800/60"
									>
										{chartsReady ? '▲ Hide charts' : '▼ Show charts'}
									</button>
								</div>
								<div ref={chartsRef} className="mt-3" />
								{chartsReady && (
									<DashboardCharts enrichedData={enrichedData as any} />
								)}
								</div>

				{/* Inline quote drawer */}
				{quoteSymbol && (
					<div className="fixed inset-0 z-50">
						<div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setQuoteSymbol(null)} />
						<div className="absolute right-0 top-0 h-full w-full max-w-3xl bg-[#0b0e14] border-l border-[#1d232e] shadow-2xl overflow-y-auto">
							<div className="sticky top-0 z-10 flex items-center justify-between px-3 py-2 bg-[#0d1017] border-b border-[#1d232e]">
								<span className="text-sm font-bold text-white">{quoteSymbol}</span>
								<div className="flex items-center gap-2">
									<a href={`/security/${encodeURIComponent(quoteSymbol)}`} className="text-[11px] text-indigo-300 hover:text-indigo-200 hover:underline">Full page ↗</a>
									<button onClick={() => setQuoteSymbol(null)} className="text-gray-400 hover:text-white text-xl leading-none px-1">×</button>
								</div>
							</div>
							<div className="p-3">
								<SecurityPanel symbol={quoteSymbol} chartHeight={380} stacked />
							</div>
						</div>
					</div>
				)}

				{/* Info Guide Modal */}
				{showInfo && (
					<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => setShowInfo(false)}>
						<div className="bg-slate-800 border border-slate-600 rounded-lg shadow-2xl max-w-lg w-full mx-4 max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
							<div className="flex items-center justify-between px-4 py-3 border-b border-slate-700">
								<h3 className="text-sm font-bold text-white">Column Guide</h3>
								<button onClick={() => setShowInfo(false)} className="text-gray-400 hover:text-white text-lg leading-none">&times;</button>
							</div>
							<div className="px-4 py-3 space-y-3 text-[11px] text-gray-300">
								<div>
									<span className="text-blue-400 font-bold">GEX</span> — <span className="text-white font-semibold">Gamma Exposure</span><br/>
									Net dealer gamma in USD per 1% move, from official open interest across all listed expirations (calls +, puts −). <span className="text-emerald-400">+GEX</span> = dealers long gamma → they sell rallies &amp; buy dips → <span className="text-emerald-400">stabilizing</span>. <span className="text-red-400">−GEX</span> = dealers short gamma → they chase moves → <span className="text-red-400">larger swings</span>.
								</div>
								<div>
									<span className="text-blue-400 font-bold">DEX</span> — <span className="text-white font-semibold">Directional Exposure Index</span><br/>
									Composite score (−100 to +100) combining trend, demand/supply, volume, and performance. <span className="text-emerald-400">&gt;+20</span> = strong bullish pressure. <span className="text-red-400">&lt;−20</span> = strong bearish pressure. Near 0 = neutral.
								</div>
								<div>
									<span className="text-blue-400 font-bold">P/C Vol · P/C OI</span> — <span className="text-white font-semibold">Put/Call Ratios</span><br/>
									P/C Vol = put ÷ call volume of the latest session on the nearest expirations. P/C OI = put ÷ call open interest on every listed expiration (OCC). <span className="text-emerald-400">&lt;0.8</span> = call-heavy. <span className="text-red-400">&gt;1.3</span> = put-heavy.
								</div>
								<div>
									<span className="text-blue-400 font-bold">Opt Flow</span> — <span className="text-white font-semibold">Options Flow</span><br/>
									Volume balance from P/C Vol: Heavy Calls (≤0.5), Call Bias (≤0.8), Balanced, Put Bias (≥1.2), Heavy Puts (≥1.6).
								</div>
								<div>
									<span className="text-blue-400 font-bold">Skew</span> — <span className="text-white font-semibold">25-Delta Skew</span><br/>
									25Δ put IV minus 25Δ call IV in volatility points on the ~30-day expiration. Above +3 = Put Skew (downside hedging is expensive). Below −1 = Call Skew (upside calls are bid).
								</div>
								<div>
									<span className="text-blue-400 font-bold">D/S</span> — <span className="text-white font-semibold">Demand / Supply</span><br/>
									Order flow imbalance. High Demand = buyers dominate. High Supply = sellers dominate.
								</div>
								<div>
									<span className="text-blue-400 font-bold">Unus. ATM · Unus. OTM</span> — <span className="text-white font-semibold">Unusual Activity</span><br/>
									Session volume ÷ open interest for at-the-money (±2%) and out-of-the-money (beyond 5%) strikes. High = volume at or above open interest (new positioning). Medium ≥ 0.4.
									<br/><span className="text-gray-500">All options figures are computed from real chain data; “—” means the ticker has no listed options. They load for the first 160 rows of the view — click any other row to load it.</span>
								</div>
								<div>
									<span className="text-blue-400 font-bold">AI Score</span> — <span className="text-white font-semibold">Composite AI Score</span><br/>
									0-100 score combining momentum, relative strength, volatility, and mean reversion signals.
								</div>
							</div>
						</div>
					</div>
				)}

			</div>
			</TerminalShell>
		</RequirePlan>
	);
}
