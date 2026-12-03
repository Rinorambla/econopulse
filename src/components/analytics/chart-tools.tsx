'use client'

import React, { useEffect, useRef, useState } from 'react'

// Drawing tools of the chart: ids, how many clicks each one needs, the grouped
// left-hand rail (TradingView-style) and the small widgets of the bottom bar.

export type DrawingTool =
  | 'cursor' | 'crosshair' | 'eraser'
  | 'trendline' | 'ray' | 'extended' | 'arrow' | 'horizontal' | 'hray' | 'vertical' | 'crossline'
  | 'parallel' | 'pitchfork'
  | 'fib-retr' | 'fib-ext'
  | 'rect' | 'ellipse' | 'triangle' | 'brush'
  | 'long' | 'short' | 'pricerange' | 'daterange' | 'measure'
  | 'text' | 'callout' | 'pricelabel' | 'alert'

/** Clicks needed to place a drawing (0 = not placed by clicking). */
export const TOOL_STEPS: Record<DrawingTool, number> = {
  cursor: 0, crosshair: 0, eraser: 0,
  trendline: 2, ray: 2, extended: 2, arrow: 2, horizontal: 1, hray: 1, vertical: 1, crossline: 1,
  parallel: 3, pitchfork: 3,
  'fib-retr': 2, 'fib-ext': 2,
  rect: 2, ellipse: 2, triangle: 3, brush: 0,
  long: 2, short: 2, pricerange: 2, daterange: 2, measure: 2,
  text: 1, callout: 2, pricelabel: 1, alert: 1,
}

interface ToolMeta { label: string; shortcut?: string; hint?: string }

export const TOOL_META: Record<DrawingTool, ToolMeta> = {
  cursor: { label: 'Cursor' },
  crosshair: { label: 'Crosshair' },
  eraser: { label: 'Eraser', hint: 'click a drawing to delete it' },
  trendline: { label: 'Trend Line', shortcut: 'Alt+T' },
  ray: { label: 'Ray' },
  extended: { label: 'Extended Line' },
  arrow: { label: 'Arrow' },
  horizontal: { label: 'Horizontal Line', shortcut: 'Alt+H' },
  hray: { label: 'Horizontal Ray', shortcut: 'Alt+J' },
  vertical: { label: 'Vertical Line', shortcut: 'Alt+V' },
  crossline: { label: 'Cross Line', shortcut: 'Alt+C' },
  parallel: { label: 'Parallel Channel' },
  pitchfork: { label: 'Pitchfork' },
  'fib-retr': { label: 'Fib Retracement', shortcut: 'Alt+F' },
  'fib-ext': { label: 'Fib Extension' },
  rect: { label: 'Rectangle' },
  ellipse: { label: 'Ellipse' },
  triangle: { label: 'Triangle' },
  brush: { label: 'Brush', hint: 'drag on the chart to draw' },
  long: { label: 'Long Position', hint: 'click the entry, then the target' },
  short: { label: 'Short Position', hint: 'click the entry, then the target' },
  pricerange: { label: 'Price Range' },
  daterange: { label: 'Date Range' },
  measure: { label: 'Measure' },
  text: { label: 'Text / Note' },
  callout: { label: 'Callout', hint: 'click the point, then where the note goes' },
  pricelabel: { label: 'Price Label' },
  alert: { label: 'Price Alert', shortcut: 'Alt+A' },
}

export const TOOL_GROUPS: { id: string; label: string; tools: DrawingTool[] }[] = [
  { id: 'cursor', label: 'Cursors', tools: ['cursor', 'crosshair', 'eraser'] },
  { id: 'lines', label: 'Lines', tools: ['trendline', 'ray', 'extended', 'arrow', 'horizontal', 'hray', 'vertical', 'crossline', 'parallel', 'pitchfork'] },
  { id: 'fib', label: 'Fibonacci', tools: ['fib-retr', 'fib-ext'] },
  { id: 'shapes', label: 'Shapes', tools: ['rect', 'ellipse', 'triangle', 'brush'] },
  { id: 'measure', label: 'Positions & measures', tools: ['long', 'short', 'pricerange', 'daterange', 'measure'] },
  { id: 'notes', label: 'Annotations', tools: ['text', 'callout', 'pricelabel'] },
  { id: 'alert', label: 'Alerts', tools: ['alert'] },
]

