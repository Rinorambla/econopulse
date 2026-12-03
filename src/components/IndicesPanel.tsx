'use client';

import { useEffect, useMemo, useState } from 'react';
import MarketHeatmap, { horizonsToPerf, usePerfMatrix, type HeatGroup } from '@/components/MarketHeatmap';

interface IndexQuote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
}

interface IndexMeta {
  symbol: string;
  short: string;
  name: string;
  flag: string;
  /** Used when the index itself has no complete data; shown under its own name. */
  fallback?: { symbol: string; short: string; name: string };
}

interface RegionGroup {
  key: string;
  label: string;
  icon: string;
  items: IndexMeta[];
}

const REGIONS: RegionGroup[] = [
  {
    key: 'major',
    label: 'Majors',
    icon: '⭐',
    items: [
      { symbol: '^GSPC', short: 'SPX',  name: 'S&P 500',       flag: '🇺🇸' },
      { symbol: '^NDX',  short: 'NDX',  name: 'Nasdaq 100',    flag: '🇺🇸' },
      { symbol: '^DJI',  short: 'DJIA', name: 'Dow Jones',     flag: '🇺🇸' },
      { symbol: '^RUT',  short: 'RUT',  name: 'Russell 2000',  flag: '🇺🇸' },
      { symbol: '^VIX',  short: 'VIX',  name: 'CBOE Volatility', flag: '⚡' },
      { symbol: 'DX-Y.NYB', short: 'DXY', name: 'Dollar Index', flag: '💵' },
    ],
  },
  {
    key: 'futures',
    label: 'Index Futures',
    icon: '📈',
    items: [
      { symbol: 'ES=F',  short: 'ES',   name: 'S&P 500 Fut',    flag: '🇺🇸' },
      { symbol: 'NQ=F',  short: 'NQ',   name: 'Nasdaq 100 Fut', flag: '🇺🇸' },
      { symbol: 'YM=F',  short: 'YM',   name: 'Dow Fut',        flag: '🇺🇸' },
      { symbol: 'RTY=F', short: 'RTY',  name: 'Russell Fut',    flag: '🇺🇸' },
      { symbol: 'NKD=F', short: 'NKD',  name: 'Nikkei 225 Fut', flag: '🇯🇵' },
      { symbol: 'GC=F',  short: 'GOLD', name: 'Gold Fut',       flag: '🥇' },
      { symbol: 'CL=F',  short: 'WTI',  name: 'Crude Oil Fut',  flag: '🛢️' },
    ],
  },
  {
    key: 'americas',
    label: 'Americas',
    icon: '🌎',
    items: [
      { symbol: '^GSPTSE', short: 'TSX',  name: 'S&P/TSX (Canada)', flag: '🇨🇦' },
      { symbol: '^BVSP',   short: 'IBOV', name: 'Bovespa (Brazil)', flag: '🇧🇷' },
      { symbol: '^MXX',    short: 'IPC',  name: 'IPC (Mexico)',     flag: '🇲🇽' },
      { symbol: 'ARGT',    short: 'ARGT', name: 'Argentina (ETF)',  flag: '🇦🇷' },
      { symbol: 'ECH',     short: 'ECH',  name: 'Chile (ETF)',      flag: '🇨🇱' },
    ],
  },
  {
    key: 'europe',
    label: 'Europe',
    icon: '🇪🇺',
    items: [
      { symbol: '^FTSE',      short: 'FTSE', name: 'FTSE 100',      flag: '🇬🇧' },
      { symbol: '^GDAXI',     short: 'DAX',  name: 'DAX 40',        flag: '🇩🇪' },
      { symbol: '^FCHI',      short: 'CAC',  name: 'CAC 40',        flag: '🇫🇷' },
      { symbol: 'FTSEMIB.MI', short: 'MIB',  name: 'FTSE MIB',      flag: '🇮🇹', fallback: { symbol: 'EWI', short: 'EWI', name: 'Italy (ETF)' } },
      { symbol: '^STOXX50E',  short: 'SX5E', name: 'Euro Stoxx 50', flag: '🇪🇺' },
      { symbol: '^IBEX',      short: 'IBEX', name: 'IBEX 35',       flag: '🇪🇸' },
      { symbol: '^AEX',       short: 'AEX',  name: 'AEX (Netherlands)', flag: '🇳🇱' },
      { symbol: '^SSMI',      short: 'SMI',  name: 'SMI (Switzerland)', flag: '🇨🇭' },
      { symbol: '^OMX',       short: 'OMX',  name: 'OMX 30 (Sweden)', flag: '🇸🇪' },
    ],
  },
  {
    key: 'asia',
    label: 'Asia/Pacific',
    icon: '🌏',
    items: [
      { symbol: '^N225',     short: 'N225',   name: 'Nikkei 225', flag: '🇯🇵' },
      { symbol: '^HSI',      short: 'HSI',    name: 'Hang Seng',  flag: '🇭🇰', fallback: { symbol: 'EWH', short: 'EWH', name: 'Hong Kong (ETF)' } },
      { symbol: '000001.SS', short: 'SSE',    name: 'Shanghai',   flag: '🇨🇳', fallback: { symbol: '^SSEC', short: 'SSE', name: 'Shanghai' } },
      { symbol: '^AXJO',     short: 'ASX',    name: 'ASX 200',    flag: '🇦🇺' },
      { symbol: '^KS11',     short: 'KOSPI',  name: 'KOSPI',      flag: '🇰🇷' },
      { symbol: '^BSESN',    short: 'SENSEX', name: 'BSE Sensex', flag: '🇮🇳' },
      { symbol: '^NSEI',     short: 'NIFTY',  name: 'Nifty 50',   flag: '🇮🇳' },
      { symbol: '^TWII',     short: 'TAIEX',  name: 'Taiwan Weighted', flag: '🇹🇼' },
      { symbol: '^STI',      short: 'STI',    name: 'Straits Times', flag: '🇸🇬' },
      { symbol: '^JKSE',     short: 'JCI',    name: 'Jakarta Comp.', flag: '🇮🇩' },
    ],
  },
  {
    key: 'mea',
    label: 'Middle East & Africa',
    icon: '🌍',
    items: [
      { symbol: '^TA125.TA', short: 'TA-125', name: 'Tel Aviv 125',      flag: '🇮🇱', fallback: { symbol: 'EIS', short: 'EIS', name: 'Israel (ETF)' } },
      { symbol: '^TASI.SR',  short: 'TASI',   name: 'Tadawul (Saudi)',   flag: '🇸🇦', fallback: { symbol: 'KSA', short: 'KSA', name: 'Saudi Arabia (ETF)' } },
      { symbol: 'XU100.IS',  short: 'BIST',   name: 'BIST 100 (Turkey)', flag: '🇹🇷', fallback: { symbol: 'TUR', short: 'TUR', name: 'Turkey (ETF)' } },
      { symbol: 'QAT',       short: 'QAT',    name: 'Qatar (ETF)',       flag: '🇶🇦' },
      { symbol: 'UAE',       short: 'UAE',    name: 'UAE (ETF)',         flag: '🇦🇪' },
      { symbol: '^J203.JO',  short: 'JSE',    name: 'JSE All Share (South Africa)', flag: '🇿🇦', fallback: { symbol: 'EZA', short: 'EZA', name: 'South Africa (ETF)' } },
      { symbol: 'AFK',       short: 'AFK',    name: 'Africa (ETF)',      flag: '🌍' },
    ],
  },
];

