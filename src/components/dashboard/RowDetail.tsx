'use client';

import dynamic from 'next/dynamic';
import { DOWN, UP, dexParts, fmtGex, fmtInt, fmtPct, fmtPrice, fmtVolume, isOptionable, priceDigits, signed, type OptMetrics, type Row } from './model';
import { Logo } from './ScreenerTable';

const KeyLevels = dynamic(() => import('@/components/KeyLevels'), { ssr: false });

// The panel that opens under a row: how the directional score is built, the
// dealer gamma, the options figures behind the table cells and the key levels.

const LABEL = 'ep-mono text-[10px] uppercase tracking-[0.14em] text-slate-500';

function Stat({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="border-l border-[#1d232e] pl-3">
      <div className="text-[10px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-slate-100">{value}</div>
      {note && <div className="mt-0.5 text-[10px] tabular-nums text-slate-500">{note}</div>}
    </div>
  );
}

export default function RowDetail({ row, opt, onClose }: { row: Row; opt: OptMetrics | undefined; onClose: () => void }) {
  const parts = row.perf != null ? dexParts(row.perf, row.trend, row.demandSupply, row.relVolume ?? null) : null;
  const components = parts
    ? [
        { label: 'Change today', value: parts.performance, raw: fmtPct(row.perf ?? 0) },
        { label: 'Trend', value: parts.trend, raw: row.trend || 'n/a' },
        { label: 'Demand / supply', value: parts.demandSupply, raw: row.demandSupply || 'n/a' },
        { label: 'Volume', value: parts.volume, raw: row.relVolume != null ? `${row.relVolume.toFixed(2)}× average` : 'n/a' },
      ]
    : [];
  const digits = priceDigits(row);
  const against = (avg?: number) => (avg && row.priceNum != null ? fmtPct((row.priceNum / avg - 1) * 100, 1) : null);
  const maxAbs = Math.max(...components.map((c) => Math.abs(c.value)), 1);
  const dex = row.dex;
  const gex = opt?.gammaExposure;
  const hasGex = gex != null && Number.isFinite(gex);
  const live = opt?.dataSource === 'live' ? opt : null;

  return (
    <div className="p-3 sm:p-4" onClick={(e) => e.stopPropagation()}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo ticker={row.ticker} size={24} />
          <h3 className="text-[15px] font-semibold text-white">{row.ticker}</h3>
          {row.name && row.name !== row.ticker && <span className="truncate text-[12px] text-slate-400">{row.name}</span>}
          {row.sector && row.sector !== 'Other' && <span className="ep-mono shrink-0 text-[10px] uppercase tracking-[0.12em] text-slate-500">{row.sector}</span>}
        </div>
        <button onClick={onClose} aria-label="Close" className="shrink-0 rounded p-1 text-slate-400 hover:bg-white/5 hover:text-white">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 2l10 10M12 2 2 12" /></svg>
        </button>
      </div>

      <div className="grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* Directional score and what it is made of */}
        <div>
          <div className={LABEL}>DEX · Directional Exposure Index</div>
          {dex != null ? (
            <>
              <div className="mt-1.5 flex items-baseline gap-3">
                <span className={`text-[26px] font-semibold leading-none tabular-nums ${dex > 20 ? UP : dex < -20 ? DOWN : 'text-slate-200'}`}>{signed(dex, 0)}</span>
                <span className="text-[11px] text-slate-400">
                  {dex > 50 ? 'Strong demand pressure' : dex > 20 ? 'Net buying' : dex < -50 ? 'Strong supply pressure' : dex < -20 ? 'Net selling' : 'Balanced'}
                </span>
              </div>
              <div className="mt-3 space-y-2">
                {components.map((c) => {
                  const positive = c.value >= 0;
                  return (
                    <div key={c.label} className="grid grid-cols-[minmax(0,1fr)_minmax(60px,1.2fr)_44px] items-center gap-3 text-[11px]">
                      <span className="truncate text-slate-400">{c.label} <span className="text-slate-600">{c.raw}</span></span>
                      <span className="relative h-1.5 bg-slate-700/40">
                        <span className={`absolute inset-y-0 ${positive ? 'left-1/2 bg-emerald-400' : 'right-1/2 bg-red-400'}`} style={{ width: `${(Math.abs(c.value) / maxAbs) * 50}%` }} />
                        <span className="absolute -inset-y-0.5 left-1/2 w-px bg-slate-500" />
                      </span>
                      <span className={`text-right tabular-nums ${positive ? UP : DOWN}`}>{signed(c.value, 1)}</span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="mt-1.5 text-[12px] text-slate-500">No quote from the feed for this instrument.</div>
          )}
        </div>

        {/* Dealer gamma */}
        <div>
          <div className={LABEL}>GEX · Gamma exposure</div>
          {hasGex ? (
            <>
              <div className={`mt-1.5 text-[26px] font-semibold leading-none tabular-nums ${gex! > 0 ? UP : DOWN}`}>{fmtGex(gex!)}</div>
              <div className="mt-2 text-[11px] text-slate-400">
                per 1% move · {gex! > 0 ? 'dealers long gamma, which dampens moves' : 'dealers short gamma, which amplifies moves'}
              </div>
            </>
          ) : opt || !isOptionable(row.ticker) ? (
            <>
              <div className="mt-1.5 text-[26px] font-semibold leading-none text-slate-600">n/a</div>
              <div className="mt-2 text-[11px] text-slate-500">No listed options data for this ticker</div>
            </>
          ) : (
            <div className="mt-2.5 flex items-center gap-2 text-[11px] text-slate-500">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-slate-500 border-t-transparent" />
              Loading exposure…
            </div>
          )}
        </div>
      </div>

      {row.previousClose != null && (
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-[#1d232e] pt-4 sm:grid-cols-4">
          <Stat label="Previous close" value={fmtPrice(row.previousClose, digits)} note={row.changeNum != null ? `Change ${signed(row.changeNum, digits)}` : undefined} />
          <Stat
            label="Day range"
            value={row.dayLow != null && row.dayHigh != null ? `${fmtPrice(row.dayLow, digits)} – ${fmtPrice(row.dayHigh, digits)}` : '—'}
            note={row.rangePosition != null ? `Last at ${Math.round(row.rangePosition * 100)}% of the range` : undefined}
          />
          <Stat
            label="50-day · 200-day average"
            value={`${row.ma50 ? fmtPrice(row.ma50, digits) : '—'} · ${row.ma200 ? fmtPrice(row.ma200, digits) : '—'}`}
            note={against(row.ma50) ? `Last ${against(row.ma50)} · ${against(row.ma200) ?? '—'}` : undefined}
          />
          <Stat
            label="Volume · 3-month average"
            value={`${row.category === 'Crypto' ? '$' : ''}${row.vol ? fmtVolume(row.vol) : '—'} · ${row.avgVolume ? fmtVolume(row.avgVolume) : '—'}`}
            note={row.relVolume != null ? `${row.relVolume.toFixed(2)}× average` : undefined}
          />
        </div>
      )}

      {live && (
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-[#1d232e] pt-4 sm:grid-cols-4">
          <Stat label="P/C volume" value={live.putCallRatioVol ?? '—'} note={`P ${fmtInt(live.putVolume)} · C ${fmtInt(live.callVolume)}`} />
          <Stat label="P/C open interest" value={live.putCallRatioOI ?? '—'} note={`P ${fmtInt(live.putOI)} · C ${fmtInt(live.callOI)}`} />
          <Stat
            label={`ATM IV · 25Δ skew`}
            value={`${live.atmIv != null ? `${(live.atmIv * 100).toFixed(1)}%` : '—'} · ${live.skew25 != null ? signed(live.skew25, 1) : '—'}`}
            note={live.callSkew ?? '—'}
          />
          <Stat
            label="Open interest"
            value={live.oiSource === 'occ' ? 'All expirations' : 'Nearest expirations'}
            note={live.asOf ? `Last trade ${new Date(live.asOf).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : '—'}
          />
        </div>
      )}

      <div className="mt-5 border-t border-[#1d232e] pt-4">
        <div className={`${LABEL} mb-2.5`}>Options key levels</div>
        <div className="overflow-x-auto">
          <KeyLevels symbol={row.ticker} hintPrice={row.priceNum ?? undefined} />
        </div>
      </div>
    </div>
  );
}
