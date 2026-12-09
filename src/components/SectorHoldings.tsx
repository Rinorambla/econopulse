'use client';

// Sector performance with the stocks behind each sector: a row per Select
// Sector SPDR fund, opening to the fund's holdings with their weight and
// return over the chosen period.

import React, { useMemo, useState } from 'react';
import { SP500_SECTOR_FUNDS, type HeatPeriod, type HeatStock } from '@/lib/sp500-shared';

export type SectorPeriod = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'ytd' | 'yearly';

export interface SectorRow {
  sector: string;
  daily: number; weekly: number; monthly: number; quarterly: number; ytd?: number; yearly: number;
}

const STOCK_PERIOD: Record<SectorPeriod, HeatPeriod> = { daily: 'd1', weekly: 'w1', monthly: 'm1', quarterly: 'm3', ytd: 'ytd', yearly: 'y1' };
const PERIOD_LABEL: Record<SectorPeriod, string> = { daily: '1D', weekly: '1W', monthly: '1M', quarterly: '3M', ytd: 'YTD', yearly: '1Y' };
const FUND = new Map(SP500_SECTOR_FUNDS.map((f) => [f.sector, f.etf]));
const TOP = 10;

const fmtPct = (v: number): string => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
const tone = (v: number | null | undefined): string =>
  v == null || !isFinite(v) || v === 0 ? 'text-gray-400' : v > 0 ? 'text-emerald-400' : 'text-red-400';
const fmtDay = (iso: string): string => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

type SortCol = 'weight' | 'return';

