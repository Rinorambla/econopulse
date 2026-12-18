'use client';

import { memo } from 'react';
import {
  DOWN, MINUS, UP, dsRank, fmtGex, fmtInt, fmtPct, fmtPrice, fmtVolume, priceDigits, signed, toneOf, trendRank,
  type OptMetrics, type Row,
} from './model';

// The screener table: column definitions, header and one memoised row.
// Tooltips are plain data-tip attributes, shown by the single layer in DashboardTerminal.

interface Col { k: string; l: string; t?: string; align?: 'right'; sortable?: boolean; first?: boolean; w: string }

export const GROUPS: Array<{ label: string; span: number }> = [
  { label: 'Price', span: 3 },
  { label: 'Direction', span: 3 },
  { label: 'Options positioning', span: 7 },
  { label: 'Score', span: 1 },
];

// `first` marks the first column of a group, which carries the group rule (the
// pinned instrument column draws the one before Price).
export const COLS: Col[] = [
  { k: 'price', l: 'Last', align: 'right', w: 'min-w-[100px]' },
  { k: 'spark', l: '1M', sortable: false, t: 'Daily closes of the last month', w: 'min-w-[70px]' },
  { k: 'volume', l: 'Volume', align: 'right', t: 'Volume of the session and, below it, the multiple of the 3-month daily average', w: 'min-w-[62px]' },
  { k: 'trend', l: 'Trend', first: true, t: 'Price against its 50-day average, and that average against the 200-day', w: 'min-w-[86px]' },
  { k: 'demandSupply', l: 'D/S', t: 'Demand / supply: where the last price sits in today’s range', w: 'min-w-[50px]' },
  { k: 'dex', l: 'DEX', align: 'right', t: `Directional Exposure Index, ${MINUS}100 to +100`, w: 'min-w-[84px]' },
  { k: 'optionsSentiment', l: 'Opt Flow', first: true, t: 'Call vs put volume balance of the latest session', w: 'min-w-[86px]' },
  { k: 'putCallRatio', l: 'P/C Vol', align: 'right', t: 'Put / call volume, nearest expirations', w: 'min-w-[70px]' },
  { k: 'putCallOI', l: 'P/C OI', align: 'right', t: 'Put / call open interest, all listed expirations', w: 'min-w-[70px]' },
  { k: 'gammaRisk', l: 'GEX', align: 'right', t: 'Net dealer gamma, USD per 1% move', w: 'min-w-[72px]' },
  { k: 'otmSkew', l: 'Skew', align: 'right', t: `25-delta put IV minus call IV, vol points (~30-day expiry)`, w: 'min-w-[50px]' },
  { k: 'unusualAtm', l: 'Unus. ATM', align: 'right', t: 'At-the-money volume ÷ open interest', w: 'min-w-[72px]' },
  { k: 'unusualOtm', l: 'Unus. OTM', align: 'right', t: 'Out-of-the-money volume ÷ open interest', w: 'min-w-[72px]' },
  { k: 'aiScore', l: 'AI Score', align: 'right', first: true, t: 'Composite of momentum, relative strength and volume, 0 to 100', w: 'min-w-[84px]' },
];
export const COLUMN_COUNT = COLS.length + 1;

const RULE = 'border-l border-[#1d232e]';
const HEAD_BG = 'bg-[#0d1017]';

function SortMark({ dir }: { dir: 'asc' | 'desc' }) {
  return (
    <svg width="7" height="9" viewBox="0 0 7 9" aria-hidden="true" className="shrink-0">
      <path d="M3.5 0.5 6.5 3.5h-6z" fill={dir === 'asc' ? '#e2e8f0' : '#3b4558'} />
      <path d="M3.5 8.5 0.5 5.5h6z" fill={dir === 'desc' ? '#e2e8f0' : '#3b4558'} />
    </svg>
  );
}

