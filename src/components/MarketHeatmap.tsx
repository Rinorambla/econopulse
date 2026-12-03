'use client';

import { useEffect, useMemo, useState } from 'react';

// Shared heat-map board for market panels (indices, futures, cross-asset).
// Every instrument is a tile coloured by its change over the selected horizon;
// the strip under each tile repeats the colour for all six horizons, so the
// short- and long-term picture is readable at a glance. A matrix view shows the
// same data as an instrument × horizon grid.

export type HeatTF = '1D' | '1W' | '1M' | '3M' | 'YTD' | '1Y';
export const HEAT_TFS: HeatTF[] = ['1D', '1W', '1M', '3M', 'YTD', '1Y'];

export interface HeatRow {
  id: string;
  short: string;
  name: string;
  flag?: string;
  priceText: string;
  /** Change per horizon, in the group's unit. */
  perf: Partial<Record<HeatTF, number | null>>;
  /** A rising value is bad news (volatility, yields): colours are flipped. */
  invert?: boolean;
  /** Overrides the group's colour sensitivity for this row. */
  scale?: number;
}

export interface HeatGroup {
  key: string;
  label: string;
  icon: string;
  rows: HeatRow[];
  /** Colour range relative to equities: 0.3 = saturates on smaller moves (FX), 2.5 = on larger ones (crypto). */
  scale?: number;
  unit?: '%' | 'bp';
}

export interface PerfHorizonsLite {
  last: number;
  d1: number | null;
  w1: number | null;
  m1: number | null;
  m3: number | null;
  ytd: number | null;
  y1: number | null;
}

/** Maps the API horizons onto tile keys; `d1` lets a live quote override the daily change. */
export function horizonsToPerf(h: PerfHorizonsLite | undefined, d1?: number | null): Partial<Record<HeatTF, number | null>> {
  return {
    '1D': d1 != null && isFinite(d1) ? d1 : h?.d1 ?? null,
    '1W': h?.w1 ?? null,
    '1M': h?.m1 ?? null,
    '3M': h?.m3 ?? null,
    'YTD': h?.ytd ?? null,
    '1Y': h?.y1 ?? null,
  };
}

/** A row is shown only when every horizon has a figure — no placeholder cells. */
export const isCompleteRow = (row: HeatRow): boolean =>
  HEAT_TFS.every((h) => { const v = row.perf[h]; return v != null && isFinite(v); });

/**
 * Multi-horizon performance for a list of symbols, refreshed every five minutes.
 * `settled` turns true once the first request has come back (with or without data).
 */
export function usePerfMatrix(symbols: string[]): { matrix: Record<string, PerfHorizonsLite>; settled: boolean } {
  const key = symbols.join(',');
  const [matrix, setMatrix] = useState<Record<string, PerfHorizonsLite>>({});
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const list = key.split(',');
    const load = async () => {
      const chunks: string[][] = [];
      for (let i = 0; i < list.length; i += 80) chunks.push(list.slice(i, i + 80));
      const parts = await Promise.all(chunks.map((c) =>
        fetch(`/api/perf-matrix?symbols=${encodeURIComponent(c.join(','))}`, { signal: AbortSignal.timeout(20000) })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ));
      if (!alive) return;
      const out: Record<string, PerfHorizonsLite> = {};
      for (const p of parts) if (p?.data) Object.assign(out, p.data);
      if (Object.keys(out).length) setMatrix((prev) => ({ ...prev, ...out }));
      setSettled(true);
    };
    load();
    const id = setInterval(() => { if (!document.hidden) load(); }, 5 * 60 * 1000);
    return () => { alive = false; clearInterval(id); };
  }, [key]);
  return { matrix, settled };
}

// Move (in %) at which an equity tile reaches full colour, per horizon.
const SATURATION: Record<HeatTF, number> = { '1D': 2, '1W': 4, '1M': 8, '3M': 14, 'YTD': 25, '1Y': 30 };
// Same idea for yield changes, in basis points.
const BP_SATURATION: Record<HeatTF, number> = { '1D': 10, '1W': 20, '1M': 35, '3M': 60, 'YTD': 100, '1Y': 120 };