export const CHART_TOOLS: { id: DrawingTool; label: string }[] = TOOL_GROUPS.flatMap((g) => g.tools.map((id) => ({ id, label: TOOL_META[id].label })))

/** Alt + key → tool (matched on `KeyboardEvent.code`, so it works on any layout). */
export const ALT_TOOL_KEYS: Record<string, DrawingTool> = {
  KeyT: 'trendline', KeyH: 'horizontal', KeyJ: 'hray', KeyV: 'vertical', KeyC: 'crossline', KeyF: 'fib-retr', KeyA: 'alert',
}

/** What the user still has to do to place the active tool. */
export function toolHint(tool: DrawingTool, placed: number): string {
  const meta = TOOL_META[tool]
  if (meta.hint && placed === 0) return meta.hint
  const left = TOOL_STEPS[tool] - placed
  return left > 0 ? `click ${left} more` : ''
}

// ── Icons ────────────────────────────────────────────────────────────────────
const dot = (cx: number, cy: number) => <circle cx={cx} cy={cy} r={1.7} fill="currentColor" stroke="none" />

const ICONS: Record<string, React.ReactNode> = {
  cursor: <path d="M5 3l14 7-6 2-2 6z" />,
  crosshair: <path d="M12 2v7M12 15v7M2 12h7M15 12h7" />,
  eraser: <path d="M8 20h11M4.6 14.4l8-8a2 2 0 012.8 0l3.2 3.2a2 2 0 010 2.8L12 19H8.4l-3.8-3.8a.6.6 0 010-.8zM9.5 9.5l5 5" />,
  trendline: <><path d="M5 18L19 6" />{dot(5, 18)}{dot(19, 6)}</>,
  ray: <><path d="M5 17L22 6" />{dot(5, 17)}{dot(12.7, 12)}</>,
  extended: <><path d="M2 20L22 4" />{dot(8, 15.2)}{dot(16, 8.8)}</>,
  arrow: <path d="M4 19L19 5M19 5h-6.5M19 5v6.5" />,
  horizontal: <><path d="M2 12h20" />{dot(12, 12)}</>,
  hray: <><path d="M6 12h16" />{dot(6, 12)}</>,
  vertical: <><path d="M12 2v20" />{dot(12, 12)}</>,
  crossline: <><path d="M2 12h20M12 2v20" />{dot(12, 12)}</>,
  parallel: <path d="M3 15L17 5M7 20L21 10" />,
  pitchfork: <><path d="M3 18l7-5M10 13l11-8M6 9l12-7M12 20l9-6.5M6 9l6 11" />{dot(3, 18)}</>,
  'fib-retr': <path d="M3 5h18M3 10h18M3 14h18M3 19h18" />,
  'fib-ext': <path d="M3 19l6-10 4 5 8-10M3 5h5M3 11h3" />,
  rect: <rect x="4" y="6" width="16" height="12" />,
  ellipse: <ellipse cx="12" cy="12" rx="9" ry="6" />,
  triangle: <path d="M12 4l9 16H3z" />,
  brush: <path d="M3.5 20c2.4 0 3.6-1.2 3.6-3.2 0-1.5 1.1-2.6 2.6-2.6M9.7 14.2L19 4.9a1.8 1.8 0 012.5 2.5L12.2 16.7z" />,
  long: <path d="M4 4h16v16H4zM4 14h16M12 11.5V6.5M9.5 9L12 6.5 14.5 9" />,
  short: <path d="M4 4h16v16H4zM4 10h16M12 12.5v5M9.5 15l2.5 2.5 2.5-2.5" />,
  pricerange: <path d="M5 4h14M5 20h14M12 6.5v11M9.5 9L12 6.5 14.5 9M9.5 15l2.5 2.5 2.5-2.5" />,
  daterange: <path d="M4 5v14M20 5v14M6.5 12h11M9 9.5L6.5 12 9 14.5M15 9.5l2.5 2.5-2.5 2.5" />,
  measure: <path d="M3 17L17 3l4 4L7 21zM7.5 12.5l2 2M10.5 9.5l2 2M13.5 6.5l2 2" />,
  text: <path d="M5 6h14M12 6v13M9 19h6" />,
  callout: <path d="M4 5h16v10h-9l-4 4v-4H4z" />,
  pricelabel: <><path d="M3 12l5-5h13v10H8z" />{dot(9.5, 12)}</>,
  alert: <><circle cx="12" cy="13" r="7" /><path d="M12 9.5V13l2.5 1.5M5 4L2.5 6.5M19 4l2.5 2.5" /></>,
  magnet: <path d="M6 4v8a6 6 0 0012 0V4h-4v8a2 2 0 01-4 0V4zM6 8h4M14 8h4" />,
  stay: <path d="M4 20l1-5L16 4l4 4L9 19zM14 6l4 4" />,
  lock: <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3" />,
  unlock: <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 016.8-1.2" />,
  eye: <><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="2.6" /></>,
  'eye-off': <><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><path d="M4 4l16 16" /></>,
  layers: <path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  undo: <path d="M8 5L3 10l5 5M3 10h11a5 5 0 010 10h-4" />,
  redo: <path d="M16 5l5 5-5 5M21 10H10a5 5 0 000 10h4" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="1.5" /><path d="M16 8V5.5A1.5 1.5 0 0014.5 4h-9A1.5 1.5 0 004 5.5v9A1.5 1.5 0 005.5 16H8" /></>,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="1.5" /><path d="M4 10h16M8 3v4M16 3v4" /></>,
}