export function TableHead({ sortKey, sortDir, onSort }: { sortKey: string; sortDir: 'asc' | 'desc'; onSort: (k: string) => void }) {
  const sortButton = (k: string, label: string, tip?: string) => (
    <button
      onClick={() => onSort(k)}
      data-tip={tip}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap transition-colors hover:text-white ${sortKey === k ? 'text-slate-100' : ''}`}
    >
      {label}
      {sortKey === k && <SortMark dir={sortDir} />}
    </button>
  );
  const ariaSort = (k: string) => (sortKey === k ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined);

  return (
    <thead className="text-[11px] font-medium text-slate-400">
      <tr>
        <th rowSpan={2} scope="col" aria-sort={ariaSort('ticker')} className={`sticky left-0 top-0 z-30 h-14 min-w-[148px] border-b border-r border-[#1d232e] ${HEAD_BG} px-3 text-left align-bottom`}>
          <div className="pb-2">{sortButton('ticker', 'Instrument')}</div>
        </th>
        {GROUPS.map((g) => (
          <th key={g.label} colSpan={g.span} scope="colgroup" className={`sticky top-0 z-20 h-6 ${g.label === 'Price' ? '' : RULE} ${HEAD_BG} px-2 text-left`}>
            <span className="ep-mono text-[9.5px] font-normal uppercase tracking-[0.14em] text-slate-500">{g.label}</span>
          </th>
        ))}
      </tr>
      <tr>
        {COLS.map((c) => (
          <th
            key={c.k}
            scope="col"
            aria-sort={c.k === 'price' ? ariaSort('price') ?? ariaSort('performance') : ariaSort(c.k)}
            className={`sticky top-6 z-20 h-8 border-b border-[#1d232e] ${HEAD_BG} px-2 ${c.w} ${c.first ? RULE : ''} ${c.align === 'right' ? 'text-right' : 'text-left'}`}
          >
            {c.k === 'price' ? (
              <span className="inline-flex items-center gap-3">
                {sortButton('price', 'Last')}
                {sortButton('performance', 'Chg %', 'Change on the previous close')}
              </span>
            ) : c.sortable === false ? (
              <span data-tip={c.t}>{c.l}</span>
            ) : (
              sortButton(c.k, c.l, c.t)
            )}
          </th>
        ))}
      </tr>
    </thead>
  );
}

// ── Cells ────────────────────────────────────────────────────────────────────

const Blank = () => <span className="text-slate-700">—</span>;
const Pending = () => <span className="inline-block h-1.5 w-7 animate-pulse rounded-sm bg-slate-700/70 align-middle" />;

export function Sparkline({ closes }: { closes?: number[] }) {
  if (!closes || closes.length < 2) return <Blank />;
  const w = 54, h = 18;
  const min = Math.min(...closes), max = Math.max(...closes);
  const span = max - min || 1;
  const pts = closes.map((c, i) => `${((i / (closes.length - 1)) * w).toFixed(1)},${(h - 1 - ((c - min) / span) * (h - 2)).toFixed(1)}`).join(' ');
  const change = (closes[closes.length - 1] / closes[0] - 1) * 100;
  return (
    <svg width={w} height={h} className="block" data-tip={`${fmtPct(change, 1)} over ${closes.length} sessions`} role="img" aria-label={`One month: ${fmtPct(change, 1)}`}>
      <polyline points={pts} fill="none" stroke={change >= 0 ? '#34d399' : '#f87171'} strokeWidth="1.25" strokeLinejoin="round" />
    </svg>
  );
}

function TrendCell({ row }: { row: Row }) {
  const { trend } = row;
  const rank = trendRank(trend);
  if (!rank) return <Blank />;
  const up = rank > 0, strong = Math.abs(rank) === 2;
  const against = (avg?: number) => (avg && row.priceNum != null ? `${fmtPrice(avg, priceDigits(row))} · last ${fmtPct((row.priceNum / avg - 1) * 100, 1)}` : 'n/a');
  return (
    <span data-tip={`50-day average ${against(row.ma50)}\n200-day average ${against(row.ma200)}`} className={`inline-flex items-center gap-1.5 whitespace-nowrap ${up ? UP : DOWN}`}>
      <svg width="9" height="10" viewBox="0 0 9 10" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" className={up ? '' : 'rotate-180'}>
        {strong ? <path d="M1 5 4.5 1.5 8 5M1 9 4.5 5.5 8 9" /> : <path d="M1 7 4.5 3.5 8 7" />}
      </svg>
      <span className={strong ? 'font-medium' : 'text-slate-300'}>{trend.replace(' Up', ' up').replace(' Down', ' down')}</span>
    </span>
  );
}

function DemandSupplyCell({ row }: { row: Row }) {
  const value = row.demandSupply;
  if (!value) return <Blank />;
  const r = dsRank(value);
  const pip = (on: boolean, color: string) => <span className={`h-2.5 w-[5px] rounded-[1px] ${on ? color : 'bg-slate-700/60'}`} />;
  const where = row.rangePosition != null && row.dayLow != null && row.dayHigh != null
    ? `\nLast is ${Math.round(row.rangePosition * 100)}% of the way from today’s low ${fmtPrice(row.dayLow, priceDigits(row))} to the high ${fmtPrice(row.dayHigh, priceDigits(row))}`
    : '';
  return (
    <span data-tip={`${value}${where}`} role="img" aria-label={value} className="inline-flex items-center gap-[2px] align-middle">
      {pip(r <= -2, 'bg-red-400')}
      {pip(r <= -1, 'bg-red-400')}
      <span className="mx-[1px] h-3.5 w-px bg-slate-600" />
      {pip(r >= 1, 'bg-emerald-400')}
      {pip(r >= 2, 'bg-emerald-400')}
    </span>
  );
}

function DexCell({ dex }: { dex: number }) {
  const tone = dex > 20 ? `${UP} font-medium` : dex < -20 ? `${DOWN} font-medium` : 'text-slate-300';
  const width = `${Math.abs(dex) / 2}%`;
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span className="relative h-1 w-9 bg-slate-700/50" aria-hidden="true">
        <span className={`absolute inset-y-0 ${dex >= 0 ? 'left-1/2 bg-emerald-400' : 'right-1/2 bg-red-400'}`} style={{ width }} />
        <span className="absolute -inset-y-0.5 left-1/2 w-px bg-slate-500" />
      </span>
      <span className={`w-7 text-right ${tone}`}>{signed(dex, 0)}</span>
    </span>
  );
}