function fmtPrice(p: number) {
  if (!isFinite(p)) return '—';
  if (p >= 1000) return p.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return p.toFixed(2);
}

// ── Government bonds · world 10Y yields (intraday via /api/world-bonds) ──────
const BOND_SERIES: { id: string; short: string; name: string; flag: string }[] = [
  { id: 'US2Y', short: 'US 2Y', name: 'US Treasury', flag: '🇺🇸' },
  { id: 'US10Y', short: 'US 10Y', name: 'US Treasury', flag: '🇺🇸' },
  { id: 'US30Y', short: 'US 30Y', name: 'US Treasury', flag: '🇺🇸' },
  { id: 'DE10Y', short: 'DE 10Y', name: 'Bund', flag: '🇩🇪' },
  { id: 'IT10Y', short: 'IT 10Y', name: 'BTP', flag: '🇮🇹' },
  { id: 'FR10Y', short: 'FR 10Y', name: 'OAT', flag: '🇫🇷' },
  { id: 'ES10Y', short: 'ES 10Y', name: 'Bonos', flag: '🇪🇸' },
  { id: 'GB10Y', short: 'UK 10Y', name: 'Gilt', flag: '🇬🇧' },
  { id: 'CH10Y', short: 'CH 10Y', name: 'Confederation', flag: '🇨🇭' },
  { id: 'JP10Y', short: 'JP 10Y', name: 'JGB', flag: '🇯🇵' },
  { id: 'CA10Y', short: 'CA 10Y', name: 'Canada', flag: '🇨🇦' },
  { id: 'AU10Y', short: 'AU 10Y', name: 'Australia', flag: '🇦🇺' },
];

type BondHorizons = { w1: number | null; m1: number | null; m3: number | null; ytd: number | null; y1: number | null };
interface BondQuote { yield: number; deltaBp: number | null; horizons?: BondHorizons }

// Volatility gauges fall when markets calm down, so their colours are flipped;
// they also move several times more than an index, hence the wider range.
const ROW_TUNING: Record<string, { invert?: boolean; scale?: number }> = {
  VIX: { invert: true, scale: 4 },
  DXY: { scale: 0.3 },
};