const baseSaturation = (group: HeatGroup, tf: HeatTF): number => (group.unit === 'bp' ? BP_SATURATION[tf] : SATURATION[tf]);

function saturation(group: HeatGroup, row: HeatRow, tf: HeatTF): number {
  return baseSaturation(group, tf) * (row.scale ?? group.scale ?? 1);
}

function heatColor(v: number | null | undefined, sat: number, invert = false): string {
  if (v == null || !isFinite(v)) return 'rgba(148,163,184,0.05)';
  const t = Math.max(-1, Math.min(1, v / sat));
  if (Math.abs(t) < 0.02) return 'rgba(148,163,184,0.12)';
  const alpha = (0.12 + 0.7 * Math.pow(Math.abs(t), 0.75)).toFixed(3);
  const good = invert ? t < 0 : t > 0;
  return good ? `rgba(16,163,113,${alpha})` : `rgba(225,58,70,${alpha})`;
}

function fmtChange(v: number | null | undefined, unit: '%' | 'bp' = '%'): string {
  if (v == null || !isFinite(v)) return '—';
  if (unit === 'bp') {
    // Round first so a move below half a basis point reads "0 bp", not "-0 bp".
    const bp = Math.round(v);
    return `${bp > 0 ? '+' : ''}${bp === 0 ? 0 : bp} bp`;
  }
  const sign = v > 0 ? '+' : '';
  return `${sign}${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2)}%`;
}

const textTone = (v: number | null | undefined, invert?: boolean): string => {
  if (v == null || !isFinite(v) || v === 0) return 'text-gray-400';
  return (invert ? v < 0 : v > 0) ? 'text-emerald-400' : 'text-red-400';
};

interface Focus { group: HeatGroup; row: HeatRow }

function Tile({ group, row, tf, onFocus }: { group: HeatGroup; row: HeatRow; tf: HeatTF; onFocus: (f: Focus) => void }) {
  const v = row.perf[tf];
  return (
    <button
      type="button"
      title={row.name}
      onMouseEnter={() => onFocus({ group, row })}
      onFocus={() => onFocus({ group, row })}
      onClick={() => onFocus({ group, row })}
      className="text-left rounded-md border border-white/[0.07] px-1.5 pt-1.5 pb-1 min-h-[58px] transition-[transform,border-color] duration-150 hover:scale-[1.05] hover:border-white/40 focus:outline-none focus-visible:border-white/60"
      style={{ background: heatColor(v, saturation(group, row, tf), row.invert) }}
    >
      <div className="flex items-center gap-1 leading-none">
        {row.flag && <span className="text-[11px]" aria-hidden>{row.flag}</span>}
        <span className="text-[10px] font-bold text-white truncate">{row.short}</span>
      </div>
      <div className="mt-1 text-[13px] font-extrabold tabular-nums leading-none text-white">{fmtChange(v, group.unit)}</div>
      <div className="mt-1 text-[9px] tabular-nums leading-none text-white/60 truncate">{row.priceText}</div>
      <div className="mt-1.5 flex gap-px h-[5px]" aria-hidden>
        {HEAT_TFS.map((h) => (
          <span
            key={h}
            className={`flex-1 rounded-[1px] ${h === tf ? 'outline outline-1 outline-white/80' : ''}`}
            style={{ background: heatColor(row.perf[h], saturation(group, row, h), row.invert) }}
          />
        ))}
      </div>
    </button>
  );
}