const pcTone = (ratio: number) => (ratio < 0.8 ? UP : ratio > 1.3 ? DOWN : 'text-slate-200');

function PutCallCell({ ratio, puts, calls, tip }: { ratio: string; puts: number | null; calls: number | null; tip: string }) {
  const pc = parseFloat(ratio);
  if (!Number.isFinite(pc)) return <Blank />;
  const callShare = puts != null && calls != null && puts + calls > 0 ? calls / (puts + calls) : 1 / (1 + pc);
  return (
    <span data-tip={tip} className="inline-flex flex-col items-end gap-[3px] align-middle">
      <span className={`font-medium leading-none ${pcTone(pc)}`}>{ratio}</span>
      <span className="flex h-[3px] w-10 overflow-hidden rounded-[1px]" aria-hidden="true">
        <span className="bg-emerald-400/80" style={{ width: `${callShare * 100}%` }} />
        <span className="flex-1 bg-red-400/80" />
      </span>
    </span>
  );
}

function UnusualCell({ level, ratio, what }: { level: OptMetrics['unusualAtm']; ratio: number | null; what: string }) {
  if (!level || ratio == null) return <Blank />;
  const tone = level === 'High' ? 'text-amber-300 font-semibold' : level === 'Medium' ? 'text-sky-300' : 'text-slate-500';
  return (
    <span data-tip={`${what} volume ÷ open interest: ${ratio.toFixed(2)} (${level})\nHigh ≥ 1.00 · Medium ≥ 0.40`} className={tone}>
      {ratio.toFixed(2)}
    </span>
  );
}