export default function IndicesPanel() {
  const [quotes, setQuotes] = useState<Record<string, IndexQuote>>({});
  const [bonds, setBonds] = useState<Record<string, BondQuote>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const allSymbols = useMemo(() => {
    const s: string[] = [];
    REGIONS.forEach(r => r.items.forEach(i => {
      s.push(i.symbol);
      if (i.fallback) s.push(i.fallback.symbol);
    }));
    return Array.from(new Set(s));
  }, []);
  const { matrix, settled } = usePerfMatrix(allSymbols);

  useEffect(() => {
    const ctrl = new AbortController();
    const load = async () => {
      try {
        setLoading(true);
        const res = await fetch(`/api/yahoo-unified?symbols=${encodeURIComponent(allSymbols.join(','))}`, { cache: 'no-store', signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.ok && Array.isArray(json.data)) {
          const map: Record<string, IndexQuote> = {};
          json.data.forEach((q: any) => {
            if (q?.symbol) map[String(q.symbol).toUpperCase()] = {
              symbol: q.symbol,
              name: q.name,
              price: Number(q.price),
              change: Number(q.change),
              changePercent: Number(q.changePercent),
            };
          });
          setQuotes(map);
          setErr(null);
        } else {
          throw new Error(json.error || 'Bad payload');
        }
      } catch (e: any) {
        if (e.name !== 'AbortError') setErr(e.message || 'Error');
      } finally {
        setLoading(false);
      }
    };
    load();
    const id = setInterval(load, 60_000);
    return () => { ctrl.abort(); clearInterval(id); };
  }, [allSymbols]);

  // Government bond yields (intraday via /api/world-bonds)
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch('/api/world-bonds', { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        if (!r.ok) return;
        const j = await r.json();
        const list: Array<BondQuote & { id: string }> = Array.isArray(j?.quotes) ? j.quotes : [];
        if (!alive || !list.length) return;
        setBonds(prev => {
          const map = { ...prev };
          for (const q of list) map[q.id] = { yield: q.yield, deltaBp: q.deltaBp, horizons: q.horizons };
          return map;
        });
      } catch { /* keep previous values */ }
    };
    load();
    const id = setInterval(() => { if (!document.hidden) load(); }, 2 * 60 * 1000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const groups = useMemo<HeatGroup[]>(() => {
    const regions: HeatGroup[] = REGIONS.map(region => ({
      key: region.key,
      label: region.label,
      icon: region.icon,
      rows: region.items.map(meta => {
        // Quote and history always come from the same instrument: the index
        // when it has both, otherwise its stand-in (shown under its own name).
        const pick = (symbol: string) => {
          const q = quotes[symbol.toUpperCase()];
          const h = matrix[symbol.toUpperCase()];
          return q && isFinite(q.price) && q.price > 0 && h ? { q, h } : null;
        };
        const main = pick(meta.symbol);
        const alt = !main && meta.fallback ? pick(meta.fallback.symbol) : null;
        const src = main || alt;
        const label = alt && meta.fallback ? meta.fallback : meta;
        return {
          id: meta.symbol,
          short: label.short,
          name: label.name,
          flag: meta.flag,
          priceText: src ? fmtPrice(src.q.price) : '',
          perf: src ? horizonsToPerf(src.h, isFinite(src.q.changePercent) ? src.q.changePercent : null) : {},
          ...ROW_TUNING[meta.short],
        };
      }),
    }));
    const bondGroup: HeatGroup = {
      key: 'govt-bonds',
      label: 'Govt Bonds · Yields',
      icon: '🏛️',
      unit: 'bp',
      rows: BOND_SERIES.map(b => {
        const r = bonds[b.id];
        return {
          id: b.id,
          short: b.short,
          name: `${b.name} ${b.short}`,
          flag: b.flag,
          priceText: r ? `${r.yield.toFixed(2)}%` : '',
          // Yield change in basis points over each horizon.
          perf: {
            '1D': r?.deltaBp ?? null,
            '1W': r?.horizons?.w1 ?? null,
            '1M': r?.horizons?.m1 ?? null,
            '3M': r?.horizons?.m3 ?? null,
            'YTD': r?.horizons?.ytd ?? null,
            '1Y': r?.horizons?.y1 ?? null,
          },
          invert: true, // a rising yield means falling bond prices
        };
      }),
    };
    return [...regions, bondGroup];
  }, [quotes, matrix, bonds]);

  const btpBund = bonds.IT10Y && bonds.DE10Y ? (bonds.IT10Y.yield - bonds.DE10Y.yield) * 100 : null;
  const us2s10s = bonds.US10Y && bonds.US2Y ? (bonds.US10Y.yield - bonds.US2Y.yield) * 100 : null;

  // Tiles wait for both feeds (quotes and history) so none appears half-filled.
  const pending = !settled || (loading && !Object.keys(quotes).length);

  return (
    <div className="p-3">
      <MarketHeatmap groups={groups} loading={pending} error={err} />
      {(btpBund != null || us2s10s != null) && (
        <div className="mt-1 pt-2 border-t border-[#1e293b] flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px]">
          {btpBund != null && (
            <span>
              <span className="text-gray-500 uppercase tracking-wide">BTP–Bund </span>
              <span className="text-gray-200 tabular-nums font-semibold">{btpBund.toFixed(0)} bp</span>
            </span>
          )}
          {us2s10s != null && (
            <span>
              <span className="text-gray-500 uppercase tracking-wide">US 2s10s </span>
              <span className={`tabular-nums font-semibold ${us2s10s < 0 ? 'text-red-400' : 'text-gray-200'}`}>{us2s10s > 0 ? '+' : ''}{us2s10s.toFixed(0)} bp</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
