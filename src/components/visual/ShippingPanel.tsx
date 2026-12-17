'use client';

import { memo, useEffect, useMemo, useRef } from 'react';
import type { Shipping } from '@/lib/chokepoints';
import { signed, trafficTone } from './types';

// Ship traffic through the main chokepoints: how many ships cross each day and
// how that compares with a year ago and with the norm.

function Trend({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return <span className="text-slate-700">—</span>;
  const w = 120, h = 22;
  const max = Math.max(...values), min = Math.min(...values, 0);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 1 - ((v - min) / span) * (h - 2)).toFixed(1)}`).join(' ');
  return (
    <svg width={w} height={h} className="block" role="img" aria-label="Ships a day, weekly averages over two years">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.25" strokeLinejoin="round" />
    </svg>
  );
}

const TH = 'sticky top-0 z-[2] h-9 border-b border-[#1d232e] bg-[#0d1017] px-2 text-[11px] font-medium text-slate-400 whitespace-nowrap';
const TD = 'h-9 border-b border-[#161b24] px-2 tabular-nums';
const pctTone = (v: number | null) => (v == null ? 'text-slate-600' : v > 0 ? 'text-emerald-400' : v < 0 ? 'text-red-400' : 'text-slate-300');

export function TrafficLegend() {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11.5px] text-slate-300">
      {[-30, -15, 0, 15].map((v) => {
        const t = trafficTone(v);
        return <span key={v} className="flex items-center gap-2"><span className="h-2 w-2 rotate-45" style={{ background: t.color }} />{t.label}</span>;
      })}
    </div>
  );
}

function ShippingPanel({ data, selected, onSelect }: { data: Shipping; selected: string | null; onSelect: (id: string) => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (selected) box.current?.querySelector(`[data-id="${selected}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);
  // Furthest below the norm first.
  const rows = useMemo(() => [...data.chokepoints].sort((a, b) => (a.vsNorm ?? 0) - (b.vsNorm ?? 0)), [data]);

  return (
    <div ref={box}>
      <table className="w-full border-separate border-spacing-0 text-[12px]">
        <thead>
          <tr>
            <th scope="col" className={`${TH} pl-3 text-left sm:pl-4`}>Passage</th>
            <th scope="col" className={`${TH} text-right`} data-tip={'Ships crossing per day,\naverage of the last seven days'}>Ships / day</th>
            <th scope="col" className={`${TH} text-right`} data-tip="Tankers per day, seven-day average">Tankers</th>
            <th scope="col" className={`${TH} text-right`} data-tip="Container ships per day, seven-day average">Containers</th>
            <th scope="col" className={`${TH} text-right`} data-tip="Dry bulk carriers per day, seven-day average">Dry bulk</th>
            <th scope="col" className={`${TH} text-right`} data-tip="Against the same seven days a year earlier">1Y</th>
            <th scope="col" className={`${TH} text-right`} data-tip={`Against the ${data.normPeriod} daily average`}>vs norm</th>
            <th scope="col" className={`${TH} pr-3 text-left sm:pr-4`} data-tip="Weekly averages over two years">2Y</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const tone = trafficTone(c.vsNorm);
            const on = selected === c.id;
            return (
              <tr key={c.id} data-id={c.id} onClick={() => onSelect(c.id)} aria-selected={on} className={`cursor-pointer ${on ? 'bg-[#131a2c]' : 'hover:bg-[#10141d]'}`}>
                <td className={`${TD} pl-3 sm:pl-4 ${on ? 'shadow-[inset_2px_0_0_#818cf8]' : ''}`}>
                  <div className="flex items-baseline gap-2.5">
                    <span className="h-2 w-2 shrink-0 translate-y-[-1px] rotate-45" style={{ background: tone.color }} data-tip={tone.label} />
                    <span className="whitespace-nowrap font-semibold text-slate-100">{c.name}</span>
                    <span className="hidden whitespace-nowrap text-[11px] text-slate-500 lg:inline">{c.connects}</span>
                  </div>
                </td>
                <td className={`${TD} text-right text-[13px] font-semibold text-slate-100`}>{c.ships.toFixed(1)}</td>
                <td className={`${TD} text-right text-slate-300`}>{c.tankers.toFixed(1)}</td>
                <td className={`${TD} text-right text-slate-300`}>{c.containers.toFixed(1)}</td>
                <td className={`${TD} text-right text-slate-300`}>{c.dryBulk.toFixed(1)}</td>
                <td className={`${TD} text-right ${pctTone(c.yoy)}`}>{c.yoy == null ? '—' : `${signed(c.yoy, 0)}%`}</td>
                <td className={`${TD} text-right font-medium`} style={{ color: tone.color }} data-tip={c.norm != null ? `${data.normPeriod} average: ${c.norm.toFixed(1)} ships a day` : undefined}>
                  {c.vsNorm == null ? '—' : `${signed(c.vsNorm, 0)}%`}
                </td>
                <td className={`${TD} pr-3 sm:pr-4`}><Trend values={c.weekly} color={tone.color} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default memo(ShippingPanel);