function ScoreCell({ row }: { row: Row }) {
  const s = row.aiSignal;
  if (!s || !row.quoted) return <Blank />;
  const bar = s.compositeScore >= 60 ? 'bg-emerald-400' : s.compositeScore >= 40 ? 'bg-slate-400' : 'bg-red-400';
  const title = s.label.charAt(0) + s.label.slice(1).toLowerCase();
  return (
    <span
      data-tip={`${title}\nMomentum ${s.momentum} · Relative strength ${s.relativeStrength}\nVolatility ${s.volatility} · ${s.meanReversion}${s.breakout ? ' · Breakout' : ''}`}
      className="inline-flex items-center justify-end gap-2"
    >
      <span className="h-1 w-7 bg-slate-700/50" aria-hidden="true">
        <span className={`block h-full ${bar}`} style={{ width: `${Math.max(0, Math.min(100, s.compositeScore))}%` }} />
      </span>
      <span className="w-5 text-right font-medium text-slate-200">{s.compositeScore}</span>
    </span>
  );
}

export function Logo({ ticker, size = 20 }: { ticker: string; size?: number }) {
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#1a2030] text-[9px] font-semibold text-slate-400" style={{ width: size, height: size }}>
      {ticker.charAt(0)}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`https://assets.parqet.com/logos/symbol/${encodeURIComponent(ticker)}?format=jpg`}
        alt=""
        loading="lazy"
        className="absolute inset-0 h-full w-full object-cover"
        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
      />
    </span>
  );
}

// ── Row ──────────────────────────────────────────────────────────────────────

interface RowProps {
  row: Row;
  opt: OptMetrics | undefined;
  spark: number[] | undefined;
  /** Options analytics are on their way for this row. */
  pending: boolean;
  selected: boolean;
  onToggle: (ticker: string) => void;
  onOpen: (ticker: string) => void;
}

const TD = 'h-[38px] border-b border-[#161b24] px-2';

