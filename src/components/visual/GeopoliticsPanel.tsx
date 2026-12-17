'use client';

import { memo, useEffect, useRef } from 'react';
import type { Conflict, ConflictLevel } from '@/lib/geopolitics';
import { LABEL, signed, type WorldPayload } from './types';

// Wars, armed conflicts and flashpoints, and the markets that price them.

const LEVELS: Array<{ level: ConflictLevel; title: string }> = [
  { level: 'high', title: 'High intensity' },
  { level: 'medium', title: 'Medium intensity' },
  { level: 'low', title: 'Low intensity' },
];
const STATUS_TONE: Record<Conflict['status'], string> = {
  Escalating: 'text-red-400',
  Ongoing: 'text-slate-300',
  'Fragile ceasefire': 'text-amber-300',
};
const DOT_SIZE: Record<ConflictLevel, string> = { high: 'h-2.5 w-2.5', medium: 'h-2 w-2', low: 'h-1.5 w-1.5' };

function Reading({ label, tip, value, suffix, tone }: { label: string; tip: string; value: number | null; suffix: string; tone?: boolean }) {
  const cls = value == null ? 'text-slate-600' : !tone ? 'text-slate-100' : value > 0 ? 'text-emerald-400' : value < 0 ? 'text-red-400' : 'text-slate-300';
  return (
    <div data-tip={tip} className="min-w-0">
      <div className="truncate text-[10px] text-slate-500">{label}</div>
      <div className={`mt-0.5 text-[14px] font-semibold tabular-nums ${cls}`}>
        {value == null ? '—' : `${tone ? signed(value, 1) : value.toFixed(2)}${suffix}`}
      </div>
    </div>
  );
}

export function RiskMarkets({ markets: m }: { markets: NonNullable<WorldPayload['geopolitics']['markets']> }) {
  return (
    <div className="grid grid-cols-3 gap-x-4 gap-y-3 xl:grid-cols-3">
      <Reading label="VIX" tip="CBOE Volatility Index, latest" value={m.vix} suffix="" />
      <Reading label="Gold · 1M" tip="Gold futures, change over one month" value={m.gold1m} suffix="%" tone />
      <Reading label="Brent · 1M" tip="Brent crude futures, change over one month" value={m.brent1m} suffix="%" tone />
      <Reading label="Defence · 1M" tip={'US aerospace and defence stocks (ITA),\nchange over one month'} value={m.defense1m} suffix="%" tone />
      <Reading label="Dollar · 1M" tip="US dollar index, change over one month" value={m.dollar1m} suffix="%" tone />
    </div>
  );
}

function GeopoliticsPanel({ data, selected, onSelect }: { data: WorldPayload['geopolitics']; selected: string | null; onSelect: (id: string) => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (selected) box.current?.querySelector(`[data-id="${selected}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  // Items sit in a grid; the hairlines between them are the gaps showing the darker backdrop.
  const item = (id: string, body: React.ReactNode) => (
    <li key={id} className="flex bg-[#0b0e14]">
      <button
        data-id={id}
        onClick={() => onSelect(id)}
        aria-pressed={selected === id}
        className={`block w-full px-3 py-3 text-left align-top transition-colors sm:px-4 ${selected === id ? 'bg-[#131a2c] shadow-[inset_2px_0_0_#818cf8]' : 'hover:bg-[#10141d]'}`}
      >
        {body}
      </button>
    </li>
  );
  const GRID = 'grid gap-px border-b border-[#1d232e] bg-[#1a202b] md:grid-cols-2 2xl:grid-cols-3';

  return (
    <div ref={box}>
      {LEVELS.map(({ level, title }) => {
        const rows = data.conflicts.filter((c) => c.level === level);
        if (!rows.length) return null;
        return (
          <section key={level}>
            <h3 className={`${LABEL} sticky top-0 z-[1] flex items-center justify-between border-b border-[#1d232e] bg-[#0d1017] px-3 py-2 sm:px-4`}>
              <span>{title}</span>
              <span>{rows.length}</span>
            </h3>
            <ul className={GRID}>
              {rows.map((c) => item(c.id, (
                <>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={`shrink-0 rounded-full ${DOT_SIZE[level]} ${c.status === 'Fragile ceasefire' ? 'bg-amber-400' : 'bg-red-500'}`} />
                      <span className="truncate text-[13px] font-semibold text-slate-100">{c.name}</span>
                    </span>
                    <span className={`shrink-0 text-[11px] font-medium ${STATUS_TONE[c.status]}`}>{c.status}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{c.type} · since {c.since} · {c.region}</div>
                  <p className="mt-1.5 text-[12px] leading-[1.5] text-slate-300">{c.note}</p>
                  <p className="mt-1 text-[11px] leading-[1.45] text-slate-500"><span className="text-slate-400">Bears on</span> {c.exposure}</p>
                </>
              )))}
            </ul>
          </section>
        );
      })}

      <section>
        <h3 className={`${LABEL} sticky top-0 z-[1] flex items-center justify-between border-b border-[#1d232e] bg-[#0d1017] px-3 py-2 sm:px-4`}>
          <span>Flashpoints · no open hostilities</span>
          <span>{data.flashpoints.length}</span>
        </h3>
        <ul className={GRID}>
          {data.flashpoints.map((f) => item(f.id, (
            <>
              <span className="flex items-center gap-2">
                <svg width="9" height="8" viewBox="0 0 9 8" className="shrink-0" aria-hidden="true"><path d="M4.5 0 9 8H0z" fill="#38bdf8" /></svg>
                <span className="text-[13px] font-semibold text-slate-100">{f.name}</span>
              </span>
              <p className="mt-1.5 text-[12px] leading-[1.5] text-slate-300">{f.note}</p>
              <p className="mt-1 text-[11px] leading-[1.45] text-slate-500"><span className="text-slate-400">Watch</span> {f.watch}</p>
            </>
          )))}
        </ul>
      </section>
    </div>
  );
}

export default memo(GeopoliticsPanel);
