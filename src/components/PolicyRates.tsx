'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

// Central Bank Policy Rates panel: the official rate of each central bank from
// /api/policy-rates, drawn as steps (a rate holds until the next decision).
// The table on the side doubles as the legend: a row adds or removes a line.

interface Country {
  code: string;
  name: string;
  short: string;
  bank: string;
  rateName: string;
  band?: { from: string; half: number };
  asOf: string;
  steps: Array<[string, number]>;
}
interface Payload { asOf: string; start: string; countries: Country[] }

const RANGES = [
  { key: '1Y', years: 1 },
  { key: '3Y', years: 3 },
  { key: '5Y', years: 5 },
  { key: '10Y', years: 10 },
  { key: 'MAX', years: 0 },
] as const;
type RangeKey = (typeof RANGES)[number]['key'];

const DEFAULT_SELECTED = ['US', 'XM', 'GB', 'CA', 'JP'];
const STORE_KEY = 'ep.policyRates.selected';
const MAX_SELECTED = 8;

const COLORS: Record<string, string> = {
  US: '#f1f5f9', XM: '#fb7185', GB: '#fb923c', CA: '#2dd4bf', JP: '#a78bfa', CH: '#facc15',
  AU: '#60a5fa', NZ: '#4ade80', SE: '#38bdf8', NO: '#e879f9', CN: '#f87171', IN: '#fbbf24',
  KR: '#818cf8', BR: '#a3e635', MX: '#f472b6', ZA: '#5eead4', TR: '#94a3b8',
};
const colorOf = (code: string) => COLORS[code] || '#94a3b8';

const DAY_MS = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const fmtFullDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Rate in force on a date; null outside the published span. */
function rateAt(c: Country, iso: string): number | null {
  const s = c.steps;
  if (!s.length || iso < s[0][0] || iso > c.asOf) return null;
  let lo = 0, hi = s.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid][0] <= iso) lo = mid; else hi = mid - 1;
  }
  return s[lo][1];
}

function fmtRate(c: Country, v: number, iso: string): string {
  if (c.band && iso >= c.band.from) return `${(v - c.band.half).toFixed(2)}–${(v + c.band.half).toFixed(2)}%`;
  return `${v.toFixed(2)}%`;
}

function lastMove(c: Country): { bp: number; date: string } | null {
  const n = c.steps.length;
  if (n < 2) return null;
  return { bp: Math.round((c.steps[n - 1][1] - c.steps[n - 2][1]) * 100), date: c.steps[n - 1][0] };
}

function niceStep(span: number): number {
  for (const s of [0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50]) if (span / s <= 6) return s;
  return 100;
}