function ScreenerRowBase({ row, opt, spark, pending, selected, onToggle, onOpen }: RowProps) {
  const live = opt && opt.dataSource === 'live' ? opt : null;
  const blank = pending ? <Pending /> : <Blank />;
  const sub = row.name && row.name !== row.ticker ? row.name : row.sector && row.sector !== 'Other' ? row.sector : null;
  const flow = live?.optionsSentiment;
  const flowTone = !flow ? '' : /Call/.test(flow) ? UP : /Put/.test(flow) ? DOWN : 'text-slate-300';
  const gex = live?.gammaExposure;
  const skew = live?.skew25;
  const skewTone = live?.callSkew === 'Put Skew' ? DOWN : live?.callSkew === 'Call Skew' ? UP : 'text-slate-300';
  const rowBg = selected ? 'bg-[#131a2c]' : 'bg-[#0b0e14] group-hover:bg-[#10141d]';

  return (
    <tr onClick={() => onToggle(row.ticker)} aria-expanded={selected} className={`group cursor-pointer tabular-nums ${selected ? 'bg-[#131a2c]' : 'hover:bg-[#10141d]'}`}>
      <td className={`${TD} sticky left-0 z-[1] border-r border-r-[#1d232e] px-3 ${rowBg} ${selected ? 'shadow-[inset_2px_0_0_#818cf8]' : ''}`}>
        <div className="flex items-center gap-2.5">
          <Logo ticker={row.ticker} />
          <div className="min-w-0 leading-tight">
            <a
              href={`/security/${encodeURIComponent(row.ticker)}`}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpen(row.ticker); }}
              className="group/t"
            >
              <span className="font-semibold tracking-tight text-slate-100 group-hover/t:text-indigo-300 group-hover/t:underline">{row.ticker}</span>
            </a>
            {sub && <div className="max-w-[112px] truncate text-[10px] text-slate-500" data-tip={row.sector && row.sector !== 'Other' && sub !== row.sector ? `${sub}\n${row.sector}` : sub}>{sub}</div>}
          </div>
        </div>
      </td>

      <td className={`${TD} text-right`}>
        {row.priceNum != null ? (
          <div className="leading-tight">
            <div className="font-medium text-slate-100">{fmtPrice(row.priceNum, priceDigits(row))}</div>
            <div className={`text-[10px] ${toneOf(row.perf)}`}>
              {row.changeNum != null && <span className="opacity-80">{signed(row.changeNum, priceDigits(row))}</span>}
              {row.perf != null && <span className="ml-1.5 font-medium">{fmtPct(row.perf)}</span>}
            </div>
          </div>
        ) : (
          <span data-tip="No quote from the feed" className="text-slate-600">no quote</span>
        )}
      </td>
      <td className={TD}><Sparkline closes={spark} /></td>
      <td className={`${TD} text-right`}>
        {row.vol != null && row.vol > 0 ? (
          <div
            className="leading-tight"
            data-tip={[
              row.category === 'Crypto' ? '24-hour volume in US dollars' : null,
              row.relVolume != null && row.avgVolume != null ? `${row.relVolume.toFixed(2)}× the 3-month daily average of ${fmtVolume(row.avgVolume)}` : null,
            ].filter(Boolean).join('\n') || undefined}
          >
            <div className="text-slate-300">{row.category === 'Crypto' ? '$' : ''}{fmtVolume(row.vol)}</div>
            {row.relVolume != null && <div className={`text-[10px] ${row.relVolume >= 1.5 ? 'text-amber-300' : 'text-slate-500'}`}>{row.relVolume.toFixed(2)}×</div>}
          </div>
        ) : <Blank />}
      </td>

      <td className={`${TD} ${RULE}`}>{row.quoted ? <TrendCell row={row} /> : <Blank />}</td>
      <td className={TD}>{row.quoted ? <DemandSupplyCell row={row} /> : <Blank />}</td>
      <td className={`${TD} text-right`}>{row.dex != null ? <DexCell dex={row.dex} /> : <Blank />}</td>

      <td className={`${TD} ${RULE} whitespace-nowrap`}>
        {flow ? (
          <span data-tip={`Call volume ${fmtInt(live?.callVolume)}\nPut volume ${fmtInt(live?.putVolume)}`} className={`font-medium ${flowTone}`}>{flow}</span>
        ) : blank}
      </td>
      <td className={`${TD} text-right`}>
        {live?.putCallRatioVol ? (
          <PutCallCell
            ratio={live.putCallRatioVol}
            puts={live.putVolume}
            calls={live.callVolume}
            tip={`Puts ${fmtInt(live.putVolume)} · Calls ${fmtInt(live.callVolume)}\nExpirations: ${live.expirations.join(', ') || '—'}`}
          />
        ) : blank}
      </td>
      <td className={`${TD} text-right`}>
        {live?.putCallRatioOI ? (
          <PutCallCell
            ratio={live.putCallRatioOI}
            puts={live.putOI}
            calls={live.callOI}
            tip={`Put OI ${fmtInt(live.putOI)} · Call OI ${fmtInt(live.callOI)}\n${live.oiSource === 'occ' ? 'All listed expirations' : 'Nearest expirations'}`}
          />
        ) : blank}
      </td>
      <td className={`${TD} whitespace-nowrap text-right`}>
        {gex != null ? (
          <span
            data-tip={`Net gamma per 1% move${live?.gammaLabel ? ` · ${live.gammaLabel}` : ''}\n${gex >= 0 ? 'Dealers long gamma (stabilising)' : 'Dealers short gamma (amplifying)'}`}
            className={`font-medium ${gex >= 0 ? UP : DOWN}`}
          >
            {fmtGex(gex)}
          </span>
        ) : blank}
      </td>
      <td className={`${TD} text-right`}>
        {skew != null ? (
          <span
            data-tip={`${live?.callSkew ?? 'Skew'}: 25Δ put IV ${MINUS} call IV\nATM IV ${live?.atmIv != null ? `${(live.atmIv * 100).toFixed(1)}%` : 'n/a'}`}
            className={`font-medium ${skewTone}`}
          >
            {signed(skew, 1)}
          </span>
        ) : blank}
      </td>
      <td className={`${TD} text-right`}>{live ? <UnusualCell level={live.unusualAtm} ratio={live.unusualAtmRatio} what="ATM" /> : blank}</td>
      <td className={`${TD} text-right`}>{live ? <UnusualCell level={live.unusualOtm} ratio={live.unusualOtmRatio} what="OTM" /> : blank}</td>

      <td className={`${TD} ${RULE} text-right`}><ScoreCell row={row} /></td>
    </tr>
  );
}

export const ScreenerRow = memo(ScreenerRowBase);
