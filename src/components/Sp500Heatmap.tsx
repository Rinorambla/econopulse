'use client';

// S&P 500 heat map: every constituent as a tile whose area is its weight in the
// index, grouped by sector. Colour shows either the price change over the
// chosen period or how much of the index's move the stock accounts for.
// A sector can be opened to fill the whole map.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HEAT_PERIODS, indexImpact, type HeatPeriod, type HeatStock, type Sp500Heatmap as HeatData } from '@/lib/sp500-shared';

type ColourMode = 'change' | 'impact';
type SizeMode = 'weight' | 'equal';

interface Rect { x: number; y: number; w: number; h: number }
interface Tile extends Rect { stock: HeatStock }
interface SectorBox extends Rect { sector: string; head: number; stocks: HeatStock[] }

// Move (in %) at which a tile reaches full colour, per period.
const SATURATION: Record<HeatPeriod, number> = { d1: 3, w1: 6, m1: 10, m3: 18, m6: 25, ytd: 30, y1: 40 };
const UP = '16,163,113';
const DOWN = '225,58,70';
const GAP = 4;        // px between sectors
const HEAD = 18;      // px of the sector label row
// Sector names for boxes too narrow for the full one: a shorter and a shortest form.
const SHORT_SECTOR: Record<string, [string, string]> = {
  Technology: ['Tech', 'Tech'], Financial: ['Financial', 'Fin.'], Healthcare: ['Health', 'Health'],
  'Consumer Discretionary': ['Cons. Discr.', 'Discr.'], Communication: ['Comm.', 'Comm.'], Industrials: ['Industr.', 'Indus.'],
  'Consumer Staples': ['Staples', 'Stapl.'], Energy: ['Energy', 'Energy'], Utilities: ['Utilities', 'Utils'],
  'Real Estate': ['Real Est.', 'R. Est.'], Materials: ['Materials', 'Matls'],
};

// ── Layout ───────────────────────────────────────────────────────────────────