export default function PolicyRates() {
  const [data, setData] = useState<Payload | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [range, setRange] = useState<RangeKey>('5Y');
  const [selected, setSelected] = useState<string[]>(DEFAULT_SELECTED);
  const [showInfo, setShowInfo] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch('/api/policy-rates', { signal: AbortSignal.timeout(45000) });
        const j = await r.json();
        if (!alive) return;
        if (r.ok && j?.ok && Array.isArray(j.countries) && j.countries.length) { setData(j); setState('ready'); }
        else setState((s) => (s === 'ready' ? s : 'error'));
      } catch { if (alive) setState((s) => (s === 'ready' ? s : 'error')); }
    };
    load();
    const id = setInterval(() => { if (!document.hidden) load(); }, 60 * 60 * 1000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  // The chosen countries are remembered on this device.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (Array.isArray(saved) && saved.length && saved.every((x) => typeof x === 'string')) setSelected(saved.slice(0, MAX_SELECTED));
    } catch { /* keep the default selection */ }
  }, []);

  // A saved selection that matches nothing published falls back to the default.
  useEffect(() => {
    if (!data) return;
    const known = new Set(data.countries.map((c) => c.code));
    if (selected.some((c) => known.has(c))) return;
    const fallback = DEFAULT_SELECTED.filter((c) => known.has(c));
    setSelected(fallback.length ? fallback : data.countries.slice(0, 4).map((c) => c.code));
  }, [data, selected]);

  const toggle = (code: string) => {
    setSelected((cur) => {
      const next = cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code];
      if (!next.length || next.length > MAX_SELECTED) return cur;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  };

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [state]);

  const shown = useMemo(
    () => (data ? data.countries.filter((c) => selected.includes(c.code)) : []),
    [data, selected],
  );

  const chart = useMemo(() => {
    if (!data || !shown.length || size.w < 120 || size.h < 120) return null;
    const endIso = data.asOf;
    const years = RANGES.find((r) => r.key === range)?.years ?? 5;
    let startIso = data.start;
    if (years) {
      const d = new Date(`${endIso}T00:00:00Z`);
      d.setUTCFullYear(d.getUTCFullYear() - years);
      startIso = toIso(d.getTime()) > data.start ? toIso(d.getTime()) : data.start;
    }
    const t0 = toMs(startIso), t1 = toMs(endIso);
    const padL = 42, padR = 30, padT = 10, padB = 22;
    const w = size.w - padL - padR;
    const h = size.h - padT - padB;
    const x = (iso: string) => Math.round(padL + ((toMs(iso) - t0) / (t1 - t0)) * w);

    // Each line: the rate in force at the left edge, then every change after it.
    const raw = shown.map((c) => {
      const from = c.steps[0][0] > startIso ? c.steps[0][0] : startIso;
      const to = c.asOf < endIso ? c.asOf : endIso;
      const first = rateAt(c, from);
      if (first == null || from >= to) return null;
      const pts: Array<[string, number]> = [[from, first]];
      for (const s of c.steps) if (s[0] > from && s[0] <= to) pts.push(s);
      return { c, pts, to };
    }).filter((l): l is { c: Country; pts: Array<[string, number]>; to: string } => l !== null);
    if (!raw.length) return null;

    const vals = raw.flatMap((l) => l.pts.map((p) => p[1]));
    const vMin = Math.min(...vals, 0), vMax = Math.max(...vals);
    const step = niceStep(Math.max(vMax - vMin, 0.5));
    const lo = Math.floor(vMin / step + 1e-9) * step;
    const hi = Math.max(Math.ceil(vMax / step - 1e-9) * step, lo + step);
    // A little air so a line never sits on the frame.
    const pad = (hi - lo) * 0.04;
    const y = (v: number) => Math.round(padT + ((hi + pad - v) / (hi - lo + 2 * pad)) * h);
    const decimals = Number.isInteger(step) ? 0 : Number.isInteger(step * 10) ? 1 : 2;
    const ticks: number[] = [];
    for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(2));

    const lines = raw.map(({ c, pts, to }) => {
      let d = `M${x(pts[0][0])},${y(pts[0][1])}`;
      for (let i = 1; i < pts.length; i++) d += `H${x(pts[i][0])}V${y(pts[i][1])}`;
      d += `H${x(to)}`;
      return { c, d, endX: x(to), endY: y(pts[pts.length - 1][1]), labelY: 0 };
    });
    // Direct labels at the end of each line, nudged apart where rates meet.
    const order = [...lines].sort((a, b) => a.endY - b.endY);
    const GAP = 11;
    order.forEach((l, i) => { l.labelY = i ? Math.max(l.endY, order[i - 1].labelY + GAP) : l.endY; });
    const overflow = order.length ? order[order.length - 1].labelY - (padT + h) : 0;
    if (overflow > 0) {
      for (let i = order.length - 1; i >= 0; i--) {
        const cap = i === order.length - 1 ? padT + h : order[i + 1].labelY - GAP;
        order[i].labelY = Math.min(order[i].labelY, cap);
      }
    }

    // Calendar ticks: the widest spacing that still fits the width.
    const months = (t1 - t0) / (30.44 * DAY_MS);
    const maxLabels = Math.max(2, Math.floor(w / 78));
    const every = [1, 2, 3, 6, 12, 24, 60, 120].find((s) => months / s <= maxLabels) ?? 120;
    const s0 = new Date(t0);
    const xTicks: Array<{ x: number; label: string }> = [];
    for (let m = s0.getUTCFullYear() * 12 + s0.getUTCMonth(); ; m++) {
      const t = Date.UTC(Math.floor(m / 12), m % 12, 1);
      if (t > t1) break;
      if (t < t0 || m % every !== 0) continue;
      const yr = Math.floor(m / 12);
      xTicks.push({ x: x(toIso(t)), label: every >= 12 ? String(yr) : `${MONTHS[m % 12]} ${yr}` });
    }

    return { padL, padT, w, h, x, y, t0, t1, ticks, decimals, lines, xTicks, startIso, endIso };
  }, [data, shown, range, size]);

  const onMove = (clientX: number) => {
    const el = boxRef.current;
    if (!el || !chart) return;
    const rel = Math.max(0, Math.min(1, (clientX - el.getBoundingClientRect().left - chart.padL) / chart.w));
    setHover(toIso(chart.t0 + rel * (chart.t1 - chart.t0)));
  };

  if (state === 'loading') {
    return (
      <div className="p-3 h-full flex flex-col lg:flex-row gap-3">
        <div className="flex-1 min-h-[280px] bg-slate-800/40 rounded animate-pulse" />
        <div className="lg:w-[330px] min-h-[160px] bg-slate-800/30 rounded animate-pulse" />
      </div>
    );
  }
  if (state === 'error' || !data) {
    return <div className="p-6 text-center text-[11px] text-gray-500">Policy rates unavailable right now — they will retry automatically.</div>;
  }

  const hoverRows = hover
    ? shown
        .map((c) => ({ c, v: rateAt(c, hover) }))
        .filter((r): r is { c: Country; v: number } => r.v != null)
        .sort((a, b) => b.v - a.v)
    : [];
  const hoverX = hover && chart ? chart.x(hover) : 0;

  return (
    <div className="p-3 h-full flex flex-col lg:flex-row gap-3 min-w-0">
      {/* Chart side */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            {shown.map((c) => (
              <button
                key={c.code}
                onClick={() => toggle(c.code)}
                title={`${c.bank} · ${c.rateName} — click to hide`}
                className="group inline-flex items-center gap-1.5 text-[11px] text-gray-300 hover:text-white transition-colors"
              >
                <span className="h-[2px] w-4 rounded-full" style={{ background: colorOf(c.code) }} />
                <span className="group-hover:line-through decoration-gray-500">{c.name}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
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
              aria-label="About these rates"
              aria-expanded={showInfo}
              className={`w-5 h-5 rounded-full border text-[10px] font-bold leading-none transition-colors ${showInfo ? 'border-blue-400 text-blue-300' : 'border-slate-600 text-gray-400 hover:text-white hover:border-slate-400'}`}
            >
              i
            </button>
          </div>
        </div>

        {showInfo && (
          <div className="mb-2 rounded-md border border-slate-700 bg-slate-900/70 p-2.5 text-[10.5px] leading-relaxed text-gray-300">
            The official policy rate of each central bank, drawn as steps: a rate holds until the next decision. The United States is the
            midpoint of the Fed funds target range, the Eurozone is the ECB deposit facility rate and China is the one-year loan prime
            rate. Each line ends on its last published observation, so a bank that has not been updated yet stops short of the right
            edge. Sources: Bank for International Settlements (central bank policy rates), European Central Bank. Data to{' '}
            {fmtFullDate(data.asOf)}.
          </div>
        )}

        <div
          ref={boxRef}
          className="relative flex-1 min-h-[280px] select-none touch-pan-y"
          onMouseMove={(e) => onMove(e.clientX)}
          onMouseLeave={() => setHover(null)}
          onTouchStart={(e) => onMove(e.touches[0].clientX)}
          onTouchMove={(e) => onMove(e.touches[0].clientX)}
        >
          {chart && (
            <svg width={size.w} height={size.h} className="block" role="img" aria-label={`Central bank policy rates: ${shown.map((c) => c.name).join(', ')}`}>
              {chart.ticks.map((v) => (
                <g key={v}>
                  <line
                    x1={chart.padL} x2={chart.padL + chart.w} y1={chart.y(v)} y2={chart.y(v)}
                    stroke={v === 0 ? 'rgba(226,232,240,0.45)' : 'rgba(148,163,184,0.10)'}
                  />
                  <text x={chart.padL - 7} y={chart.y(v) + 3} fontSize={10} textAnchor="end" fill="rgba(148,163,184,0.9)">
                    {v.toFixed(chart.decimals)}%
                  </text>
                </g>
              ))}
              {chart.xTicks.map((t, k) => (
                <g key={t.x}>
                  <line x1={t.x} x2={t.x} y1={chart.padT + chart.h} y2={chart.padT + chart.h + 4} stroke="rgba(148,163,184,0.35)" />
                  <text
                    x={t.x}
                    y={size.h - 5}
                    fontSize={10}
                    fill="rgba(148,163,184,0.9)"
                    textAnchor={k === 0 && t.x - chart.padL < 26 ? 'start' : 'middle'}
                  >
                    {t.label}
                  </text>
                </g>
              ))}
              {chart.lines.map((l) => (
                <path key={l.c.code} d={l.d} fill="none" stroke={colorOf(l.c.code)} strokeWidth={2} strokeLinejoin="miter" />
              ))}
              {chart.lines.map((l) => (
                <text key={l.c.code} x={l.endX + 6} y={l.labelY + 3.5} fontSize={10} fontWeight={700} fill={colorOf(l.c.code)}>
                  {l.c.short}
                </text>
              ))}
              {hover && hoverRows.length > 0 && (
                <g>
                  <line x1={hoverX} x2={hoverX} y1={chart.padT} y2={chart.padT + chart.h} stroke="rgba(226,232,240,0.35)" />
                  {hoverRows.map(({ c, v }) => (
                    <circle key={c.code} cx={hoverX} cy={chart.y(v)} r={3.5} fill={colorOf(c.code)} stroke="#0b1120" strokeWidth={1.5} />
                  ))}
                </g>
              )}
            </svg>
          )}
          {chart && hover && hoverRows.length > 0 && (
            <div
              className="pointer-events-none absolute top-1 z-10 rounded border border-slate-600 bg-slate-900/95 px-2 py-1.5 text-[10px] whitespace-nowrap shadow-lg"
              style={hoverX > size.w / 2 ? { right: size.w - hoverX + 10 } : { left: hoverX + 10 }}
            >
              <div className="mb-1 text-gray-400">{fmtFullDate(hover)}</div>
              {hoverRows.map(({ c, v }) => (
                <div key={c.code} className="flex items-center justify-between gap-4 leading-[1.55]">
                  <span className="flex items-center gap-1.5 text-gray-200">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: colorOf(c.code) }} />
                    {c.name}
                  </span>
                  <span className="tabular-nums font-semibold text-white">{fmtRate(c, v, hover)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Every country: current rate and last decision. Rows toggle the lines. */}
      <div className="lg:w-[330px] shrink-0 lg:border-l lg:border-[#1e293b] lg:pl-3">
        <div className="mb-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-x-6 text-[9px] uppercase tracking-wide text-gray-500">
          {[0, 1].map((k) => (
            <div key={k} className={`grid-cols-[1fr_auto_86px] gap-x-3 ${k ? 'hidden sm:grid lg:hidden' : 'grid'}`}>
              <span>Country</span>
              <span className="text-right">Rate</span>
              <span className="text-right">Last move</span>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-x-6">
          {data.countries.map((c) => {
            const on = selected.includes(c.code);
            const move = lastMove(c);
            const latest = c.steps[c.steps.length - 1][1];
            return (
              <button
                key={c.code}
                onClick={() => toggle(c.code)}
                aria-pressed={on}
                title={`${c.bank} · ${c.rateName} · data to ${fmtFullDate(c.asOf)}`}
                className={`grid grid-cols-[1fr_auto_86px] items-center gap-x-3 rounded px-1 -mx-1 py-[3px] text-left text-[11px] transition-colors hover:bg-white/[0.04] ${on ? 'text-white' : 'text-gray-400'}`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-[3px] border"
                    style={{ borderColor: colorOf(c.code), background: on ? colorOf(c.code) : 'transparent' }}
                  />
                  <span className="truncate">{c.name}</span>
                </span>
                <span className="text-right tabular-nums font-semibold">{fmtRate(c, latest, c.asOf)}</span>
                <span className="text-right tabular-nums text-[10px] text-gray-500">
                  {move ? (
                    <>
                      <span className={move.bp > 0 ? 'text-amber-400' : 'text-sky-400'}>{move.bp > 0 ? '+' : '−'}{Math.abs(move.bp)}</span>
                      {' '}
                      {MONTHS[Number(move.date.slice(5, 7)) - 1]} {move.date.slice(2, 4)}
                    </>
                  ) : '—'}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[9px] leading-snug text-gray-500">
          Last move in basis points. Tap a country to add or remove its line (up to {MAX_SELECTED}).
        </p>
      </div>
    </div>
  );
}
