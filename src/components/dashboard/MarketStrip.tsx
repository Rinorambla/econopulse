'use client';

import { memo } from 'react';
import { BIN, BIN_COUNT, BIN_LIMIT, MINUS, binRange, fmtPct, signed, toneOf, type MarketState, type Row } from './model';

// The state of the universe at a glance, computed from the rows on screen:
// breadth, the distribution of today's changes, the extremes and the VIX.
// The distribution doubles as a filter: a bar narrows the table to its range.

export interface Vix { price: number; change: number | null }

const LABEL = 'ep-mono text-[10px] uppercase tracking-[0.14em] text-slate-500';

function Movers({ title, rows, onOpen }: { title: string; rows: Row[]; onOpen: (s: string) => void }) {
  return (
    <div className="min-w-0">
      <div className={LABEL}>{title}</div>
      <ul className="mt-1.5 space-y-[3px]">
        {rows.map((r) => (
          <li key={r.ticker}>
            <button
              onClick={() => onOpen(r.ticker)}
              data-tip={r.name && r.name !== r.ticker ? r.name : undefined}
              className="group flex w-full items-baseline justify-between gap-3 text-left text-[12px]"
            >
              <span className="truncate font-semibold text-slate-200 group-hover:text-white group-hover:underline">{r.ticker}</span>
              <span className={`tabular-nums ${toneOf(r.perf)}`}>{fmtPct(r.perf ?? 0)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MarketStrip({
  state, vix, min, max, onRange, onOpen,
}: {
  state: MarketState;
  vix: Vix | null;
  /** Active change filter, percent (null = open). */
  min: number | null;
  max: number | null;
  onRange: (min: number | null, max: number | null) => void;
  onOpen: (symbol: string) => void;
}) {
  const peak = Math.max(...state.bins, 1);
  const filtering = min != null || max != null;
  const share = (n: number) => `${(n / state.quoted) * 100}%`;
  // Horizontal position of a change on the histogram, as a share of its width.
  const at = (v: number) => `${((Math.max(-BIN_LIMIT, Math.min(BIN_LIMIT, v)) + BIN_LIMIT) / BIN + 1) / BIN_COUNT * 100}%`;

  return (
    <section aria-label="Market state" className="grid grid-cols-2 border-b border-[#1d232e] xl:grid-cols-[minmax(210px,1fr)_minmax(0,2.6fr)_minmax(250px,1.25fr)_minmax(150px,0.7fr)]">
      {/* Breadth */}
      <div className="order-1 px-3 py-3 sm:px-4 xl:order-none">
        <div className={LABEL}>Breadth</div>
        <div className="mt-1.5 flex items-baseline justify-between tabular-nums">
          <span className="text-[22px] font-semibold leading-none text-emerald-400">{state.up}</span>
          <span className="text-[22px] font-semibold leading-none text-red-400">{state.down}</span>
        </div>
        <div className="mt-2 flex h-1.5 gap-px overflow-hidden rounded-[1px]" role="img" aria-label={`${state.up} advancing, ${state.down} declining, ${state.flat} unchanged`}>
          <span className="bg-emerald-400" style={{ width: share(state.up) }} />
          {state.flat > 0 && <span className="bg-slate-600" style={{ width: share(state.flat) }} />}
          <span className="bg-red-400" style={{ width: share(state.down) }} />
        </div>
        <div className="mt-1.5 flex justify-between text-[11px] text-slate-500">
          <span>advancing</span>
          {state.flat > 0 && <span className="hidden sm:inline">{state.flat} unchanged</span>}
          <span>declining</span>
        </div>
      </div>

      {/* Distribution */}
      <div className="order-3 col-span-2 border-t border-[#1d232e] px-3 py-3 sm:px-4 xl:order-none xl:col-span-1 xl:border-l xl:border-t-0">
        <div className="flex items-baseline justify-between gap-3">
          <div className={LABEL}>Change today · {state.quoted} instruments</div>
          <div className="text-[11px] tabular-nums text-slate-500">
            median <span className={toneOf(state.median)}>{fmtPct(state.median)}</span>
            <span className="mx-1.5 text-slate-700">/</span>
            mean <span className={toneOf(state.mean)}>{fmtPct(state.mean)}</span>
          </div>
        </div>
        <div className="relative mt-2">
          <div className="flex h-[52px] items-end gap-px">
            {state.bins.map((n, i) => {
              const r = binRange(i);
              const positive = (r.min ?? -Infinity) >= 0;
              const active = filtering && (r.max ?? Infinity) >= (min ?? -Infinity) && (r.min ?? -Infinity) <= (max ?? Infinity);
              const exact = r.min === min && r.max === max;
              const label = r.min == null ? `below ${MINUS}${BIN_LIMIT}%` : r.max == null ? `+${BIN_LIMIT}% and above` : `${signed(r.min, 1)}% to ${signed(r.min + BIN, 1)}%`;
              return (
                <button
                  key={i}
                  onClick={() => (exact ? onRange(null, null) : onRange(r.min, r.max))}
                  disabled={!n}
                  aria-pressed={exact}
                  aria-label={`${label}: ${n} instrument${n === 1 ? '' : 's'}`}
                  data-tip={`${label}\n${n} instrument${n === 1 ? '' : 's'}${n ? (exact ? ' · click to clear' : ' · click to filter') : ''}`}
                  className="group flex h-full flex-1 items-end enabled:cursor-pointer"
                >
                  <span
                    className={`w-full rounded-t-[1px] transition-opacity ${positive ? 'bg-emerald-400' : 'bg-red-400'} ${filtering && !active ? 'opacity-25' : 'opacity-80'} group-enabled:group-hover:opacity-100`}
                    style={{ height: n ? `${Math.max(4, (n / peak) * 100)}%` : 0 }}
                  />
                </button>
              );
            })}
          </div>
          <div className="pointer-events-none absolute inset-y-0 w-px bg-slate-200/70" style={{ left: at(state.median) }} />
          <div className="relative mt-1 h-3 border-t border-[#1d232e] text-[10px] tabular-nums text-slate-500">
            {[-4, -2, 0, 2, 4].map((v) => (
              <span key={v} className="absolute top-0.5 -translate-x-1/2" style={{ left: at(v) }}>{v === 0 ? '0' : `${signed(v, 0)}%`}</span>
            ))}
          </div>
        </div>
      </div>

      {/* Extremes */}
      <div className="order-4 col-span-2 grid grid-cols-2 gap-x-5 border-t border-[#1d232e] px-3 py-3 sm:px-4 xl:order-none xl:col-span-1 xl:border-l xl:border-t-0">
        <Movers title="Leaders" rows={state.leaders} onOpen={onOpen} />
        <Movers title="Laggards" rows={state.laggards} onOpen={onOpen} />
      </div>

      {/* Volatility and large moves */}
      <div className="order-2 border-l border-[#1d232e] px-3 py-3 sm:px-4 xl:order-none">
        <div className={LABEL}>VIX</div>
        {vix ? (
          <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
            <span className="text-[22px] font-semibold leading-none text-slate-100">{vix.price.toFixed(2)}</span>
            {/* A rising VIX is the adverse direction, so the colours are inverted. */}
            {vix.change != null && <span className={`text-[12px] ${vix.change > 0 ? 'text-red-400' : vix.change < 0 ? 'text-emerald-400' : 'text-slate-400'}`}>{signed(vix.change)}</span>}
          </div>
        ) : (
          <div className="mt-1.5 text-[22px] font-semibold leading-none text-slate-600">—</div>
        )}
        <div className="mt-3 flex gap-4 text-[11px] tabular-nums text-slate-500">
          <span data-tip="Instruments up 2% or more today"><span className="text-emerald-400">{state.strongUp}</span> ≥ +2%</span>
          <span data-tip="Instruments down 2% or more today"><span className="text-red-400">{state.strongDown}</span> ≤ {MINUS}2%</span>
        </div>
      </div>
    </section>
  );
}

export default memo(MarketStrip);
