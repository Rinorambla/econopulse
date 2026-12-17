'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Metric } from './types';

// A ranked country table. The sorted column is also the one painted on the
// map, so the header doubles as the layer switch.

export interface CountryRow { iso3: string; name: string; [metric: string]: string | number | null }

interface Props {
  rows: CountryRow[];
  metrics: Metric[];
  sortKey: string;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  selected: string | null;
  onSelect: (iso3: string) => void;
}

const TH = 'sticky top-0 z-[2] h-9 border-b border-[#1d232e] bg-[#0d1017] px-2 text-[11px] font-medium whitespace-nowrap';
const TD = 'h-8 border-b border-[#161b24] px-2 tabular-nums';

function CountryTable({ rows, metrics, sortKey, sortDir, onSort, selected, onSelect }: Props) {
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement | null>(null);

  const ranked = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    const val = (r: CountryRow) => (sortKey === 'name' ? r.name : (r[sortKey] as number | null));
    // Rows without a figure sink to the bottom whichever way the column is sorted.
    const sorted = [...rows].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) * dir : (x - y) * dir;
    });
    return sorted.map((r, i) => ({ r, rank: i + 1 }));
  }, [rows, sortKey, sortDir]);

  const q = query.trim().toLowerCase();
  const shown = q ? ranked.filter(({ r }) => r.name.toLowerCase().includes(q) || r.iso3.toLowerCase() === q) : ranked;

  // A country picked on the map is brought into view; a filter that hides it is cleared.
  const queryRef = useRef(query);
  queryRef.current = query;
  useEffect(() => {
    if (!selected) return;
    const find = () => box.current?.querySelector(`[data-id="${selected}"]`);
    const el = find();
    if (el) { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    if (!queryRef.current) return;
    setQuery('');
    const id = setTimeout(() => find()?.scrollIntoView({ block: 'nearest' }), 60);
    return () => clearTimeout(id);
  }, [selected]);

  const mark = (k: string) => sortKey === k && (
    <svg width="7" height="9" viewBox="0 0 7 9" aria-hidden="true" className="shrink-0">
      <path d="M3.5 0.5 6.5 3.5h-6z" fill={sortDir === 'asc' ? '#e2e8f0' : '#3b4558'} />
      <path d="M3.5 8.5 0.5 5.5h6z" fill={sortDir === 'desc' ? '#e2e8f0' : '#3b4558'} />
    </svg>
  );
  const ariaSort = (k: string) => (sortKey === k ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined);

  return (
    <div ref={box}>
      <div className="flex items-center justify-between gap-3 border-b border-[#1d232e] px-3 py-2 sm:px-4">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter country"
          aria-label="Filter by country"
          className="h-7 w-[180px] rounded-[3px] border-x border-y border-[#232a3a] bg-[#141926] px-2 text-[12px] text-slate-200 placeholder-slate-500 focus:border-indigo-500/60 focus:outline-none focus:ring-1 focus:ring-indigo-500/50"
        />
        <span className="text-[12px] tabular-nums text-slate-500"><span className="text-slate-200">{shown.length}</span> of {rows.length}</span>
      </div>
      <table className="w-full border-separate border-spacing-0 text-[12px]">
        <thead>
          <tr>
            <th scope="col" className={`${TH} w-9 pl-3 text-right text-slate-500 sm:pl-4`}>#</th>
            <th scope="col" aria-sort={ariaSort('name')} className={`${TH} text-left`}>
              <button onClick={() => onSort('name')} className={`inline-flex items-center gap-1.5 transition-colors hover:text-white ${sortKey === 'name' ? 'text-slate-100' : 'text-slate-400'}`}>
                Country{mark('name')}
              </button>
            </th>
            {metrics.map((m, i) => (
              <th key={m.key} scope="col" aria-sort={ariaSort(m.key)} className={`${TH} text-right ${i === metrics.length - 1 ? 'pr-3 sm:pr-4' : ''}`}>
                <button
                  onClick={() => onSort(m.key)}
                  data-tip={`${m.tip}\nClick to rank by it and show it on the map`}
                  className={`inline-flex items-center gap-1.5 transition-colors hover:text-white ${sortKey === m.key ? 'text-slate-100' : 'text-slate-400'}`}
                >
                  {m.short}{mark(m.key)}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map(({ r, rank }) => {
            const on = selected === r.iso3;
            return (
              <tr key={r.iso3} data-id={r.iso3} onClick={() => onSelect(r.iso3)} aria-selected={on} className={`cursor-pointer ${on ? 'bg-[#131a2c]' : 'hover:bg-[#10141d]'}`}>
                <td className={`${TD} pl-3 text-right text-[11px] text-slate-600 sm:pl-4 ${on ? 'shadow-[inset_2px_0_0_#818cf8]' : ''}`}>{rank}</td>
                <td className={`${TD} max-w-[190px] truncate font-medium text-slate-100`}>{r.name}</td>
                {metrics.map((m, i) => {
                  const v = r[m.key] as number | null;
                  const active = sortKey === m.key;
                  const tone = v == null ? 'text-slate-700'
                    : m.signedTone ? ((m.invertTone ? -v : v) > 0 ? 'text-emerald-400' : (m.invertTone ? -v : v) < 0 ? 'text-red-400' : 'text-slate-300')
                    : active ? 'text-slate-100' : 'text-slate-400';
                  return (
                    <td key={m.key} className={`${TD} text-right ${tone} ${active ? 'font-medium' : ''} ${i === metrics.length - 1 ? 'pr-3 sm:pr-4' : ''}`}>
                      {v == null ? '—' : m.fmt(v)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {!shown.length && (
            <tr><td colSpan={metrics.length + 2} className="px-4 py-10 text-center text-slate-500">No country matches “{query}”.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export default memo(CountryTable);
