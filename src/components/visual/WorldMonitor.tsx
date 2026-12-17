'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { mono } from '@/app/fonts';
import { useTips } from '@/components/ui/Tips';
import WorldMap, { type CountryLayer } from './WorldMap';
import GeopoliticsPanel, { RiskMarkets } from './GeopoliticsPanel';
import ShippingPanel, { TrafficLegend } from './ShippingPanel';
import CountryTable, { type CountryRow } from './CountryTable';
import { DEBT_METRICS, LABEL, MINUS, POPULATION_METRICS, fmtDate, signed, type Metric, type Tab, type WorldPayload } from './types';

// Visual AI: one map, four views. Geopolitics and shipping are points on the
// map; debt and population are country layers. The summary beside the map
// says what is drawn and where it comes from, the panel below holds the
// figures, and a click on the map or on a row selects the same item.

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'geopolitics', label: 'Geopolitics' },
  { key: 'shipping', label: 'Shipping' },
  { key: 'debt', label: 'Government debt' },
  { key: 'population', label: 'Population' },
];
const REFRESH_MS = 15 * 60 * 1000;
const NOTE = 'text-[11px] leading-[1.5] text-slate-500';

interface Sort { key: string; dir: 'asc' | 'desc' }

function Unavailable({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <p className="text-[13px] font-medium text-slate-200">{what} not available right now</p>
      <p className="max-w-xs text-[12px] leading-relaxed text-slate-500">The source did not answer. The page tries again on its own; you can also ask now.</p>
      <button onClick={onRetry} className="inline-flex h-8 items-center rounded-[3px] bg-slate-100 px-3.5 text-[12px] font-medium text-[#0b0e14] transition-colors hover:bg-white">Try again</button>
    </div>
  );
}

