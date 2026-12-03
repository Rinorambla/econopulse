'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

// Liquidity Conditions panel: the composite index from /api/liquidity-conditions
// drawn over its four regimes (Supportive / Neutral / Tight / Stressed), with
// the current state, its one-month direction and the components behind it.

type Regime = 'Supportive' | 'Neutral' | 'Tight' | 'Stressed';
type Trend = 'Improving' | 'Stable' | 'Deteriorating';
interface Component { key: string; label: string; detail: string; reading: string; score: number; asOf: string }
interface Payload {
  asOf: string;
  value: number;
  regime: Regime;
  trend: Trend;
  change1m: number;
  series: Array<{ date: string; value: number }>;
  components: Component[];
  thresholds: { supportive: number; tight: number; stressed: number };
}

const RANGES = [
  { key: '6M', sessions: 126 },
  { key: '1Y', sessions: 252 },
  { key: '2Y', sessions: 504 },
] as const;
type RangeKey = (typeof RANGES)[number]['key'];

const REGIME_STYLE: Record<Regime, { chip: string; text: string }> = {
  Supportive: { chip: 'bg-emerald-500/15 text-emerald-300', text: 'text-emerald-300' },
  Neutral: { chip: 'bg-slate-500/20 text-slate-200', text: 'text-slate-200' },
  Tight: { chip: 'bg-red-500/15 text-red-300', text: 'text-red-300' },
  Stressed: { chip: 'bg-red-600/30 text-red-200', text: 'text-red-200' },
};
const TREND_STYLE: Record<Trend, string> = {
  Improving: 'text-emerald-400',
  Stable: 'text-slate-400',
  Deteriorating: 'text-red-400',
};

const regimeOf = (v: number, t: Payload['thresholds']): Regime =>
  v >= t.supportive ? 'Supportive' : v > t.tight ? 'Neutral' : v > t.stressed ? 'Tight' : 'Stressed';

const fmtAxisDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const fmtFullDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export default function LiquidityConditions() {
  const [data, setData] = useState<Payload | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [range, setRange] = useState<RangeKey>('1Y');
  const [showInfo, setShowInfo] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch('/api/liquidity-conditions', { signal: AbortSignal.timeout(30000) });
        const j = await r.json();
        if (!alive) return;
        if (r.ok && j?.ok && Array.isArray(j.series) && j.series.length > 1) { setData(j); setState('ready'); }
        else setState((s) => (s === 'ready' ? s : 'error'));
      } catch { if (alive) setState((s) => (s === 'ready' ? s : 'error')); }
    };
    load();
    const id = setInterval(() => { if (!document.hidden) load(); }, 15 * 60 * 1000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [state]);

  const points = useMemo(() => {
    if (!data) return [];
    const n = RANGES.find((r) => r.key === range)?.sessions ?? 252;
    return data.series.slice(-n);
  }, [data, range]);

  const chart = useMemo(() => {
    if (!data || points.length < 2 || size.w < 80 || size.h < 80) return null;
    const t = data.thresholds;
    const padL = 6, padR = 38, padT = 8, padB = 20;
    const w = size.w - padL - padR;
    const h = size.h - padT - padB;
    const vals = points.map((p) => p.value);
    // Always leave room for every regime band, then follow the data.
    const top = Math.max(1.2, Math.max(...vals) + 0.3);
    const bottom = Math.min(-2, Math.min(...vals) - 0.3);
    const x = (i: number) => padL + (i / (points.length - 1)) * w;
    const y = (v: number) => padT + ((top - v) / (top - bottom)) * h;
    const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
    const bands: Array<{ label: Regime; from: number; to: number; fill: string }> = [
      { label: 'Supportive', from: top, to: t.supportive, fill: 'rgba(52,211,153,0.09)' },
      { label: 'Neutral', from: t.supportive, to: t.tight, fill: 'transparent' },
      { label: 'Tight', from: t.tight, to: t.stressed, fill: 'rgba(248,113,113,0.08)' },
      { label: 'Stressed', from: t.stressed, to: bottom, fill: 'rgba(248,113,113,0.17)' },
    ];
    const step = top - bottom > 4 ? 1 : 0.5;
    const ticks: number[] = [];
    for (let v = Math.ceil(bottom / step) * step; v <= top + 1e-9; v += step) ticks.push(+v.toFixed(2));
    const labelCount = Math.max(2, Math.min(5, Math.floor(w / 90)));
    const xLabels = Array.from({ length: labelCount }, (_, k) => Math.round((k / (labelCount - 1)) * (points.length - 1)));
    return { padL, padR, padT, w, h, x, y, path, bands, ticks, xLabels, top, bottom };
  }, [data, points, size]);

  const onMove = (clientX: number) => {
    const el = boxRef.current;
    if (!el || !chart) return;
    const rel = (clientX - el.getBoundingClientRect().left - chart.padL) / chart.w;
    setHover(Math.max(0, Math.min(points.length - 1, Math.round(rel * (points.length - 1)))));
  };

  if (state === 'loading') {
    return (
      <div className="p-3 h-full flex flex-col gap-2">
        <div className="h-6 w-44 bg-slate-800/50 rounded animate-pulse" />
        <div className="flex-1 min-h-[220px] bg-slate-800/40 rounded animate-pulse" />
      </div>
    );
  }
  if (state === 'error' || !data) {
    return <div className="p-6 text-center text-[11px] text-gray-500">Liquidity index unavailable right now — it will retry automatically.</div>;
  }

  const shown = hover != null && points[hover] ? points[hover] : null;
  const maxAbs = Math.max(1.5, ...data.components.map((c) => Math.abs(c.score)));

  return (
    <div className="p-3 h-full flex flex-col min-w-0">
      {/* State + controls */}
      <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`px-2 py-0.5 rounded text-[12px] font-bold ${REGIME_STYLE[data.regime].chip}`}>{data.regime}</span>
          <span className={`text-[12px] font-semibold ${TREND_STYLE[data.trend]}`}>{data.trend}</span>
          <span className="text-[11px] tabular-nums text-gray-400">
            {data.value.toFixed(2)}
            <span className={`ml-1 ${data.change1m > 0 ? 'text-emerald-400' : data.change1m < 0 ? 'text-red-400' : ''}`}>
              ({data.change1m > 0 ? '+' : ''}{data.change1m.toFixed(2)} 1M)
            </span>
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-md bg-slate-900/60 border border-slate-800 p-0.5 gap-0.5">
            {RANGES.map((r) => (
              <button
                key={r.key}
                onClick={() => { setRange(r.key); setHover(null); }}
                className={`text-[10px] px-2 py-0.5 rounded font-semibold transition-colors ${range === r.key ? 'bg-blue-500 text-white' : 'text-gray-400 hover:text-white hover:bg-slate-800'}`}
              >
                {r.key}
              </button>
            ))}
          </div>
          <button
            onClick={() => setShowInfo((v) => !v)}
            aria-label="How the index is built"
            aria-expanded={showInfo}
            className={`w-5 h-5 rounded-full border text-[10px] font-bold leading-none transition-colors ${showInfo ? 'border-blue-400 text-blue-300' : 'border-slate-600 text-gray-400 hover:text-white hover:border-slate-400'}`}
          >
            i
          </button>
        </div>
      </div>

      {showInfo && (
        <div className="mb-2 rounded-md border border-slate-700 bg-slate-900/70 p-2.5 text-[10.5px] leading-relaxed text-gray-300">
          The index averages seven measures of dollar liquidity: Fed net liquidity (balance sheet minus the Treasury account and reverse
          repo), high-yield credit spreads, the Chicago Fed financial conditions index, real yields, equity volatility (VIX), rates
          volatility (MOVE) and the dollar. Each is expressed in standard deviations from its own three-year average and signed so that
          higher means easier conditions. Above {data.thresholds.supportive} is Supportive, below {data.thresholds.tight} Tight, below{' '}
          {data.thresholds.stressed} Stressed. The direction compares today with 21 sessions ago. Sources: Federal Reserve (FRED), ICE BofA,
          Chicago Fed, CBOE, ICE. Data to {fmtFullDate(data.asOf)}.
        </div>
      )}

      {/* Chart */}
      <div
        ref={boxRef}
        className="relative flex-1 min-h-[210px] select-none touch-pan-y"
        onMouseMove={(e) => onMove(e.clientX)}
        onMouseLeave={() => setHover(null)}
        onTouchStart={(e) => onMove(e.touches[0].clientX)}
        onTouchMove={(e) => onMove(e.touches[0].clientX)}
      >
        {chart && (
          <svg width={size.w} height={size.h} className="block" role="img" aria-label={`Liquidity conditions: ${data.regime}, ${data.trend.toLowerCase()}`}>
            {chart.bands.map((b) => {
              const y0 = chart.y(b.from), y1 = chart.y(b.to);
              return (
                <g key={b.label}>
                  <rect x={chart.padL} y={y0} width={chart.w} height={Math.max(0, y1 - y0)} fill={b.fill} />
                  {y1 - y0 > 16 && (
                    <text x={chart.padL + 6} y={y0 + 13} fontSize={10} fill="rgba(203,213,225,0.75)">{b.label}</text>
                  )}
                </g>
              );
            })}
            {chart.ticks.map((v) => (
              <g key={v}>
                <line x1={chart.padL} x2={chart.padL + chart.w} y1={chart.y(v)} y2={chart.y(v)} stroke="rgba(148,163,184,0.10)" />
                <text x={chart.padL + chart.w + 6} y={chart.y(v) + 3} fontSize={10} fill="rgba(148,163,184,0.9)">{v.toFixed(1)}</text>
              </g>
            ))}
            <line x1={chart.padL} x2={chart.padL + chart.w} y1={chart.y(0)} y2={chart.y(0)} stroke="rgba(226,232,240,0.8)" strokeDasharray="5 5" />
            <path d={chart.path} fill="none" stroke="#6cb4e4" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {chart.xLabels.map((i, k) => (
              <text
                key={i}
                x={chart.x(i)}
                y={size.h - 5}
                fontSize={10}
                fill="rgba(148,163,184,0.9)"
                textAnchor={k === 0 ? 'start' : k === chart.xLabels.length - 1 ? 'end' : 'middle'}
              >
                {fmtAxisDate(points[i].date)}
              </text>
            ))}
            {shown && hover != null && (
              <g>
                <line x1={chart.x(hover)} x2={chart.x(hover)} y1={chart.padT} y2={chart.padT + chart.h} stroke="rgba(226,232,240,0.35)" />
                <circle cx={chart.x(hover)} cy={chart.y(shown.value)} r={3.5} fill="#6cb4e4" stroke="#0b1120" strokeWidth={1.5} />
              </g>
            )}
          </svg>
        )}
        {chart && shown && hover != null && (
          <div
            className="pointer-events-none absolute top-1 z-10 rounded border border-slate-600 bg-slate-900/95 px-2 py-1 text-[10px] whitespace-nowrap shadow-lg"
            style={chart.x(hover) > size.w / 2 ? { right: size.w - chart.x(hover) + 8 } : { left: chart.x(hover) + 8 }}
          >
            <div className="text-gray-400">{fmtFullDate(shown.date)}</div>
            <div className="tabular-nums font-semibold text-white">
              {shown.value.toFixed(2)} <span className={REGIME_STYLE[regimeOf(shown.value, data.thresholds)].text}>{regimeOf(shown.value, data.thresholds)}</span>
            </div>
          </div>
        )}
      </div>

      {/* What is driving it */}
      <div className="mt-2 pt-2 border-t border-[#1e293b]">
        <div className="mb-1 flex items-center justify-between text-[9px] uppercase tracking-wide text-gray-500">
          <span>Drivers · tighter ← → easier</span>
          <span>latest reading</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-x-4 gap-y-1">
          {data.components.map((c) => {
            const pct = (Math.abs(c.score) / maxAbs) * 50;
            return (
              <div key={c.key} className="flex items-center gap-2 text-[10px] min-w-0" title={`${c.detail} · data to ${c.asOf}`}>
                <span className="w-[104px] shrink-0 truncate text-gray-300">{c.label}</span>
                <span className="relative h-2 flex-1 rounded-sm bg-white/[0.04]">
                  <span className="absolute inset-y-0 left-1/2 w-px bg-slate-600" />
                  <span
                    className={`absolute inset-y-0 rounded-sm ${c.score >= 0 ? 'bg-emerald-500/70' : 'bg-red-500/70'}`}
                    style={c.score >= 0 ? { left: '50%', width: `${pct}%` } : { right: '50%', width: `${pct}%` }}
                  />
                </span>
                <span className="w-[52px] shrink-0 text-right tabular-nums text-gray-400">{c.reading}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