export function ToolIcon({ name, className = 'w-[18px] h-[18px]' }: { name: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name] ?? null}
    </svg>
  )
}

// ── Left rail ────────────────────────────────────────────────────────────────
export interface RailObject { id: number; tool: DrawingTool; note: string; color: string; hidden: boolean; locked: boolean }

interface RailProps {
  activeTool: DrawingTool
  onSelect: (t: DrawingTool) => void
  magnet: boolean; onMagnet: () => void
  stay: boolean; onStay: () => void
  locked: boolean; onLock: () => void
  hidden: boolean; onHide: () => void
  onClear: () => void
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void
  objects: RailObject[]
  selectedId: number | null
  onObject: (id: number, action: 'select' | 'hide' | 'lock' | 'delete') => void
}

type Flyout = { kind: 'group'; id: string; left: number; top: number } | { kind: 'objects'; left: number; top: number }

export function ChartToolRail(p: RailProps) {
  // Each group button shows (and re-arms) the tool last picked from it.
  const [lastTool, setLastTool] = useState<Record<string, DrawingTool>>({})
  const [flyout, setFlyout] = useState<Flyout | null>(null)
  const railRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const g = TOOL_GROUPS.find((x) => x.tools.includes(p.activeTool))
    if (g && p.activeTool !== 'cursor') setLastTool((m) => (m[g.id] === p.activeTool ? m : { ...m, [g.id]: p.activeTool }))
  }, [p.activeTool])

  const openAt = (el: HTMLElement, rows: number): { left: number; top: number } => {
    const r = el.getBoundingClientRect()
    const h = rows * 28 + 40
    return { left: r.right + 6, top: Math.max(8, Math.min(r.top, window.innerHeight - h - 8)) }
  }

  const btn = 'relative flex items-center justify-center w-[30px] h-[30px] rounded-md transition-colors shrink-0'
  const idle = 'text-gray-400 hover:text-white hover:bg-white/10'
  const on = 'text-blue-300 bg-blue-500/20'

  return (
    <div
      ref={railRef}
      className="flex flex-col items-center gap-0.5 w-[38px] shrink-0 py-1.5 border-r border-white/10 bg-slate-800/30 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {TOOL_GROUPS.map((g) => {
        const current = lastTool[g.id] && g.tools.includes(lastTool[g.id]) ? lastTool[g.id] : g.tools[0]
        const active = g.tools.includes(p.activeTool)
        const shown = active ? p.activeTool : current
        const meta = TOOL_META[shown]
        return (
          <div key={g.id} className="relative group/tool">
            <button
              onClick={() => p.onSelect(shown)}
              className={`${btn} ${active ? on : idle}`}
              title={`${meta.label}${meta.shortcut ? ` (${meta.shortcut})` : ''}`}
              aria-label={meta.label}
              aria-pressed={active}
            >
              <ToolIcon name={shown} />
            </button>
            {g.tools.length > 1 && (
              <button
                onClick={(e) => {
                  const host = (e.currentTarget.parentElement as HTMLElement) || e.currentTarget
                  setFlyout((f) => (f?.kind === 'group' && f.id === g.id ? null : { kind: 'group', id: g.id, ...openAt(host, g.tools.length) }))
                }}
                className="absolute right-0 bottom-0 w-[11px] h-[11px] flex items-end justify-end text-gray-500 hover:text-white"
                title={`${g.label}: more tools`}
                aria-label={`${g.label}: more tools`}
              >
                <svg viewBox="0 0 6 6" className="w-[6px] h-[6px]" fill="currentColor"><path d="M6 0v6H0z" /></svg>
              </button>
            )}
          </div>
        )
      })}

      <div className="w-5 h-px bg-white/10 my-1 shrink-0" />

      <button onClick={p.onMagnet} className={`${btn} ${p.magnet ? on : idle}`} title={`Magnet: snap anchors to open/high/low/close (${p.magnet ? 'on' : 'off'})`} aria-pressed={p.magnet}>
        <ToolIcon name="magnet" />
      </button>
      <button onClick={p.onStay} className={`${btn} ${p.stay ? on : idle}`} title={`Stay in drawing mode (${p.stay ? 'on' : 'off'})`} aria-pressed={p.stay}>
        <ToolIcon name="stay" />
      </button>
      <button onClick={p.onLock} className={`${btn} ${p.locked ? on : idle}`} title={p.locked ? 'Unlock all drawings' : 'Lock all drawings'} aria-pressed={p.locked}>
        <ToolIcon name={p.locked ? 'lock' : 'unlock'} />
      </button>
      <button onClick={p.onHide} className={`${btn} ${p.hidden ? on : idle}`} title={p.hidden ? 'Show all drawings' : 'Hide all drawings'} aria-pressed={p.hidden}>
        <ToolIcon name={p.hidden ? 'eye-off' : 'eye'} />
      </button>
      <button
        onClick={(e) => setFlyout((f) => (f?.kind === 'objects' ? null : { kind: 'objects', ...openAt(e.currentTarget, Math.min(10, Math.max(1, p.objects.length))) }))}
        className={`${btn} ${flyout?.kind === 'objects' ? on : idle}`}
        title="Drawings on this chart"
      >
        <ToolIcon name="layers" />
        {p.objects.length > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[13px] h-[13px] px-[3px] rounded-full bg-blue-500 text-white text-[8px] font-bold leading-[13px] text-center">{p.objects.length}</span>
        )}
      </button>

      <div className="w-5 h-px bg-white/10 my-1 shrink-0" />

      <button onClick={p.onUndo} disabled={!p.canUndo} className={`${btn} ${idle} disabled:opacity-30 disabled:hover:bg-transparent`} title="Undo (Ctrl+Z)">
        <ToolIcon name="undo" />
      </button>
      <button onClick={p.onRedo} disabled={!p.canRedo} className={`${btn} ${idle} disabled:opacity-30 disabled:hover:bg-transparent`} title="Redo (Ctrl+Y)">
        <ToolIcon name="redo" />
      </button>
      <button onClick={p.onClear} disabled={p.objects.length === 0} className={`${btn} text-gray-400 hover:text-rose-300 hover:bg-rose-500/15 disabled:opacity-30 disabled:hover:bg-transparent`} title="Remove all drawings">
        <ToolIcon name="trash" />
      </button>

      {flyout && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setFlyout(null)} />
          <div
            className="fixed z-50 rounded-md border border-white/15 bg-slate-900/97 shadow-xl backdrop-blur p-1.5"
            style={{ left: flyout.left, top: flyout.top }}
          >
            {flyout.kind === 'group' ? (() => {
              const g = TOOL_GROUPS.find((x) => x.id === flyout.id)
              if (!g) return null
              return (
                <div className="min-w-[190px]">
                  <div className="px-2 pb-1 text-[9px] uppercase tracking-wider text-gray-500">{g.label}</div>
                  {g.tools.map((t) => (
                    <button
                      key={t}
                      onClick={() => { p.onSelect(t); setFlyout(null) }}
                      className={`w-full flex items-center gap-2 px-2 h-7 rounded text-[11px] text-left ${p.activeTool === t ? 'bg-blue-600/30 text-blue-100' : 'text-gray-300 hover:bg-white/5 hover:text-white'}`}
                    >
                      <ToolIcon name={t} className="w-4 h-4 shrink-0" />
                      <span className="flex-1 whitespace-nowrap">{TOOL_META[t].label}</span>
                      {TOOL_META[t].shortcut && <span className="text-[9px] text-gray-500 tabular-nums">{TOOL_META[t].shortcut}</span>}
                    </button>
                  ))}
                </div>
              )
            })() : (
              <div className="w-[250px]">
                <div className="px-2 pb-1 text-[9px] uppercase tracking-wider text-gray-500">Drawings on this chart</div>
                {p.objects.length === 0 && <div className="px-2 py-2 text-[11px] text-gray-500">Nothing drawn on this symbol yet.</div>}
                <div className="max-h-[280px] overflow-y-auto">
                  {[...p.objects].reverse().map((o) => (
                    <div key={o.id} className={`flex items-center gap-1 px-1.5 h-7 rounded ${p.selectedId === o.id ? 'bg-blue-600/25' : 'hover:bg-white/5'}`}>
                      <button onClick={() => p.onObject(o.id, 'select')} className={`flex-1 min-w-0 flex items-center gap-2 text-left text-[11px] ${o.hidden ? 'text-gray-500' : 'text-gray-200'}`}>
                        <span style={{ color: o.color }}><ToolIcon name={o.tool} className="w-4 h-4 shrink-0" /></span>
                        <span className="truncate">{TOOL_META[o.tool].label}</span>
                        {o.note && <span className="truncate text-gray-500 tabular-nums">{o.note}</span>}
                      </button>
                      <button onClick={() => p.onObject(o.id, 'hide')} className={`p-1 rounded hover:bg-white/10 ${o.hidden ? 'text-blue-300' : 'text-gray-500 hover:text-white'}`} title={o.hidden ? 'Show' : 'Hide'}>
                        <ToolIcon name={o.hidden ? 'eye-off' : 'eye'} className="w-3.5 h-3.5" />
                      </button>
                      <button onClick={() => p.onObject(o.id, 'lock')} className={`p-1 rounded hover:bg-white/10 ${o.locked ? 'text-blue-300' : 'text-gray-500 hover:text-white'}`} title={o.locked ? 'Unlock' : 'Lock'}>
                        <ToolIcon name={o.locked ? 'lock' : 'unlock'} className="w-3.5 h-3.5" />
                      </button>
                      <button onClick={() => p.onObject(o.id, 'delete')} className="p-1 rounded text-gray-500 hover:text-rose-300 hover:bg-rose-500/15" title="Delete">
                        <ToolIcon name="trash" className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ── Bottom-bar clock ─────────────────────────────────────────────────────────
// Ticks on its own so the chart component is not re-rendered every second.
// Times are UTC, the same clock the chart's time axis uses.
export function ChartClock({ lastBarTime, intervalSec }: { lastBarTime: number | null; intervalSec: number }) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [])
  if (now == null) return null
  const d = new Date(now)
  const two = (n: number) => String(n).padStart(2, '0')
  // Time left on the forming candle; shown only while that candle is live.
  const left = lastBarTime != null && intervalSec > 0 && intervalSec <= 3600 ? lastBarTime + intervalSec - Math.floor(now / 1000) : 0
  return (
    <span className="flex items-center gap-2 tabular-nums whitespace-nowrap">
      {left > 0 && left <= intervalSec && (
        <span className="text-amber-300/90" title="Time until the current candle closes">
          {left >= 3600 ? `${Math.floor(left / 3600)}:${two(Math.floor((left % 3600) / 60))}:${two(left % 60)}` : `${two(Math.floor(left / 60))}:${two(left % 60)}`}
        </span>
      )}
      <span className="text-gray-400" title="Chart time (UTC)">{two(d.getUTCHours())}:{two(d.getUTCMinutes())}:{two(d.getUTCSeconds())} UTC</span>
    </span>
  )
}