function GroupHeader({ group, tf }: { group: HeatGroup; tf: HeatTF }) {
  const vals = group.rows.map((r) => r.perf[tf]).filter((v): v is number => v != null && isFinite(v));
  const up = vals.filter((v) => v > 0).length;
  const down = vals.filter((v) => v < 0).length;
  // Groups whose colour range differs from the legend say so explicitly.
  const ownRange = group.unit === 'bp' || (group.scale != null && group.scale !== 1);
  const full = baseSaturation(group, tf) * (group.scale ?? 1);
  const fullText = `±${+full.toFixed(full < 1 ? 2 : 1)}${group.unit === 'bp' ? ' bp' : '%'}`;
  return (
    <div className="flex items-center justify-between mb-1.5 pb-1 border-b border-[#1e293b]">
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="text-sm" aria-hidden>{group.icon}</span>
        <h4 className="text-[11px] font-bold text-white uppercase tracking-wide truncate">{group.label}</h4>
      </div>
      {vals.length > 0 && (
        <div className="flex items-center gap-1.5 text-[9px] tabular-nums shrink-0">
          {ownRange && <span className="text-gray-600" title="Move at which a tile reaches full colour">full colour {fullText}</span>}
          <span className="text-emerald-400">▲ {up}</span>
          <span className="text-red-400">▼ {down}</span>
        </div>
      )}
    </div>
  );
}