/** Squarified treemap: rectangles proportional to `weight`, as close to squares as possible. */
function squarify<T>(items: T[], weight: (t: T) => number, rect: Rect): Array<Rect & { item: T }> {
  const list = items.map((item) => ({ item, v: weight(item) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  const out: Array<Rect & { item: T }> = [];
  let { x, y, w, h } = rect;
  let remaining = list.reduce((sum, i) => sum + i.v, 0);
  let i = 0;
  while (i < list.length && w > 0 && h > 0) {
    const side = Math.min(w, h);
    const scale = (w * h) / remaining; // px² per unit of weight
    let sum = 0, min = Infinity, max = 0, best = Infinity, n = 0;
    while (i + n < list.length) {
      const area = list[i + n].v * scale;
      const s = sum + area, mn = Math.min(min, area), mx = Math.max(max, area);
      const worst = Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
      if (n > 0 && worst > best) break;
      sum = s; min = mn; max = mx; best = worst; n++;
    }
    const thick = sum / side;
    let offset = 0;
    for (let k = 0; k < n; k++) {
      const len = (list[i + k].v * scale) / thick;
      out.push(w >= h ? { item: list[i + k].item, x, y: y + offset, w: thick, h: len } : { item: list[i + k].item, x: x + offset, y, w: len, h: thick });
      offset += len;
      remaining -= list[i + k].v;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    i += n;
  }
  return out;
}

function buildLayout(stocks: HeatStock[], W: number, H: number, size: SizeMode, zoom: string | null): { boxes: SectorBox[]; tiles: Tile[] } {
  const sizeOf = (s: HeatStock) => (size === 'equal' ? 1 : s.weight);
  const groups = new Map<string, HeatStock[]>();
  for (const s of stocks) {
    if (zoom && s.sector !== zoom) continue;
    const list = groups.get(s.sector);
    if (list) list.push(s); else groups.set(s.sector, [s]);
  }
  const sectors = Array.from(groups, ([sector, list]) => ({ sector, list, total: list.reduce((sum, s) => sum + sizeOf(s), 0) }));
  const boxes: SectorBox[] = [];
  const tiles: Tile[] = [];
  for (const r of squarify(sectors, (s) => s.total, { x: 0, y: 0, w: W, h: H })) {
    const box = { x: r.x + GAP / 2, y: r.y + GAP / 2, w: Math.max(0, r.w - GAP), h: Math.max(0, r.h - GAP) };
    const head = box.h >= 40 && box.w >= 40 ? HEAD : 0;
    boxes.push({ ...box, sector: r.item.sector, head, stocks: r.item.list });
    for (const t of squarify(r.item.list, sizeOf, { x: box.x, y: box.y + head, w: box.w, h: box.h - head })) {
      tiles.push({ x: t.x, y: t.y, w: t.w, h: t.h, stock: t.item });
    }
  }
  return { boxes, tiles };
}

// ── Formatting ───────────────────────────────────────────────────────────────

function tileColour(v: number | null | undefined, sat: number): string {
  if (v == null || !isFinite(v)) return 'rgba(148,163,184,0.06)';
  const t = Math.max(-1, Math.min(1, v / sat));
  if (Math.abs(t) < 0.03) return 'rgba(148,163,184,0.14)';
  const alpha = (0.16 + 0.74 * Math.pow(Math.abs(t), 0.7)).toFixed(3);
  return `rgba(${t > 0 ? UP : DOWN},${alpha})`;
}

const fmtPct = (v: number): string => `${v > 0 ? '+' : ''}${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2)}%`;

/** Basis points of index move, with more decimals for small figures. */
function fmtBp(bp: number): string {
  const a = Math.abs(bp);
  const text = bp.toFixed(a >= 10 ? 0 : a >= 1 ? 1 : 2);
  const zero = Number(text) === 0;
  return `${bp > 0 && !zero ? '+' : ''}${zero ? '0' : text} bp`;
}

const tone = (v: number | null | undefined): string =>
  v == null || !isFinite(v) || v === 0 ? 'text-gray-400' : v > 0 ? 'text-emerald-400' : 'text-red-400';

const showSymbol = (s: string): string => s.replace('-', '.');

/** Width of a bold ticker in em: wide and narrow letters are counted apart. */
function labelEm(label: string): number {
  let em = 0;
  for (const ch of label) em += ch === 'M' || ch === 'W' ? 0.92 : ch === 'I' || ch === '.' ? 0.36 : 0.7;
  return em;
}

/** Smallest of 1, 2, 5 × 10ⁿ that is not below `v`: a round figure for the legend. */
function niceCeil(v: number): number {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

const fmtDay = (iso: string): string => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

// ── Tiles ────────────────────────────────────────────────────────────────────

const MOVE = 'transition-[left,top,width,height,background-color] duration-300 ease-out motion-reduce:transition-none';

const Tiles = React.memo(function Tiles({ tiles, values, sat, mode, selected }: {
  tiles: Tile[]; values: Map<string, number>; sat: number; mode: ColourMode; selected: string | null;
}) {
  return (
    <>
      {tiles.map((t) => {
        const sym = t.stock.symbol;
        const v = values.get(sym);
        const w = Math.max(0, t.w - 1), h = Math.max(0, t.h - 1);
        const label = showSymbol(sym);
        // The ticker grows with the tile; it is dropped when it cannot be read.
        let fs = Math.min(22, Math.floor(Math.min((w - 4) / labelEm(label), h * 0.5)));
        const text = v == null ? '' : mode === 'impact' ? fmtBp(v) : fmtPct(v);
        const withTicker = fs >= 8;
        // The figure goes under the ticker; the ticker gives up some size to make room for it.
        let valueFs = 0;
        if (text) {
          for (let f = fs; f >= 10; f--) {
            const vf = Math.max(8, Math.min(13, Math.round(f * 0.72)));
            if (h >= f + vf + 7 && w >= text.length * vf * 0.6 + 4) { fs = f; valueFs = vf; break; }
          }
        }
        const withValue = valueFs > 0;
        const withName = withValue && w >= 118 && h >= fs + valueFs + 30;
        return (
          <div
            key={sym}
            data-s={sym}
            className={`absolute flex cursor-pointer select-none flex-col items-center justify-center overflow-hidden rounded-[2px] text-center leading-none hover:z-10 hover:outline hover:outline-1 hover:outline-white/80 ${MOVE} ${selected === sym ? 'z-10 outline outline-2 outline-white' : ''}`}
            style={{ left: t.x, top: t.y, width: w, height: h, background: tileColour(v, sat) }}
          >
            {withTicker && <span className="font-bold text-white" style={{ fontSize: fs }}>{label}</span>}
            {withName && (
              <span className="mt-1 max-w-full truncate px-2 text-[9px] uppercase tracking-wide text-white/55">{t.stock.name}</span>
            )}
            {withValue && <span className="mt-[3px] font-medium tabular-nums text-white/85" style={{ fontSize: valueFs }}>{text}</span>}
          </div>
        );
      })}
    </>
  );
});

// ── Stock card (hover / tap) ─────────────────────────────────────────────────

function StockCard({ stock, period, impacts, pinned, style, onChart, onClose }: {
  stock: HeatStock; period: HeatPeriod; impacts: Map<string, number>; pinned: boolean;
  style: React.CSSProperties; onChart: () => void; onClose: () => void;
}) {
  const change = stock.perf[period];
  const impact = impacts.get(stock.symbol);
  return (
    <div
      className={`absolute z-20 rounded-lg border border-slate-600 bg-[#0b1120]/97 p-2.5 shadow-xl shadow-black/50 backdrop-blur ${pinned ? '' : 'pointer-events-none'}`}
      style={style}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold text-white">{showSymbol(stock.symbol)}</span>
        <span className="text-xs font-semibold tabular-nums text-gray-200">${stock.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
      </div>
      <div className="mt-0.5 flex items-baseline justify-between gap-2 text-[9px] uppercase tracking-wide text-gray-500">
        <span className="truncate">{stock.name}</span>
        <span className="shrink-0">{stock.sector}</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]">
        <div>
          <div className="text-gray-500">Change</div>
          <div className={`font-semibold tabular-nums ${tone(change)}`}>{change != null ? fmtPct(change) : ''}</div>
        </div>
        <div>
          <div className="text-gray-500">Index weight</div>
          <div className="font-semibold tabular-nums text-gray-100">{stock.weight.toFixed(stock.weight < 0.1 ? 3 : 2)}%</div>
        </div>
        <div>
          <div className="text-gray-500">Index impact</div>
          <div className={`font-semibold tabular-nums ${tone(impact)}`}>{impact != null ? fmtBp(impact) : ''}</div>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-7 gap-px">
        {HEAT_PERIODS.map((p) => {
          const v = stock.perf[p.key];
          return (
            <div key={p.key} className={`rounded-[2px] px-0.5 py-1 text-center ${p.key === period ? 'outline outline-1 outline-white/70' : ''}`} style={{ background: tileColour(v, SATURATION[p.key]) }}>
              <div className="text-[8px] leading-none text-white/60">{p.label}</div>
              <div className="mt-1 text-[9px] font-semibold leading-none tabular-nums text-white">{v != null ? `${v > 0 ? '+' : ''}${v.toFixed(Math.abs(v) >= 10 ? 0 : 1)}` : ''}</div>
            </div>
          );
        })}
      </div>
      {pinned && (
        <div className="mt-2 flex gap-1.5">
          <button onClick={onChart} className="flex-1 rounded bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-500">Open chart</button>
          <button onClick={onClose} className="rounded border border-slate-600 px-2 py-1 text-[11px] text-gray-300 hover:text-white">Close</button>
        </div>
      )}
    </div>
  );
}

// ── Component ────────────────────────────────────────────────────────────────

const seg = (active: boolean): string =>
  `rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${active ? 'bg-blue-500 text-white' : 'text-gray-400 hover:bg-slate-800 hover:text-white'}`;
const SEG_WRAP = 'inline-flex gap-0.5 rounded-md border border-slate-800 bg-slate-900/60 p-0.5';

export default function Sp500Heatmap({ data, failed, onRetry, selected, onSelect, onOpenChart }: {
  data: HeatData | null;
  /** The last request failed and there is nothing to show. */
  failed?: boolean;
  onRetry?: () => void;
  /** Stock highlighted elsewhere on the page. */
  selected?: string | null;
  onSelect?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}) {
  const [period, setPeriod] = useState<HeatPeriod>('d1');
  const [mode, setMode] = useState<ColourMode>('change');
  const [size, setSize] = useState<SizeMode>('weight');
  const [zoom, setZoom] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);

  // The map is laid out in real pixels, so labels stay sharp at any width.
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const narrow = width > 0 && width < 560;
  // Portrait on phones, landscape elsewhere.
  const height = width === 0 ? 480 : narrow ? Math.round(Math.max(480, Math.min(700, width * 1.75))) : Math.round(Math.max(420, Math.min(640, width * 0.5)));

  const stocks = useMemo(() => data?.stocks || [], [data]);
  const inView = useMemo(() => (zoom ? stocks.filter((s) => s.sector === zoom) : stocks), [stocks, zoom]);
  const layout = useMemo(() => (width > 0 && stocks.length ? buildLayout(stocks, width, height, size, zoom) : { boxes: [], tiles: [] }), [stocks, width, height, size, zoom]);

  // Share of the index's move, in basis points, for every stock (always on real index weights).
  const impacts = useMemo(() => {
    const out = new Map<string, number>();
    indexImpact(stocks, period).forEach((v, k) => out.set(k, v * 100));
    return out;
  }, [stocks, period]);
  const values = useMemo(() => {
    if (mode === 'impact') return impacts;
    const out = new Map<string, number>();
    for (const s of stocks) { const v = s.perf[period]; if (v != null) out.set(s.symbol, v); }
    return out;
  }, [mode, impacts, stocks, period]);
  // Impact has no natural range: full colour sits where the few biggest movers are.
  const sat = useMemo(() => {
    if (mode === 'change') return SATURATION[period];
    const abs = inView.map((s) => Math.abs(impacts.get(s.symbol) ?? 0)).sort((a, b) => a - b);
    return niceCeil(Math.max(0.2, abs[Math.floor(abs.length * 0.985)] ?? 0));
  }, [mode, period, inView, impacts]);

  // Per sector: cap-weighted return and total impact.
  const sectorStats = useMemo(() => {
    const out = new Map<string, { weight: number; ret: number | null; impact: number }>();
    const acc = new Map<string, { weight: number; start: number; gain: number; impact: number }>();
    for (const s of stocks) {
      const a = acc.get(s.sector) || { weight: 0, start: 0, gain: 0, impact: 0 };
      a.weight += s.weight;
      const r = s.perf[period];
      if (r != null && r > -100) { const w0 = s.weight / (1 + r / 100); a.start += w0; a.gain += w0 * r; }
      a.impact += impacts.get(s.symbol) ?? 0;
      acc.set(s.sector, a);
    }
    acc.forEach((a, k) => out.set(k, { weight: a.weight, ret: a.start > 0 ? a.gain / a.start : null, impact: a.impact }));
    return out;
  }, [stocks, period, impacts]);

  // Headline figures for what is on screen (the whole index or the open sector).
  const summary = useMemo(() => {
    let up = 0, down = 0, weightUp = 0, weightAll = 0, impactSum = 0;
    const ranked: Array<{ symbol: string; v: number }> = [];
    for (const s of inView) {
      const r = s.perf[period];
      if (r == null) continue;
      if (r > 0) { up++; weightUp += s.weight; } else if (r < 0) down++;
      weightAll += s.weight;
      impactSum += impacts.get(s.symbol) ?? 0;
      const v = values.get(s.symbol);
      if (v != null) ranked.push({ symbol: s.symbol, v });
    }
    ranked.sort((a, b) => b.v - a.v);
    const n = Math.min(3, Math.floor(ranked.length / 2));
    return {
      up, down, impactSum,
      weightUp: weightAll > 0 ? (weightUp / weightAll) * 100 : 0,
      best: ranked.slice(0, n).filter((x) => x.v > 0),
      worst: ranked.slice(-n).reverse().filter((x) => x.v < 0),
    };
  }, [inView, period, impacts, values]);

  useEffect(() => {
    if (!zoom && !pinned) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pinned) setPinned(null); else setZoom(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom, pinned]);
  // A pinned card closes when its stock leaves the view.
  useEffect(() => {
    if (pinned && zoom && stocks.find((s) => s.symbol === pinned)?.sector !== zoom) setPinned(null);
  }, [zoom, pinned, stocks]);

  const activeSym = pinned ?? hover;
  const activeTile = activeSym ? layout.tiles.find((t) => t.stock.symbol === activeSym) : undefined;
  const cardStyle = (t: Tile): React.CSSProperties => {
    if (narrow) return t.y + t.h / 2 > height / 2 ? { left: 4, right: 4, top: 4 } : { left: 4, right: 4, bottom: 4 };
    const cw = 256, ch = pinned ? 176 : 142;
    let left = t.x + t.w + 8;
    if (left + cw > width - 4) left = t.x - cw - 8;
    if (left < 4) left = Math.max(4, Math.min(width - cw - 4, t.x + t.w / 2 - cw / 2));
    return { left, top: Math.max(4, Math.min(height - ch - 4, t.y + t.h / 2 - ch / 2)), width: cw };
  };

  const periodMeta = HEAT_PERIODS.find((p) => p.key === period)!;
  const zoomStat = zoom ? sectorStats.get(zoom) : undefined;
  const headline = zoom ? zoomStat?.ret ?? null : data?.index[period] ?? null;
  const indexReturn = data?.index[period] ?? null;
  const fmtValue = (v: number) => (mode === 'impact' ? fmtBp(v) : fmtPct(v));

  return (
    <div className="flex h-full flex-col">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[#1e293b] px-2.5 py-2">
        <div className={SEG_WRAP} role="group" aria-label="Period">
          {HEAT_PERIODS.map((p) => (
            <button key={p.key} onClick={() => setPeriod(p.key)} aria-pressed={period === p.key} className={seg(period === p.key)}>{p.label}</button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[9px] uppercase tracking-wide text-gray-500">Colour</span>
          <div className={SEG_WRAP} role="group" aria-label="Colour">
            <button onClick={() => setMode('change')} aria-pressed={mode === 'change'} className={seg(mode === 'change')} title="Price change of each stock over the period">Change</button>
            <button onClick={() => setMode('impact')} aria-pressed={mode === 'impact'} className={seg(mode === 'impact')} title="How much of the S&P 500's move each stock accounts for">Index impact</button>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[9px] uppercase tracking-wide text-gray-500">Size</span>
          <div className={SEG_WRAP} role="group" aria-label="Tile size">
            <button onClick={() => setSize('weight')} aria-pressed={size === 'weight'} className={seg(size === 'weight')} title="Tile area is the stock's weight in the index">Index weight</button>
            <button onClick={() => setSize('equal')} aria-pressed={size === 'equal'} className={seg(size === 'equal')} title="Every company gets the same area">Equal</button>
          </div>
        </div>
        {zoom && (
          <button onClick={() => setZoom(null)} className="ml-auto rounded-md border border-blue-500/50 bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-200 hover:bg-blue-500/25">
            ← All sectors
          </button>
        )}
      </div>

      {/* Headline */}
      {data && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-2.5 py-2 text-[11px]">
          <div className="flex items-baseline gap-2">
            <span className="font-semibold text-white">{zoom || 'S&P 500'}</span>
            {headline != null && <span className={`text-sm font-bold tabular-nums ${tone(headline)}`}>{fmtPct(headline)}</span>}
            <span className="text-gray-500">{periodMeta.long}</span>
            {zoom && zoomStat && <span className="text-gray-500">· {zoomStat.weight.toFixed(1)}% of the index · {fmtBp(zoomStat.impact)} impact</span>}
          </div>
          <div className="flex items-center gap-2 tabular-nums" title="Stocks rising and falling, and the share of index weight that is rising">
            <span className="text-emerald-400">▲ {summary.up}</span>
            <span className="text-red-400">▼ {summary.down}</span>
            <span className="relative h-1.5 w-16 overflow-hidden rounded-full bg-red-500/50">
              <span className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: `${summary.weightUp}%` }} />
            </span>
            <span className="text-gray-400">{summary.weightUp.toFixed(0)}% of weight rising</span>
          </div>
          {(summary.best.length > 0 || summary.worst.length > 0) && (
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span className="text-[9px] uppercase tracking-wide text-gray-500">{mode === 'impact' ? 'Biggest impact' : 'Biggest moves'}</span>
              {[...summary.best, ...summary.worst].map((x) => (
                <button
                  key={x.symbol}
                  onClick={() => { setPinned(x.symbol); onSelect?.(x.symbol); }}
                  className="rounded border border-slate-700 bg-slate-900/60 px-1.5 py-0.5 font-semibold text-gray-200 hover:border-slate-500"
                >
                  {showSymbol(x.symbol)} <span className={`tabular-nums ${tone(x.v)}`}>{fmtValue(x.v)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Map */}
      <div className="px-1">
        <div
          ref={boxRef}
          className="relative w-full overflow-hidden"
          style={{ height }}
          onPointerMove={(e) => {
            if (e.pointerType !== 'mouse') return;
            const sym = (e.target as Element).closest?.('[data-s]')?.getAttribute('data-s') || null;
            if (sym !== hover) setHover(sym);
          }}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            const sym = (e.target as Element).closest?.('[data-s]')?.getAttribute('data-s') || null;
            if (!sym || sym === pinned) { setPinned(null); return; }
            setPinned(sym);
            onSelect?.(sym);
          }}
        >
          {!data && !failed && (
            <div className="absolute inset-0 flex animate-pulse items-center justify-center rounded bg-slate-800/30 text-[11px] text-gray-500">
              Loading the S&P 500…
            </div>
          )}
          {!data && failed && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[11px] text-gray-400">
              The heat map could not be loaded.
              {onRetry && <button onClick={onRetry} className="rounded bg-blue-600 px-3 py-1 font-semibold text-white hover:bg-blue-500">Retry</button>}
            </div>
          )}
          {layout.boxes.map((b) => {
            if (!b.head) return null;
            const st = sectorStats.get(b.sector);
            const v = mode === 'impact' ? st?.impact : st?.ret;
            // What fits in the label row: the full name with the figure, else a
            // shorter name, and the figure only when there is room for it.
            const valueText = v != null ? fmtValue(v) : '';
            const valueW = valueText ? valueText.length * 6 + 10 : 0;
            const [short, shortest] = SHORT_SECTOR[b.sector] ?? [b.sector, b.sector];
            const fits = (name: string, extra: number) => name.length * 7 + 10 + extra <= b.w;
            const name = fits(b.sector, valueW) ? b.sector
              : fits(short, valueW) ? short
              : fits(b.sector, 0) ? b.sector
              : fits(short, 0) ? short : shortest;
            const showValue = !!valueText && fits(name, valueW);
            const showWeight = showValue && !!st && fits(name, valueW + 52);
            const showArrow = fits(name, (showValue ? valueW : 0) + 12);
            return (
              <button
                key={b.sector}
                onClick={(e) => { e.stopPropagation(); setZoom(zoom ? null : b.sector); }}
                className={`group absolute flex items-center justify-between gap-1 px-1 text-left ${MOVE}`}
                style={{ left: b.x, top: b.y, width: b.w, height: b.head }}
                title={zoom ? 'Back to all sectors' : `Open ${b.sector}`}
              >
                <span className="truncate text-[10px] font-bold uppercase tracking-wider text-gray-300 group-hover:text-white">
                  {name}
                  {showArrow && <span className="ml-1 text-gray-600 group-hover:text-blue-300">{zoom ? '×' : '›'}</span>}
                </span>
                {showValue && (
                  <span className="shrink-0 text-[10px] tabular-nums">
                    {showWeight && st && <span className="mr-1.5 text-gray-500">{st.weight.toFixed(1)}%</span>}
                    <span className={`font-semibold ${tone(v)}`}>{valueText}</span>
                  </span>
                )}
              </button>
            );
          })}
          <Tiles tiles={layout.tiles} values={values} sat={sat} mode={mode} selected={pinned ?? selected ?? null} />
          {activeTile && (
            <StockCard
              stock={activeTile.stock}
              period={period}
              impacts={impacts}
              pinned={pinned === activeTile.stock.symbol}
              style={cardStyle(activeTile)}
              onChart={() => onOpenChart?.(activeTile.stock.symbol)}
              onClose={() => setPinned(null)}
            />
          )}
        </div>
      </div>

      {/* Legend */}
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-[#1e293b] px-2.5 py-2 text-[10px] text-gray-500">
          <div className="min-w-0 space-y-0.5">
            <p>
              {size === 'weight' ? 'Tile area is the weight in the S&P 500.' : 'Every company has the same area.'}{' '}
              {narrow ? 'Tap' : 'Click'} a sector name to open it. Holdings as of {fmtDay(data.holdingsAsOf)} (State Street), prices from the{' '}
              {fmtDay(data.session)} session.
            </p>
            {mode === 'impact' && !zoom && indexReturn != null && (
              <p>
                Impacts add up to {fmtPct(summary.impactSum / 100)}; the index moved {fmtPct(indexReturn)}.
                {Math.abs(summary.impactSum / 100 - indexReturn) > 0.15 && ' The gap comes from changes in constituents and share counts during the period.'}
              </p>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 tabular-nums text-gray-400">
            <span>{mode === 'impact' ? fmtBp(-sat) : `−${sat}%`}</span>
            <span className="h-2 w-28 rounded-sm" style={{ background: `linear-gradient(to right, rgba(${DOWN},0.9), rgba(148,163,184,0.14), rgba(${UP},0.9))` }} />
            <span>{mode === 'impact' ? fmtBp(sat) : `+${sat}%`}</span>
          </div>
        </div>
      )}
    </div>
  );
}