// The colour scale of the country layer, with the clipped ends marked.
function ScaleLegend({ layer }: { layer: CountryLayer }) {
  const m = layer.metric;
  const z = (v: number) => (m.log ? Math.log10(v) : v);
  const pos = (v: number) => ((z(v) - z(m.zmin)) / (z(m.zmax) - z(m.zmin))) * 100;
  const values = layer.rows.map((r) => r.value).filter((v): v is number => v != null);
  const above = values.some((v) => v > m.zmax);
  const below = values.some((v) => v < m.zmin);
  const last = m.ticks.length - 1;
  return (
    <div>
      <div className={LABEL}>On the map</div>
      <div className="mt-1.5 text-[11.5px] leading-[1.4] text-slate-300">{m.label}</div>
      <div className="mt-2.5 h-2 rounded-[1px]" style={{ background: `linear-gradient(to right, ${m.scale.map(([p, c]) => `${c} ${p * 100}%`).join(', ')})` }} />
      <div className="relative mt-1 h-4 text-[10px] tabular-nums text-slate-500">
        {m.ticks.map((v, i) => (
          <span
            key={v}
            className={`absolute top-0 whitespace-nowrap ${i === 0 && pos(v) < 6 ? '' : i === last && pos(v) > 88 ? '-translate-x-full' : '-translate-x-1/2'}`}
            style={{ left: `${Math.max(0, Math.min(100, pos(v)))}%` }}
          >
            {v === m.zmin && below ? '≤ ' : ''}{m.tick(v)}{v === m.zmax && above ? '+' : ''}
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500">
        <span className="h-2 w-3 rounded-[1px] bg-[#171c26] ring-1 ring-inset ring-slate-600/50" />No figure published
      </div>
    </div>
  );
}

function Figure({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[10px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-slate-100">
        {value}{unit && <span className="ml-1 text-[10px] font-normal text-slate-500">{unit}</span>}
      </div>
    </div>
  );
}

export default function WorldMonitor() {
  const [data, setData] = useState<WorldPayload | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [tab, setTab] = useState<Tab>('geopolitics');
  const [selected, setSelected] = useState<string | null>(null);
  const [debtSort, setDebtSort] = useState<Sort>({ key: 'pct', dir: 'desc' });
  const [popSort, setPopSort] = useState<Sort>({ key: 'population', dir: 'desc' });
  const tips = useTips();

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/world-monitor', { signal: AbortSignal.timeout(60000) });
      const j: WorldPayload = await r.json();
      if (!r.ok || !j?.ok) throw new Error('unavailable');
      // A refresh that lost a section keeps the one already on screen.
      setData((prev) => (prev ? { ...j, shipping: j.shipping ?? prev.shipping, debt: j.debt ?? prev.debt, population: j.population ?? prev.population } : j));
      setState('ready');
    } catch {
      setState((s) => (s === 'ready' ? s : 'error'));
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  const retry = useCallback(() => { setState((s) => (s === 'ready' ? s : 'loading')); load(); }, [load]);
  const pickTab = (t: Tab) => { setTab(t); setSelected(null); };
  const toggle = useCallback((id: string) => setSelected((cur) => (cur === id ? null : id)), []);
  const sortDebt = useCallback((key: string) => setDebtSort((cur) => (cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' })), []);
  const sortPop = useCallback((key: string) => setPopSort((cur) => (cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' })), []);

  const debt = data?.debt ?? null;
  const population = data?.population ?? null;
  const debtMetrics = useMemo(() => (debt ? DEBT_METRICS(debt.year, debt.estimateYear) : []), [debt]);
  const popMetrics = useMemo(() => (population ? POPULATION_METRICS(population.year, population.fertilityYear) : []), [population]);
  const debtRows = debt?.rows as unknown as CountryRow[] | undefined;
  const popRows = population?.rows as unknown as CountryRow[] | undefined;

  // The map shows the column the table is ranked by (the first one when ranked by name).
  const layer = useMemo<CountryLayer | null>(() => {
    const pick = (rows: CountryRow[] | undefined, metrics: Metric[], sort: Sort): CountryLayer | null => {
      if (!rows || !metrics.length) return null;
      const metric = metrics.find((m) => m.key === sort.key) ?? metrics[0];
      return { metric, rows: rows.map((r) => ({ iso3: r.iso3, name: r.name, value: r[metric.key] as number | null })) };
    };
    if (tab === 'debt') return pick(debtRows, debtMetrics, debtSort);
    if (tab === 'population') return pick(popRows, popMetrics, popSort);
    return null;
  }, [tab, debtRows, popRows, debtMetrics, popMetrics, debtSort, popSort]);

  const world = population?.world;
  const mapMissing = !!data && ((tab === 'shipping' && !data.shipping) || (tab === 'debt' && !debt) || (tab === 'population' && !population));

  return (
    <div className={`${mono.variable} flex flex-col text-slate-200 xl:h-[calc(100dvh-3.5rem)]`} {...tips.handlers}>
      {/* Views */}
      <div role="tablist" aria-label="View" className="no-scrollbar flex shrink-0 overflow-x-auto border-b border-[#1d232e] px-1 sm:px-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => pickTab(t.key)}
            className={`relative h-11 shrink-0 whitespace-nowrap px-3 text-[13px] transition-colors ${tab === t.key ? 'font-medium text-white' : 'text-slate-400 hover:text-slate-200'}`}
          >
            {t.label}
            {tab === t.key && <span className="absolute inset-x-3 bottom-0 h-[2px] bg-indigo-400" />}
          </button>
        ))}
      </div>

      {state === 'loading' && (
        <div aria-busy="true" aria-label="Loading" className="flex min-h-0 flex-1 flex-col">
          <div className="h-[56vw] max-h-[44dvh] min-h-[210px] animate-pulse border-b border-[#1d232e] bg-[#0e121a] lg:h-[400px] lg:max-h-none" />
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="flex h-10 items-center gap-6 border-b border-[#161b24] px-4">
              <span className="h-2 w-32 animate-pulse rounded-sm bg-slate-800" />
              <span className="h-2 flex-1 animate-pulse rounded-sm bg-slate-800/50" style={{ maxWidth: `${50 + ((i * 29) % 45)}%` }} />
            </div>
          ))}
        </div>
      )}

      {state === 'error' && <div className="flex-1"><Unavailable what="The data is" onRetry={retry} /></div>}

      {state === 'ready' && data && (
        <>
          {/* A view whose source did not answer has nothing to draw: only the notice below is shown. */}
          {!mapMissing && (
          <div className="grid shrink-0 border-b border-[#1d232e] lg:grid-cols-[minmax(0,1fr)_340px] xl:h-[42%] xl:min-h-[300px] xl:max-h-[460px]">
            {/* Map */}
            <div className="relative h-[56vw] max-h-[44dvh] min-h-[210px] lg:h-[400px] lg:max-h-none xl:h-auto">
              <WorldMap tab={tab} data={data} layer={layer} selected={selected} onSelect={toggle} />
            </div>

            {/* Summary: what is drawn, the headline figures and the source */}
            <aside className="flex flex-col gap-4 border-t border-[#1d232e] px-3 py-3 sm:px-4 lg:border-l lg:border-t-0 lg:overflow-y-auto">
              {tab === 'geopolitics' && (
                <>
                  <div>
                    <div className={LABEL}>On the map</div>
                    <ul className="mt-2 space-y-1.5 text-[11.5px] text-slate-300">
                      <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-red-500" />War or armed conflict, sized by intensity</li>
                      <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-amber-400" />Under a fragile ceasefire</li>
                      <li className="flex items-center gap-2"><svg width="10" height="9" viewBox="0 0 9 8" aria-hidden="true"><path d="M4.5 0 9 8H0z" fill="#38bdf8" /></svg>Flashpoint, no open hostilities</li>
                    </ul>
                  </div>
                  {data.geopolitics.markets && (
                    <div>
                      <div className={`${LABEL} mb-2`}>Markets that price it</div>
                      <RiskMarkets markets={data.geopolitics.markets} />
                    </div>
                  )}
                  <p className={`${NOTE} mt-auto`}>
                    An editorial summary of public reporting, reviewed on {fmtDate(data.geopolitics.reviewed)}. It is not a live feed, and the
                    intensity grouping is a reading of the reporting, not a count of casualties.
                  </p>
                </>
              )}

              {tab === 'shipping' && data.shipping && (
                <>
                  <div>
                    <div className={LABEL}>Traffic against the {data.shipping.normPeriod} norm</div>
                    <div className="mt-2"><TrafficLegend /></div>
                  </div>
                  <p className={`${NOTE} mt-auto`}>
                    Ships crossing each passage per day, estimated from position signals (AIS), as a seven-day average. The norm is the
                    passage’s {data.shipping.normPeriod} daily average, the four years before the Red Sea attacks and the Panama drought:
                    far below it at {MINUS}25% or more, below it at {MINUS}10%. Source: IMF PortWatch. Data to {fmtDate(data.shipping.asOf)};
                    the feed runs a few days behind.
                  </p>
                </>
              )}

              {tab === 'debt' && debt && (
                <>
                  {layer && <ScaleLegend layer={layer} />}
                  <div>
                    <div className={`${LABEL} mb-2`}>Gross government debt, {debt.year}</div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                      {debt.groups.map((g) => <Figure key={g.label} label={g.label} value={`${g.pct.toFixed(1)}%`} unit="of GDP" />)}
                    </div>
                  </div>
                  <p className={`${NOTE} mt-auto`}>
                    General government gross debt. Dollar figures apply the debt ratio to GDP in current US dollars; per person divides them
                    by population. The {debt.estimateYear} column is the IMF’s estimate, and recent years can be revised as national accounts
                    are finalised. Source: IMF, World Economic Outlook database.
                  </p>
                </>
              )}

              {tab === 'population' && population && (
                <>
                  {layer && <ScaleLegend layer={layer} />}
                  {world && (
                    <div>
                      <div className={`${LABEL} mb-2`}>World, {population.year}</div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                        <Figure label="Population" value={Math.round(world.population).toLocaleString('en-US')} />
                        <Figure label="Growth" value={world.growth != null ? `${signed(world.growth, 2)}%` : '—'} unit="a year" />
                        <Figure label="Aged 65 and over" value={world.aged65 != null ? `${world.aged65.toFixed(1)}%` : '—'} />
                        <Figure label={`Fertility${population.fertilityYear ? `, ${population.fertilityYear}` : ''}`} value={world.fertility != null ? world.fertility.toFixed(2) : '—'} unit="births per woman" />
                      </div>
                    </div>
                  )}
                  <p className={`${NOTE} mt-auto`}>
                    Mid-year population estimates for {population.year}; fertility is the latest year published
                    {population.fertilityYear ? ` (${population.fertilityYear})` : ''}. Source: World Bank, World Development Indicators
                    (United Nations Population Division estimates).
                  </p>
                </>
              )}
            </aside>
          </div>
          )}

          {/* Figures */}
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain max-xl:max-h-[80dvh]" onScroll={tips.hide}>
            {tab === 'geopolitics' && <GeopoliticsPanel data={data.geopolitics} selected={selected} onSelect={toggle} />}
            {tab === 'shipping' && (data.shipping
              ? <ShippingPanel data={data.shipping} selected={selected} onSelect={toggle} />
              : <Unavailable what="Ship traffic is" onRetry={retry} />)}
            {tab === 'debt' && (debtRows
              ? <CountryTable rows={debtRows} metrics={debtMetrics} sortKey={debtSort.key} sortDir={debtSort.dir} onSort={sortDebt} selected={selected} onSelect={toggle} />
              : <Unavailable what="Government debt is" onRetry={retry} />)}
            {tab === 'population' && (popRows
              ? <CountryTable rows={popRows} metrics={popMetrics} sortKey={popSort.key} sortDir={popSort.dir} onSort={sortPop} selected={selected} onSelect={toggle} />
              : <Unavailable what="Population is" onRetry={retry} />)}
          </div>
        </>
      )}

      {tips.layer}
    </div>
  );
}