function MatrixTable({ group, tf, onFocus }: { group: HeatGroup; tf: HeatTF; onFocus: (f: Focus) => void }) {
  return (
    <table className="w-full min-w-[500px] border-separate border-spacing-px text-[10px]">
      <thead>
        <tr className="text-[9px] text-gray-500 uppercase">
          <th className="text-left font-semibold px-1 py-0.5">Instrument</th>
          <th className="text-right font-semibold px-1 py-0.5">Last</th>
          {HEAT_TFS.map((h) => (
            <th key={h} className={`font-semibold px-1 py-0.5 w-[13%] ${h === tf ? 'text-white' : ''}`}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {group.rows.map((row) => (
          <tr key={row.id} onMouseEnter={() => onFocus({ group, row })} onClick={() => onFocus({ group, row })}>
            <td className="px-1 py-0.5 max-w-[120px]">
              <div className="flex items-center gap-1 min-w-0">
                {row.flag && <span className="text-[11px]" aria-hidden>{row.flag}</span>}
                <span className="font-semibold text-white truncate">{row.short}</span>
              </div>
            </td>
            <td className="px-1 py-0.5 text-right tabular-nums text-gray-300 whitespace-nowrap">{row.priceText}</td>
            {HEAT_TFS.map((h) => {
              const v = row.perf[h];
              return (
                <td
                  key={h}
                  className="px-1 py-1 text-center tabular-nums font-semibold text-white rounded-[2px] whitespace-nowrap"
                  style={{ background: heatColor(v, saturation(group, row, h), row.invert) }}
                >
                  {fmtChange(v, group.unit)}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function MarketHeatmap({ groups: allGroups, loading, error, columnsClass = 'columns-1 md:columns-2 xl:columns-3' }: {
  groups: HeatGroup[];
  loading?: boolean;
  error?: string | null;
  /** Tailwind multi-column classes for the tile view. */
  columnsClass?: string;
}) {
  const [tf, setTf] = useState<HeatTF>('1D');
  const [view, setView] = useState<'tiles' | 'matrix'>('tiles');
  const [focus, setFocus] = useState<Focus | null>(null);
  // Instruments with a gap in their data are left out rather than shown with
  // placeholder cells; a group with nothing to show is dropped once loading ends.
  const groups = useMemo(
    () => allGroups
      .map((g) => ({ ...g, rows: g.rows.filter(isCompleteRow) }))
      .filter((g) => g.rows.length > 0 || loading),
    [allGroups, loading],
  );
  const sat = SATURATION[tf];
  // Re-resolve the focused row so its numbers stay live while data refreshes.
  const live = focus
    ? (() => {
        const group = groups.find((g) => g.key === focus.group.key);
        const row = group?.rows.find((r) => r.id === focus.row.id);
        return group && row ? { group, row } : null;
      })()
    : null;

  return (
    <div onMouseLeave={() => setFocus(null)}>
      <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
        <div className="inline-flex rounded-md bg-slate-900/60 border border-slate-800 p-0.5 gap-0.5">
          {(['tiles', 'matrix'] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`text-[10px] px-2 py-0.5 rounded font-semibold transition-colors ${view === v ? 'bg-slate-700 text-white' : 'text-gray-400 hover:text-white hover:bg-slate-800'}`}
            >
              {v === 'tiles' ? 'Heat map' : 'All horizons'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {loading && <span className="text-[10px] text-gray-600">loading…</span>}
          {error && <span className="text-[10px] text-red-400">data error</span>}
          {view === 'tiles' && (
            <div className="inline-flex rounded-md bg-slate-900/60 border border-slate-800 p-0.5 gap-0.5">
              {HEAT_TFS.map((t) => (
                <button
                  key={t}
                  onClick={() => setTf(t)}
                  className={`text-[10px] px-2 py-0.5 rounded font-semibold transition-colors ${tf === t ? 'bg-blue-500 text-white' : 'text-gray-400 hover:text-white hover:bg-slate-800'}`}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* How to read it: colour scale + what the strip means */}
      <div className="flex items-center gap-x-4 gap-y-1 flex-wrap mb-2 text-[9px] text-gray-500">
        <div className="flex items-center gap-1.5">
          <span className="tabular-nums">−{sat}%</span>
          <span
            className="h-2 w-28 rounded-sm"
            style={{ background: 'linear-gradient(90deg, rgba(225,58,70,0.82), rgba(225,58,70,0.25), rgba(148,163,184,0.12), rgba(16,163,113,0.25), rgba(16,163,113,0.82))' }}
          />
          <span className="tabular-nums">+{sat}%</span>
          <span className="text-gray-600">{view === 'tiles' ? `change over ${tf}` : 'colour range grows with the horizon'}</span>
        </div>
        {view === 'tiles' && (
          <div className="flex items-center gap-1.5">
            <span className="flex gap-px h-[5px] w-12" aria-hidden>
              {[0.5, 0.3, -0.2, 0.4, 0.7, 0.8].map((x, i) => (
                <span key={i} className="flex-1 rounded-[1px]" style={{ background: heatColor(x, 1) }} />
              ))}
            </span>
            <span>strip = 1D · 1W · 1M · 3M · YTD · 1Y</span>
          </div>
        )}
      </div>

      {/* Readout: full detail of the tile under the pointer */}
      <div className="mb-2 min-h-6 px-2 py-1 sm:py-0 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-0.5 overflow-hidden rounded bg-white/[0.03] border border-[#1e293b] text-[10px] whitespace-nowrap">
        {live ? (
          <>
            <span className="font-semibold text-white">{live.row.flag} {live.row.name}</span>
            <span className="tabular-nums text-gray-300">{live.row.priceText}</span>
            {HEAT_TFS.map((h) => (
              <span key={h} className="tabular-nums">
                <span className="text-gray-500">{h} </span>
                <span className={`font-semibold ${textTone(live.row.perf[h], live.row.invert)}`}>{fmtChange(live.row.perf[h], live.group.unit)}</span>
              </span>
            ))}
          </>
        ) : (
          <span className="text-gray-600 whitespace-normal">Tap or point at a tile to read every horizon for that market.</span>
        )}
      </div>

      {!groups.length ? (
        <div className="py-8 text-center text-[11px] text-gray-500">Market data unavailable right now — retrying automatically.</div>
      ) : view === 'tiles' ? (
        <div className={`${columnsClass} gap-3`}>
          {groups.map((group) => (
            <div key={group.key} className="break-inside-avoid mb-3">
              <GroupHeader group={group} tf={tf} />
              {group.rows.length ? (
                <div className="grid gap-1 grid-cols-[repeat(auto-fill,minmax(84px,1fr))]">
                  {group.rows.map((row) => <Tile key={row.id} group={group} row={row} tf={tf} onFocus={setFocus} />)}
                </div>
              ) : (
                <div className="grid gap-1 grid-cols-[repeat(auto-fill,minmax(84px,1fr))]">
                  {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-[58px] rounded-md bg-slate-800/50 animate-pulse" />)}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="columns-1 xl:columns-2 gap-4">
          {groups.filter((g) => g.rows.length).map((group) => (
            <div key={group.key} className="break-inside-avoid mb-3">
              <GroupHeader group={group} tf={tf} />
              <div className="overflow-x-auto">
                <MatrixTable group={group} tf={tf} onFocus={setFocus} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