function Holdings({ sector, stocks, period, holdingsAsOf, onSelect, onOpenChart }: {
  sector: string; stocks: HeatStock[]; period: SectorPeriod; holdingsAsOf?: string;
  onSelect?: (symbol: string) => void; onOpenChart?: (symbol: string) => void;
}) {
  const [sort, setSort] = useState<{ col: SortCol; desc: boolean }>({ col: 'weight', desc: true });
  const [all, setAll] = useState(false);
  const key = STOCK_PERIOD[period];

  const rows = useMemo(() => {
    const list = stocks.filter((s) => s.sector === sector);
    return list.sort((a, b) => {
      if (sort.col === 'weight') return sort.desc ? b.sectorWeight - a.sectorWeight : a.sectorWeight - b.sectorWeight;
      const ra = a.perf[key], rb = b.perf[key];
      // Stocks without a return for the period (recent listings) go last either way.
      if (ra == null || rb == null) return ra == null ? (rb == null ? 0 : 1) : -1;
      return sort.desc ? rb - ra : ra - rb;
    });
  }, [stocks, sector, sort, key]);

  if (!rows.length) return null;
  const indexWeight = rows.reduce((sum, s) => sum + s.weight, 0);
  const maxWeight = Math.max(...rows.map((s) => s.sectorWeight));
  const shown = all ? rows : rows.slice(0, TOP);
  const header = (col: SortCol, label: string) => (
    <button
      onClick={() => setSort((s) => (s.col === col ? { col, desc: !s.desc } : { col, desc: true }))}
      className={`inline-flex items-center gap-0.5 whitespace-nowrap uppercase tracking-wide hover:text-gray-200 ${sort.col === col ? 'text-gray-200' : ''}`}
      title={`Sort by ${label.toLowerCase()}`}
    >
      {label}
      <span className="w-2 text-[8px]">{sort.col === col ? (sort.desc ? '▼' : '▲') : ''}</span>
    </button>
  );

  return (
    <div className="mb-1.5 ml-4 rounded-md border border-[#1e293b] bg-[#0f172a]/50">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-2 pt-1.5 text-[9px] text-gray-500">
        <span>
          <span className="font-semibold text-gray-300">{rows.length} holdings</span> · {indexWeight.toFixed(1)}% of the S&P 500
        </span>
        <span>Weights in {FUND.get(sector)}{holdingsAsOf ? ` · holdings as of ${fmtDay(holdingsAsOf)}` : ''}</span>
      </div>
      <div className={all ? 'max-h-[300px] overflow-y-auto' : ''}>
        <table className="w-full text-[10px]">
          <thead className="sticky top-0 bg-[#0f172a] text-[8px] text-gray-500">
            <tr>
              <th className="px-2 py-1 text-left font-medium uppercase tracking-wide">Holding</th>
              <th className="px-2 py-1 text-right font-medium">{header('weight', 'Weight')}</th>
              <th className="px-2 py-1 text-right font-medium">{header('return', `${PERIOD_LABEL[period]} return`)}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => {
              const r = s.perf[key];
              return (
                <tr
                  key={s.symbol}
                  className="cursor-pointer border-t border-[#1e293b]/60 hover:bg-white/[0.03]"
                  title={`${s.name}: click for company info, click the ticker for its chart`}
                  onClick={() => onSelect?.(s.symbol)}
                >
                  <td className="w-full max-w-0 px-2 py-1">
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span
                        className="shrink-0 font-semibold text-white hover:underline"
                        onClick={(e) => { e.stopPropagation(); onOpenChart?.(s.symbol); }}
                      >
                        {s.symbol.replace('-', '.')}
                      </span>
                      <span className="truncate text-[9px] uppercase tracking-wide text-gray-500">{s.name}</span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-2 py-1 text-right">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="hidden h-1.5 w-12 overflow-hidden rounded-sm bg-white/[0.04] min-[420px]:block">
                        <span className="block h-full rounded-sm bg-blue-500/60" style={{ width: `${(s.sectorWeight / maxWeight) * 100}%` }} />
                      </span>
                      <span className="w-10 tabular-nums text-gray-200">{s.sectorWeight.toFixed(2)}%</span>
                    </span>
                  </td>
                  <td className={`whitespace-nowrap px-2 py-1 text-right font-semibold tabular-nums ${tone(r)}`}>{r != null ? fmtPct(r) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > TOP && (
        <button onClick={() => setAll((v) => !v)} className="w-full border-t border-[#1e293b] py-1 text-[9px] font-semibold text-blue-300 hover:bg-white/[0.03]">
          {all ? `Show the top ${TOP}` : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

export default function SectorHoldings({ sectors, period, stocks, holdingsAsOf, onSelect, onOpenChart }: {
  sectors: SectorRow[];
  period: SectorPeriod;
  /** S&P 500 constituents; null while they load. */
  stocks: HeatStock[] | null;
  holdingsAsOf?: string;
  onSelect?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const ranked = useMemo(() => [...sectors].sort((a, b) => (b[period] ?? 0) - (a[period] ?? 0)), [sectors, period]);
  const maxAbs = Math.max(1e-9, ...ranked.map((s) => Math.abs(s[period] ?? 0)));

  if (!ranked.length) return <p className="p-3 text-[10px] text-gray-500">Sector returns are not available right now.</p>;

  return (
    <div className="space-y-0.5 p-2">
      {ranked.map((s, i) => {
        const val = s[period] ?? 0;
        const isOpen = open === s.sector;
        return (
          <div key={s.sector}>
            <button
              onClick={() => setOpen(isOpen ? null : s.sector)}
              aria-expanded={isOpen}
              className={`flex h-6 w-full items-center gap-1.5 rounded px-1 text-left transition-colors hover:bg-white/[0.04] ${isOpen ? 'bg-white/[0.04]' : ''}`}
              title={isOpen ? 'Hide the holdings' : `Show the stocks in ${s.sector}`}
            >
              <span className="w-3 text-right text-[8px] text-gray-500">{i + 1}</span>
              <span className="w-[86px] truncate text-[10px] text-gray-200">{s.sector.replace('Consumer ', '')}</span>
              <span className="w-8 text-[8px] font-medium text-gray-500">{FUND.get(s.sector)}</span>
              <span className="h-3 flex-1 overflow-hidden rounded-sm bg-white/[0.02]">
                <span className={`block h-full rounded-sm transition-all ${val >= 0 ? 'bg-emerald-500/50' : 'bg-red-500/50'}`} style={{ width: `${Math.max(2, (Math.abs(val) / maxAbs) * 100)}%` }} />
              </span>
              <span className={`w-12 text-right font-mono text-[10px] tabular-nums ${tone(val)}`}>{fmtPct(val)}</span>
              <svg viewBox="0 0 12 12" className={`h-2.5 w-2.5 shrink-0 text-gray-500 transition-transform ${isOpen ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4.5 2.5L8 6l-3.5 3.5" />
              </svg>
            </button>
            {isOpen && (
              stocks ? (
                <Holdings sector={s.sector} stocks={stocks} period={period} holdingsAsOf={holdingsAsOf} onSelect={onSelect} onOpenChart={onOpenChart} />
              ) : (
                <p className="mb-1.5 ml-4 px-2 py-2 text-[10px] text-gray-500">Loading the holdings…</p>
              )
            )}
          </div>
        );
      })}
    </div>
  );
}
