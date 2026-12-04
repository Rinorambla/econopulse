'use client'

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { useLocalStorage } from '@/hooks/useLocalStorage'
import { useAuth } from '@/hooks/useAuth'
import { normalizeSymbol } from '@/lib/symbol-resolver'
import { ECON_BY_SYMBOL } from '@/lib/econ-catalog'
import { createTimeIndex, type TimeIndex } from '@/lib/chart-time-anchor'
import { ALT_TOOL_KEYS, CHART_TOOLS, TOOL_META, TOOL_STEPS, ChartClock, ChartToolRail, ToolIcon, toolHint, type DrawingTool } from './chart-tools'
import {
  createChart,
  CandlestickSeries,
  BarSeries,
  BaselineSeries,
  LineSeries,
  AreaSeries,
  HistogramSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  PriceScaleMode,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type HistogramData,
  type LineData,
  type Time,
  type SeriesType,
  type IPriceLine,
  type Logical,
} from 'lightweight-charts'

// ========== Types ==========
type ChartStyle = 'candle' | 'hollow' | 'heikin' | 'bar' | 'line' | 'area' | 'baseline'
type RangeKey = '1m' | '5m' | '15m' | '30m' | '1H' | '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'MAX'
type IndicatorKey =
  // Trend
  | 'sma20' | 'sma50' | 'sma100' | 'sma200'
  | 'ema9' | 'ema20' | 'ema50' | 'ema200'
  | 'wma20' | 'wma50' | 'hma' | 'dema' | 'tema' | 'vwma'
  | 'alma' | 'kama'
  | 'psar' | 'supertrend'
  | 'ichimoku'
  // Volatility
  | 'bb' | 'keltner' | 'atr' | 'donchian' | 'envelopes' | 'stddev'
  | 'bbwidth' | 'bbpercent' | 'choppiness' | 'histvol'
  // Volume
  | 'volume' | 'vwap' | 'obv' | 'volprofile' | 'vpvr' | 'vpfr' | 'svp'
  | 'mfi' | 'cmf' | 'adl' | 'chaikinosc' | 'forceindex' | 'eom' | 'volcandles'
  // Momentum
  | 'rsi' | 'macd' | 'stochastic' | 'cci' | 'williamsR' | 'mom'
  | 'adx' | 'stochrsi' | 'roc' | 'trix' | 'uo' | 'ao' | 'ppo' | 'aroon' | 'vortex'
  | 'cmo' | 'dpo' | 'coppock' | 'kst' | 'elderray' | 'rvi' | 'fisher' | 'bop'
  | 'cta'
  // Risk & Sentiment (premium composites)
  | 'eqrisk' | 'mktsent'
  // Support/Resistance
  | 'pivots'

interface Bar {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

interface Props {
  symbol?: string
  onSymbolChange?: (sym: string) => void
  height?: number
  className?: string
  activeTool?: DrawingTool
  onToolChange?: (t: DrawingTool) => void
  /** Custom node rendered at the far left of the toolbar (e.g. the symbol search bar). */
  leftSlot?: React.ReactNode
  /** Custom node rendered after the timeframe buttons (e.g. grouped actions menu). */
  rightSlot?: React.ReactNode
  /** Custom node rendered at the start of the bottom bar (e.g. a fullscreen toggle). */
  bottomSlot?: React.ReactNode
  /** Receives an imperative API to capture the chart as an image. */
  onChartApi?: (api: { screenshot: () => HTMLCanvasElement | null }) => void
  /** Color template for the chart engine (axes, grid, crosshair). */
  theme?: ChartThemeKey
}

export type { DrawingTool } from './chart-tools'

// ========== Chart themes (Black / Blue / Grey / White) ==========
export type ChartThemeKey = 'black' | 'blue' | 'grey' | 'white'
interface ChartThemeTokens {
  text: string
  grid: string
  axisBorder: string
  cross: string
  crossLabel: string
  plate: string
}
const CHART_THEMES: Record<ChartThemeKey, ChartThemeTokens> = {
  blue:  { text: '#9ca3af', grid: 'rgba(148,163,184,0.08)', axisBorder: 'rgba(148,163,184,0.15)', cross: 'rgba(148,163,184,0.4)',  crossLabel: '#1e293b', plate: '#1e293b' },
  black: { text: '#a1a1aa', grid: 'rgba(255,255,255,0.06)', axisBorder: 'rgba(255,255,255,0.12)', cross: 'rgba(255,255,255,0.35)', crossLabel: '#27272a', plate: '#18181b' },
  grey:  { text: '#aeb4bd', grid: 'rgba(255,255,255,0.07)', axisBorder: 'rgba(255,255,255,0.14)', cross: 'rgba(255,255,255,0.35)', crossLabel: '#343941', plate: '#2b2f36' },
  white: { text: '#475569', grid: 'rgba(15,23,42,0.08)',    axisBorder: 'rgba(15,23,42,0.18)',    cross: 'rgba(15,23,42,0.35)',    crossLabel: '#475569', plate: '#e2e8f0' },
}

interface DrawPoint { logical: number; price: number; t?: number }
interface Drawing {
  id: number
  tool: DrawingTool
  pts: DrawPoint[]
  color: string
  text?: string
  width?: number
  style?: 'solid' | 'dashed' | 'dotted'
  locked?: boolean
  hidden?: boolean
}
type XY = { x: number; y: number }

// Shortest distance from point (px,py) to the segment (x1,y1)-(x2,y2). Used for
// click hit-testing so the user can select a drawing by clicking near its line.
function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(px - x1, py - y1)
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

// Editable colors offered in the drawing context menu (TradingView-style).
const DRAW_COLORS = ['#3b82f6', '#60a5fa', '#22c55e', '#eab308', '#f97316', '#ef4444', '#a855f7', '#ec4899', '#14b8a6', '#ffffff']
const DRAW_WIDTHS = [1, 2, 3]


const LINE_DASH: Record<string, number[]> = { solid: [], dashed: [7, 5], dotted: [2, 4] }

// Price as printed on drawing labels (more decimals below 1).
function fmtDrawPrice(v: number): string {
  const a = Math.abs(v)
  if (a >= 1000) return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return v.toFixed(a >= 1 || a === 0 ? 2 : 4)
}
function fmtVolume(v: number): string {
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(Math.round(v))
}
// Dark text on light fills (white, yellow), white text otherwise.
function isLightColor(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return false
  const n = parseInt(m[1], 16)
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.62
}

// Shared by every chart on the page, so a drawing copied on one symbol can be
// pasted on another.
let drawingClipboard: Drawing | null = null
// Keyboard shortcuts go to the chart the pointer was last over (multi-chart layouts).
let activeChartToken: object | null = null

type ScaleMode = 'normal' | 'log' | 'percent'
const SCALE_MODE: Record<ScaleMode, PriceScaleMode> = {
  normal: PriceScaleMode.Normal,
  log: PriceScaleMode.Logarithmic,
  percent: PriceScaleMode.Percentage,
}
const QUICK_RANGES: RangeKey[] = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'MAX']
const INTERVAL_SECONDS: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600 }
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
const FIB_EXT_LEVELS = [0, 0.382, 0.618, 1, 1.272, 1.618, 2, 2.618]

// Pro-only indicators: visible in the menu with a lock, usable only on paid plans.
const PREMIUM_INDICATORS: ReadonlySet<IndicatorKey> = new Set<IndicatorKey>(['volprofile', 'vpvr', 'vpfr', 'svp', 'cta', 'eqrisk', 'mktsent'])

// Macro series without intraday ticks: FRED:<id> and DBnomics DBN:<prov>/<ds>/<series>.
const isMacroSymbol = (s: string) => /^(fred|dbn):/i.test(s)

// US Eastern wall-clock parts, for regular vs extended-hours session detection.
const ET_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

const RANGE_OPTS: { key: RangeKey; label: string; range: string; interval: string }[] = [
  // Intraday (TradingView-style) — range picked to respect Yahoo's per-interval limits.
  { key: '1m', label: '1m', range: '1d', interval: '1m' },
  { key: '5m', label: '5m', range: '5d', interval: '5m' },
  { key: '15m', label: '15m', range: '5d', interval: '15m' },
  { key: '30m', label: '30m', range: '1mo', interval: '30m' },
  { key: '1H', label: '1H', range: '3mo', interval: '1h' },
  { key: '1D', label: '1D', range: '1d', interval: '5m' },
  { key: '5D', label: '5D', range: '5d', interval: '30m' },
  { key: '1M', label: '1M', range: '1mo', interval: '1d' },
  { key: '3M', label: '3M', range: '3mo', interval: '1d' },
  { key: '6M', label: '6M', range: '6mo', interval: '1d' },
  { key: 'YTD', label: 'YTD', range: 'ytd', interval: '1d' },
  { key: '1Y', label: '1Y', range: '1y', interval: '1d' },
  { key: '5Y', label: '5Y', range: '5y', interval: '1wk' },
  { key: 'MAX', label: 'MAX', range: 'max', interval: '1mo' },
]

// To draw long moving averages (e.g. SMA/EMA 200) across the WHOLE visible window
// instead of only the right half, we fetch extra "warm-up" history before the
// requested window, compute indicators over the full set, then zoom the view back
// to the requested window. Maps a range key → the larger range to actually fetch.
// Intraday 1D/5D fetch several extra days of intraday bars so a SMA200 (which
// needs 200 prior bars) still spans the entire visible session. MAX needs none.
const WARMUP_FETCH: Partial<Record<RangeKey, string>> = {
  '1m': '5d',
  '5m': '1mo',
  '15m': '1mo',
  '1H': '1y',
  '1D': '5d',
  '5D': '1mo',
  // Daily ranges fetch several years so the user can keep panning back in time
  // without the chart "cutting off" at the selected window's left edge.
  '1M': '2y',
  '3M': '5y',
  '6M': '5y',
  'YTD': '5y',
  '1Y': '5y',
  '5Y': 'max',
}

// Approx seconds covered by the requested window, used to zoom back after warm-up.
const WINDOW_SECONDS: Partial<Record<RangeKey, number>> = {
  '1m': 1 * 86400,
  '5m': 5 * 86400,
  '15m': 5 * 86400,
  '1H': 93 * 86400,
  '1D': 1 * 86400,
  '5D': 5 * 86400,
  '1M': 31 * 86400,
  '3M': 93 * 86400,
  '6M': 186 * 86400,
  '1Y': 372 * 86400,
  '5Y': 5 * 372 * 86400,
}


// Drawing tools surfaced inside the chart toolbar dropdown
const CHART_STYLES: { key: ChartStyle; icon: string; label: string }[] = [
  { key: 'candle', icon: '🕯', label: 'Candles' },
  { key: 'hollow', icon: '◇', label: 'Hollow candles' },
  { key: 'heikin', icon: '⧈', label: 'Heikin Ashi' },
  { key: 'bar', icon: '∥', label: 'Bars (OHLC)' },
  { key: 'line', icon: '📈', label: 'Line' },
  { key: 'area', icon: '📊', label: 'Area' },
  { key: 'baseline', icon: '⚖', label: 'Baseline' },
]
// Distinct colors for multi-symbol compare overlays
const COMPARE_COLORS = ['#f472b6', '#22d3ee', '#a78bfa', '#34d399', '#fbbf24', '#fb7185']

const IND_CATEGORIES: { category: string; items: { key: IndicatorKey; label: string }[] }[] = [
  {
    category: 'Trend',
    items: [
      { key: 'sma20', label: 'SMA 20' },
      { key: 'sma50', label: 'SMA 50' },
      { key: 'sma100', label: 'SMA 100' },
      { key: 'sma200', label: 'SMA 200' },
      { key: 'ema9', label: 'EMA 9' },
      { key: 'ema20', label: 'EMA 20' },
      { key: 'ema50', label: 'EMA 50' },
      { key: 'ema200', label: 'EMA 200' },
      { key: 'wma20', label: 'WMA 20' },
      { key: 'wma50', label: 'WMA 50' },
      { key: 'hma', label: 'Hull MA (16)' },
      { key: 'dema', label: 'DEMA 20' },
      { key: 'tema', label: 'TEMA 20' },
      { key: 'vwma', label: 'VWMA 20' },
      { key: 'alma', label: 'ALMA (9)' },
      { key: 'kama', label: 'Kaufman AMA' },
      { key: 'psar', label: 'Parabolic SAR' },
      { key: 'supertrend', label: 'SuperTrend' },
      { key: 'ichimoku', label: 'Ichimoku' },
      { key: 'cta', label: 'CTA Trend Index' },
    ],
  },
  {
    category: 'Volatility',
    items: [
      { key: 'bb', label: 'Bollinger' },
      { key: 'keltner', label: 'Keltner Ch.' },
      { key: 'donchian', label: 'Donchian' },
      { key: 'envelopes', label: 'MA Envelopes' },
      { key: 'atr', label: 'ATR (14)' },
      { key: 'stddev', label: 'Std Dev (20)' },
      { key: 'bbwidth', label: 'Bollinger Bandwidth' },
      { key: 'bbpercent', label: 'Bollinger %B' },
      { key: 'choppiness', label: 'Choppiness Index' },
      { key: 'histvol', label: 'Historical Volatility' },
    ],
  },
  {
    category: 'Volume',
    items: [
      { key: 'volume', label: 'Volume' },
      { key: 'vwap', label: 'VWAP' },
      { key: 'obv', label: 'OBV' },
      { key: 'volprofile', label: 'Volume Profile' },
      { key: 'vpvr', label: 'Vol Profile · Visible Range' },
      { key: 'vpfr', label: 'Vol Profile · Fixed Range' },
      { key: 'svp', label: 'Vol Profile · Sessions' },
      { key: 'mfi', label: 'Money Flow (MFI)' },
      { key: 'cmf', label: 'Chaikin MF' },
      { key: 'adl', label: 'Accum/Dist' },
      { key: 'chaikinosc', label: 'Chaikin Osc.' },
      { key: 'forceindex', label: 'Force Index' },
      { key: 'eom', label: 'Ease of Movement' },
      { key: 'volcandles', label: 'Volume Candles' },
    ],
  },
  {
    category: 'Momentum',
    items: [
      { key: 'rsi', label: 'RSI (14)' },
      { key: 'macd', label: 'MACD' },
      { key: 'stochastic', label: 'Stochastic' },
      { key: 'stochrsi', label: 'Stoch RSI' },
      { key: 'cci', label: 'CCI (20)' },
      { key: 'williamsR', label: 'Williams %R' },
      { key: 'mom', label: 'Momentum' },
      { key: 'roc', label: 'ROC (12)' },
      { key: 'adx', label: 'ADX / DMI' },
      { key: 'aroon', label: 'Aroon (25)' },
      { key: 'ao', label: 'Awesome Osc.' },
      { key: 'ppo', label: 'PPO' },
      { key: 'trix', label: 'TRIX' },
      { key: 'uo', label: 'Ultimate Osc.' },
      { key: 'vortex', label: 'Vortex' },
      { key: 'cmo', label: 'Chande Momentum' },
      { key: 'dpo', label: 'Detrended Price Osc.' },
      { key: 'coppock', label: 'Coppock Curve' },
      { key: 'kst', label: 'Know Sure Thing' },
      { key: 'elderray', label: 'Elder Ray' },
      { key: 'rvi', label: 'Relative Vigor (RVI)' },
      { key: 'fisher', label: 'Fisher Transform' },
      { key: 'bop', label: 'Balance of Power' },
    ],
  },
  {
    category: 'Risk & Sentiment',
    items: [
      { key: 'eqrisk', label: 'Equity Risk Index' },
      { key: 'mktsent', label: 'Market Sentiment' },
    ],
  },
  {
    category: 'S / R',
    items: [
      { key: 'pivots', label: 'Pivot Points' },
    ],
  },
]

// ========== Per-indicator customization ==========
// User-editable settings for every indicator: colors, period/length, line width,
// line style, multiplier/std-dev and overbought/oversold guide levels. Only the
// fields present in an indicator's defaults are shown in its settings panel.
type IndicatorConfig = {
  visible: boolean
  color: string
  color2?: string
  color3?: string
  period?: number
  period2?: number
  period3?: number
  mult?: number
  width: 1 | 2 | 3 | 4
  style: LineStyle
  ob?: number
  os?: number
}

const IND_DEFAULTS: Partial<Record<IndicatorKey, IndicatorConfig>> = {
  // ── Trend ──
  sma20: { visible: true, color: '#f59e0b', period: 20, width: 1, style: LineStyle.Solid },
  sma50: { visible: true, color: '#a855f7', period: 50, width: 1, style: LineStyle.Solid },
  sma100: { visible: true, color: '#06b6d4', period: 100, width: 1, style: LineStyle.Solid },
  sma200: { visible: true, color: '#ef4444', period: 200, width: 2, style: LineStyle.Solid },
  ema9: { visible: true, color: '#34d399', period: 9, width: 1, style: LineStyle.Dashed },
  ema20: { visible: true, color: '#06b6d4', period: 20, width: 1, style: LineStyle.Dashed },
  ema50: { visible: true, color: '#f472b6', period: 50, width: 1, style: LineStyle.Dashed },
  ema200: { visible: true, color: '#fb923c', period: 200, width: 2, style: LineStyle.Dashed },
  wma20: { visible: true, color: '#eab308', period: 20, width: 1, style: LineStyle.Solid },
  wma50: { visible: true, color: '#84cc16', period: 50, width: 1, style: LineStyle.Solid },
  hma: { visible: true, color: '#22d3ee', period: 16, width: 2, style: LineStyle.Solid },
  dema: { visible: true, color: '#c084fc', period: 20, width: 1, style: LineStyle.Solid },
  tema: { visible: true, color: '#fb7185', period: 20, width: 1, style: LineStyle.Solid },
  vwma: { visible: true, color: '#38bdf8', period: 20, width: 1, style: LineStyle.Solid },
  alma: { visible: true, color: '#f59e0b', period: 9, width: 1, style: LineStyle.Solid },
  kama: { visible: true, color: '#a3e635', period: 10, width: 1, style: LineStyle.Solid },
  psar: { visible: true, color: '#e879f9', width: 2, style: LineStyle.Dotted },
  supertrend: { visible: true, color: '#22c55e', color2: '#ef4444', period: 10, mult: 3, width: 2, style: LineStyle.Solid },
  ichimoku: { visible: true, color: '#2563eb', color2: '#dc2626', period: 9, period2: 26, period3: 52, width: 1, style: LineStyle.Solid },
  // ── Volatility ──
  bb: { visible: true, color: '#a855f7', period: 20, mult: 2, width: 1, style: LineStyle.Solid },
  keltner: { visible: true, color: '#22d3ee', period: 20, period2: 10, mult: 1.5, width: 1, style: LineStyle.Solid },
  donchian: { visible: true, color: '#fbbf24', period: 20, width: 1, style: LineStyle.Solid },
  envelopes: { visible: true, color: '#60a5fa', period: 20, mult: 2.5, width: 1, style: LineStyle.Solid },
  atr: { visible: true, color: '#fb923c', period: 14, width: 1, style: LineStyle.Solid },
  stddev: { visible: true, color: '#94a3b8', period: 20, width: 1, style: LineStyle.Solid },
  bbwidth: { visible: true, color: '#a855f7', period: 20, mult: 2, width: 1, style: LineStyle.Solid },
  bbpercent: { visible: true, color: '#60a5fa', period: 20, mult: 2, ob: 1, os: 0, width: 1, style: LineStyle.Solid },
  choppiness: { visible: true, color: '#eab308', period: 14, ob: 61.8, os: 38.2, width: 1, style: LineStyle.Solid },
  histvol: { visible: true, color: '#f87171', period: 20, width: 1, style: LineStyle.Solid },
  // ── Volume ──
  volume: { visible: true, color: '#089981', color2: '#f23645', width: 1, style: LineStyle.Solid },
  vwap: { visible: true, color: '#ec4899', width: 1, style: LineStyle.Dotted },
  obv: { visible: true, color: '#22d3ee', width: 1, style: LineStyle.Solid },
  mfi: { visible: true, color: '#10b981', period: 14, ob: 80, os: 20, width: 1, style: LineStyle.Solid },
  cmf: { visible: true, color: '#22c55e', color2: '#ef4444', period: 20, width: 1, style: LineStyle.Solid },
  adl: { visible: true, color: '#60a5fa', width: 1, style: LineStyle.Solid },
  chaikinosc: { visible: true, color: '#22c55e', color2: '#ef4444', width: 1, style: LineStyle.Solid },
  forceindex: { visible: true, color: '#22c55e', color2: '#ef4444', period: 13, width: 1, style: LineStyle.Solid },
  eom: { visible: true, color: '#38bdf8', period: 14, width: 1, style: LineStyle.Solid },
  // ── Momentum ──
  rsi: { visible: true, color: '#8b5cf6', period: 14, ob: 70, os: 30, width: 1, style: LineStyle.Solid },
  macd: { visible: true, color: '#3b82f6', color2: '#f97316', period: 12, period2: 26, period3: 9, width: 1, style: LineStyle.Solid },
  stochastic: { visible: true, color: '#06b6d4', color2: '#f97316', period: 14, period2: 3, ob: 80, os: 20, width: 1, style: LineStyle.Solid },
  stochrsi: { visible: true, color: '#06b6d4', color2: '#f97316', period: 14, ob: 80, os: 20, width: 1, style: LineStyle.Solid },
  cci: { visible: true, color: '#14b8a6', period: 20, width: 1, style: LineStyle.Solid },
  williamsR: { visible: true, color: '#f43f5e', period: 14, width: 1, style: LineStyle.Solid },
  mom: { visible: true, color: '#a78bfa', period: 10, width: 1, style: LineStyle.Solid },
  roc: { visible: true, color: '#a78bfa', period: 12, width: 1, style: LineStyle.Solid },
  adx: { visible: true, color: '#eab308', color2: '#22c55e', color3: '#ef4444', period: 14, width: 2, style: LineStyle.Solid },
  aroon: { visible: true, color: '#22c55e', color2: '#ef4444', period: 25, width: 1, style: LineStyle.Solid },
  ao: { visible: true, color: '#22c55e', color2: '#ef4444', width: 1, style: LineStyle.Solid },
  ppo: { visible: true, color: '#3b82f6', period: 12, period2: 26, width: 1, style: LineStyle.Solid },
  trix: { visible: true, color: '#f472b6', period: 15, width: 1, style: LineStyle.Solid },
  uo: { visible: true, color: '#14b8a6', period: 7, period2: 14, period3: 28, width: 1, style: LineStyle.Solid },
  vortex: { visible: true, color: '#22c55e', color2: '#ef4444', period: 14, width: 1, style: LineStyle.Solid },
  cmo: { visible: true, color: '#c084fc', period: 14, ob: 50, os: -50, width: 1, style: LineStyle.Solid },
  dpo: { visible: true, color: '#f472b6', period: 20, width: 1, style: LineStyle.Solid },
  coppock: { visible: true, color: '#14b8a6', period: 14, period2: 11, period3: 10, width: 1, style: LineStyle.Solid },
  kst: { visible: true, color: '#3b82f6', color2: '#f97316', width: 1, style: LineStyle.Solid },
  elderray: { visible: true, color: '#22c55e', color2: '#ef4444', period: 13, width: 1, style: LineStyle.Solid },
  rvi: { visible: true, color: '#06b6d4', color2: '#f97316', period: 10, width: 1, style: LineStyle.Solid },
  fisher: { visible: true, color: '#a78bfa', color2: '#f97316', period: 9, width: 1, style: LineStyle.Solid },
  bop: { visible: true, color: '#22d3ee', width: 1, style: LineStyle.Solid },
  cta: { visible: true, color: '#38bdf8', period: 10, period2: 50, ob: 60, os: -60, width: 2, style: LineStyle.Solid },
  volcandles: { visible: true, color: '#089981', color2: '#f23645', period: 20, width: 1, style: LineStyle.Solid },
  // ── Risk & Sentiment ──
  eqrisk: { visible: true, color: '#f43f5e', period: 200, period2: 14, ob: 75, os: 25, width: 2, style: LineStyle.Solid },
  mktsent: { visible: true, color: '#38bdf8', period: 14, ob: 60, os: -60, width: 2, style: LineStyle.Solid },
}

// Friendly labels for the numeric "length" fields, per indicator (falls back to generic).
const IND_FIELD_LABELS: Partial<Record<IndicatorKey, { period?: string; period2?: string; period3?: string; mult?: string }>> = {
  supertrend: { period: 'ATR Length', mult: 'Multiplier' },
  ichimoku: { period: 'Tenkan', period2: 'Kijun', period3: 'Senkou B' },
  bb: { period: 'Length', mult: 'Std Dev' },
  keltner: { period: 'EMA Length', period2: 'ATR Length', mult: 'Multiplier' },
  envelopes: { period: 'Length', mult: 'Percent' },
  macd: { period: 'Fast', period2: 'Slow', period3: 'Signal' },
  stochastic: { period: '%K Length', period2: '%D Smooth' },
  ppo: { period: 'Fast', period2: 'Slow' },
  uo: { period: 'Fast', period2: 'Mid', period3: 'Slow' },
  cta: { period: 'Fast EMA', period2: 'Slow EMA' },
  volcandles: { period: 'Volume avg length' },
  eqrisk: { period: 'Trend SMA', period2: 'RSI Length' },
  mktsent: { period: 'Lookback' },
}

const DEFAULT_IND_CONFIG: IndicatorConfig = { visible: true, color: '#8b5cf6', width: 1, style: LineStyle.Solid }

// ========== TA Helpers ==========
// Guard against corrupt timestamps in upstream data (e.g. a MAX-range bar that
// decodes to year 16886, which makes lightweight-charts throw "Invalid date
// string" and blanks the whole chart). Accept only epoch-seconds between
// 1970-01-01 and ~1 week in the future.
function isSaneEpoch(tSec: number): boolean {
  return Number.isFinite(tSec) && tSec > 0 && tSec < (Date.now() / 1000 + 7 * 86400)
}

function computeSMA(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = []
  let sum = 0
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i]
    if (i >= period) sum -= closes[i - period]
    out.push(i >= period - 1 ? sum / period : null)
  }
  return out
}

function computeEMA(closes: number[], period: number): (number | null)[] {
  const k = 2 / (period + 1)
  const out: (number | null)[] = []
  let prev: number | null = null
  for (let i = 0; i < closes.length; i++) {
    if (prev === null) {
      // Use SMA for first value
      if (i < period - 1) { out.push(null); continue }
      let s = 0; for (let j = i - period + 1; j <= i; j++) s += closes[j]
      prev = s / period
    } else {
      prev = closes[i] * k + prev * (1 - k)
    }
    out.push(prev)
  }
  return out
}

function computeBB(closes: number[], period = 20, mult = 2) {
  const basis = computeSMA(closes, period)
  const upper: (number | null)[] = []
  const lower: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1 || basis[i] === null) { upper.push(null); lower.push(null); continue }
    const slice = closes.slice(i - period + 1, i + 1)
    const mean = basis[i]!
    const variance = slice.reduce((s, v) => s + (v - mean) ** 2, 0) / period
    const sd = Math.sqrt(variance)
    upper.push(mean + mult * sd)
    lower.push(mean - mult * sd)
  }
  return { basis, upper, lower }
}

function computeVWAP(bars: Bar[]): (number | null)[] {
  const out: (number | null)[] = []
  let cumTPV = 0, cumVol = 0
  let lastDay = -1
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const d = new Date(b.time * 1000)
    const dayKey = d.getUTCFullYear() * 400 + d.getUTCMonth() * 32 + d.getUTCDate()
    if (dayKey !== lastDay) { cumTPV = 0; cumVol = 0; lastDay = dayKey }
    const tp = (b.high + b.low + b.close) / 3
    cumTPV += tp * b.volume
    cumVol += b.volume
    out.push(cumVol > 0 ? cumTPV / cumVol : null)
  }
  return out
}

// Additional TA helpers
function computeATR(bars: Bar[], period = 14): (number | null)[] {
  const trs: number[] = []
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    if (i === 0) { trs.push(b.high - b.low); continue }
    const pc = bars[i - 1].close
    trs.push(Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)))
  }
  const out: (number | null)[] = []
  let prev: number | null = null
  const k = 2 / (period + 1)
  for (let i = 0; i < trs.length; i++) {
    if (prev === null) {
      if (i < period - 1) { out.push(null); continue }
      let s = 0; for (let j = i - period + 1; j <= i; j++) s += trs[j]
      prev = s / period
    } else {
      prev = trs[i] * k + prev * (1 - k)
    }
    out.push(prev)
  }
  return out
}

function computeKeltner(bars: Bar[], emaPeriod = 20, atrPeriod = 10, mult = 1.5) {
  const closes = bars.map(b => b.close)
  const basis = computeEMA(closes, emaPeriod)
  const atrVals = computeATR(bars, atrPeriod)
  const upper: (number | null)[] = []
  const lower: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    if (basis[i] === null || atrVals[i] === null) { upper.push(null); lower.push(null); continue }
    upper.push(basis[i]! + mult * atrVals[i]!)
    lower.push(basis[i]! - mult * atrVals[i]!)
  }
  return { basis, upper, lower }
}

function computeDonchian(bars: Bar[], period = 20) {
  const upper: (number | null)[] = []
  const lower: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) { upper.push(null); lower.push(null); continue }
    let hi = -Infinity, lo = Infinity
    for (let j = i - period + 1; j <= i; j++) { hi = Math.max(hi, bars[j].high); lo = Math.min(lo, bars[j].low) }
    upper.push(hi); lower.push(lo)
  }
  return { upper, lower }
}

function computeRSI(closes: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = [null]
  const gains: number[] = []
  const losses: number[] = []
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1]
    gains.push(d > 0 ? d : 0)
    losses.push(d < 0 ? -d : 0)
    if (i < period) { out.push(null); continue }
    if (i === period) {
      const ag = gains.reduce((s, v) => s + v, 0) / period
      const al = losses.reduce((s, v) => s + v, 0) / period
      out.push(al === 0 ? 100 : 100 - 100 / (1 + ag / al))
    } else {
      const prevRsi = out[i - 1]
      if (prevRsi === null) { out.push(null); continue }
      // Wilder smoothing
      const prevAg = (() => { let ag = gains.slice(0, period).reduce((s, v) => s + v, 0) / period; for (let k = period; k < gains.length; k++) ag = (ag * (period - 1) + gains[k]) / period; return ag })()
      const prevAl = (() => { let al = losses.slice(0, period).reduce((s, v) => s + v, 0) / period; for (let k = period; k < losses.length; k++) al = (al * (period - 1) + losses[k]) / period; return al })()
      out.push(prevAl === 0 ? 100 : 100 - 100 / (1 + prevAg / prevAl))
    }
  }
  return out
}

function computeMACD(closes: number[], fast = 12, slow = 26, signal = 9) {
  const emaFast = computeEMA(closes, fast)
  const emaSlow = computeEMA(closes, slow)
  const macdLine: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    if (emaFast[i] === null || emaSlow[i] === null) { macdLine.push(null); continue }
    macdLine.push(emaFast[i]! - emaSlow[i]!)
  }
  const nonNullMacd = macdLine.filter(v => v !== null) as number[]
  const sigLine = computeEMA(nonNullMacd, signal)
  const sigPadLen = macdLine.length - nonNullMacd.length
  const sigFull: (number | null)[] = Array(sigPadLen).fill(null).concat(sigLine)
  const histogram: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    if (macdLine[i] === null || sigFull[i] === null) { histogram.push(null); continue }
    histogram.push(macdLine[i]! - sigFull[i]!)
  }
  return { macdLine, signal: sigFull, histogram }
}

function computeStochastic(bars: Bar[], kPeriod = 14, dPeriod = 3) {
  const kLine: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    if (i < kPeriod - 1) { kLine.push(null); continue }
    let hi = -Infinity, lo = Infinity
    for (let j = i - kPeriod + 1; j <= i; j++) {
      hi = Math.max(hi, bars[j].high)
      lo = Math.min(lo, bars[j].low)
    }
    const range = hi - lo
    kLine.push(range === 0 ? 50 : ((bars[i].close - lo) / range) * 100)
  }
  const nonNullK = kLine.filter(v => v !== null) as number[]
  const dRaw = computeSMA(nonNullK, dPeriod)
  const dLine: (number | null)[] = Array(kLine.length - nonNullK.length).fill(null).concat(dRaw)
  return { kLine, dLine }
}

function computeCCI(bars: Bar[], period = 20): (number | null)[] {
  const tps = bars.map(b => (b.high + b.low + b.close) / 3)
  const out: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) { out.push(null); continue }
    const slice = tps.slice(i - period + 1, i + 1)
    const mean = slice.reduce((s, v) => s + v, 0) / period
    const md = slice.reduce((s, v) => s + Math.abs(v - mean), 0) / period
    out.push(md === 0 ? 0 : (tps[i] - mean) / (0.015 * md))
  }
  return out
}

function computeWilliamsR(bars: Bar[], period = 14): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) { out.push(null); continue }
    let hi = -Infinity, lo = Infinity
    for (let j = i - period + 1; j <= i; j++) {
      hi = Math.max(hi, bars[j].high)
      lo = Math.min(lo, bars[j].low)
    }
    const range = hi - lo
    out.push(range === 0 ? -50 : ((hi - bars[i].close) / range) * -100)
  }
  return out
}

function computeMomentum(closes: number[], period = 10): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    if (i < period) { out.push(null); continue }
    out.push(closes[i] - closes[i - period])
  }
  return out
}

function computeOBV(bars: Bar[]): number[] {
  const out: number[] = [0]
  for (let i = 1; i < bars.length; i++) {
    if (bars[i].close > bars[i - 1].close) out.push(out[i - 1] + bars[i].volume)
    else if (bars[i].close < bars[i - 1].close) out.push(out[i - 1] - bars[i].volume)
    else out.push(out[i - 1])
  }
  return out
}

function computeIchimoku(bars: Bar[], tenkan = 9, kijun = 26, senkou = 52) {
  const midHL = (list: Bar[], p: number, i: number): number | null => {
    if (i < p - 1) return null
    let hi = -Infinity, lo = Infinity
    for (let j = i - p + 1; j <= i; j++) { hi = Math.max(hi, list[j].high); lo = Math.min(lo, list[j].low) }
    return (hi + lo) / 2
  }
  const tenkanSen: (number | null)[] = []
  const kijunSen: (number | null)[] = []
  const senkouA: (number | null)[] = []
  const senkouB: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    const t = midHL(bars, tenkan, i); tenkanSen.push(t)
    const k = midHL(bars, kijun, i); kijunSen.push(k)
    senkouA.push(t !== null && k !== null ? (t + k) / 2 : null)
    senkouB.push(midHL(bars, senkou, i))
  }
  return { tenkanSen, kijunSen, senkouA, senkouB }
}

function computePivots(bars: Bar[]): { pp: number; s1: number; s2: number; s3: number; r1: number; r2: number; r3: number } | null {
  if (bars.length < 2) return null
  const prev = bars[bars.length - 2]
  const pp = (prev.high + prev.low + prev.close) / 3
  return {
    pp,
    s1: 2 * pp - prev.high, s2: pp - (prev.high - prev.low), s3: prev.low - 2 * (prev.high - pp),
    r1: 2 * pp - prev.low, r2: pp + (prev.high - prev.low), r3: prev.high + 2 * (pp - prev.low),
  }
}

// Volume Profile: bin volume by price level, return POC (point of control) and the
// value area (price band containing ~70% of traded volume).
function computeVolumeProfile(bars: Bar[], bins = 24): {
  poc: number; vah: number; val: number;
  levels: { price: number; volume: number }[]; maxVolume: number;
} | null {
  if (bars.length < 5) return null
  let lo = Infinity, hi = -Infinity
  for (const b of bars) { if (b.low < lo) lo = b.low; if (b.high > hi) hi = b.high }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null
  const step = (hi - lo) / bins
  const vol = new Array(bins).fill(0)
  for (const b of bars) {
    const tp = (b.high + b.low + b.close) / 3
    let idx = Math.floor((tp - lo) / step)
    if (idx < 0) idx = 0
    if (idx >= bins) idx = bins - 1
    vol[idx] += b.volume
  }
  const levels = vol.map((v, i) => ({ price: lo + (i + 0.5) * step, volume: v }))
  let pocIdx = 0
  for (let i = 1; i < bins; i++) if (vol[i] > vol[pocIdx]) pocIdx = i
  const totalVol = vol.reduce((s, v) => s + v, 0)
  // Expand from POC until 70% of volume is captured → value area.
  let lower = pocIdx, upper = pocIdx, acc = vol[pocIdx]
  const target = totalVol * 0.7
  while (acc < target && (lower > 0 || upper < bins - 1)) {
    const below = lower > 0 ? vol[lower - 1] : -1
    const above = upper < bins - 1 ? vol[upper + 1] : -1
    if (above >= below) { upper++; acc += vol[upper] }
    else { lower--; acc += vol[lower] }
  }
  return {
    poc: lo + (pocIdx + 0.5) * step,
    vah: lo + (upper + 1) * step,
    val: lo + lower * step,
    levels,
    maxVolume: vol[pocIdx] || 1,
  }
}

// ===== Extended TA helpers (extra moving averages, trend, momentum, volume) =====
function computeWMA(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = []
  const denom = (period * (period + 1)) / 2
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) { out.push(null); continue }
    let sum = 0
    for (let j = 0; j < period; j++) sum += closes[i - period + 1 + j] * (j + 1)
    out.push(sum / denom)
  }
  return out
}

// EMA over a sparse series that may contain nulls (skips leading nulls).
function emaOfNullable(vals: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = []
  const k = 2 / (period + 1)
  let prev: number | null = null
  let seeded = false
  const buf: number[] = []
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i]
    if (v === null) { out.push(null); continue }
    if (!seeded) {
      buf.push(v)
      if (buf.length < period) { out.push(null); continue }
      prev = buf.reduce((s, x) => s + x, 0) / period
      seeded = true
      out.push(prev)
    } else {
      prev = v * k + (prev as number) * (1 - k)
      out.push(prev)
    }
  }
  return out
}

function computeHMA(closes: number[], period = 16): (number | null)[] {
  const half = Math.max(1, Math.round(period / 2))
  const sqrtP = Math.max(1, Math.round(Math.sqrt(period)))
  const wmaHalf = computeWMA(closes, half)
  const wmaFull = computeWMA(closes, period)
  const diff = closes.map((_, i) =>
    wmaHalf[i] !== null && wmaFull[i] !== null ? 2 * (wmaHalf[i] as number) - (wmaFull[i] as number) : null
  )
  // WMA of a nullable series → compute only over the valid tail.
  const out: (number | null)[] = new Array(closes.length).fill(null)
  const validStart = diff.findIndex(v => v !== null)
  if (validStart === -1) return out
  const tail = diff.slice(validStart).map(v => v as number)
  const wmaTail = computeWMA(tail, sqrtP)
  for (let i = 0; i < wmaTail.length; i++) out[validStart + i] = wmaTail[i]
  return out
}

function computeDEMA(closes: number[], period = 20): (number | null)[] {
  const ema = computeEMA(closes, period)
  const emaOfEma = emaOfNullable(ema, period)
  return closes.map((_, i) =>
    ema[i] !== null && emaOfEma[i] !== null ? 2 * (ema[i] as number) - (emaOfEma[i] as number) : null
  )
}

function computeTEMA(closes: number[], period = 20): (number | null)[] {
  const e1 = computeEMA(closes, period)
  const e2 = emaOfNullable(e1, period)
  const e3 = emaOfNullable(e2, period)
  return closes.map((_, i) =>
    e1[i] !== null && e2[i] !== null && e3[i] !== null
      ? 3 * (e1[i] as number) - 3 * (e2[i] as number) + (e3[i] as number)
      : null
  )
}

function computeVWMA(bars: Bar[], period = 20): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) { out.push(null); continue }
    let pv = 0, vv = 0
    for (let j = i - period + 1; j <= i; j++) { pv += bars[j].close * bars[j].volume; vv += bars[j].volume }
    out.push(vv > 0 ? pv / vv : null)
  }
  return out
}

// Parabolic SAR (Wilder). Returns the stop-and-reverse dots per bar.
function computePSAR(bars: Bar[], step = 0.02, maxStep = 0.2): (number | null)[] {
  if (bars.length < 2) return bars.map(() => null)
  const out: (number | null)[] = [null]
  let uptrend = bars[1].close >= bars[0].close
  let af = step
  let ep = uptrend ? bars[0].high : bars[0].low
  let sar = uptrend ? bars[0].low : bars[0].high
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i]
    sar = sar + af * (ep - sar)
    if (uptrend) {
      sar = Math.min(sar, bars[i - 1].low, i >= 2 ? bars[i - 2].low : bars[i - 1].low)
      if (b.high > ep) { ep = b.high; af = Math.min(af + step, maxStep) }
      if (b.low < sar) { uptrend = false; sar = ep; ep = b.low; af = step }
    } else {
      sar = Math.max(sar, bars[i - 1].high, i >= 2 ? bars[i - 2].high : bars[i - 1].high)
      if (b.low < ep) { ep = b.low; af = Math.min(af + step, maxStep) }
      if (b.high > sar) { uptrend = true; sar = ep; ep = b.high; af = step }
    }
    out.push(sar)
  }
  return out
}

// SuperTrend (ATR-based). Returns the trailing line plus its trend direction.
function computeSuperTrend(bars: Bar[], period = 10, mult = 3): { line: (number | null)[]; up: boolean[] } {
  const atr = computeATR(bars, period)
  const line: (number | null)[] = []
  const up: boolean[] = []
  let prevUpper = NaN, prevLower = NaN, prevSt = NaN, trendUp = true
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const a = atr[i]
    if (a === null) { line.push(null); up.push(true); prevSt = NaN; continue }
    const mid = (b.high + b.low) / 2
    let upper = mid + mult * a
    let lower = mid - mult * a
    if (!Number.isNaN(prevUpper)) upper = upper < prevUpper || bars[i - 1].close > prevUpper ? upper : prevUpper
    if (!Number.isNaN(prevLower)) lower = lower > prevLower || bars[i - 1].close < prevLower ? lower : prevLower
    if (Number.isNaN(prevSt)) {
      trendUp = b.close >= mid
    } else if (prevSt === prevUpper) {
      trendUp = b.close > upper ? true : false
    } else {
      trendUp = b.close < lower ? false : true
    }
    const st = trendUp ? lower : upper
    line.push(st)
    up.push(trendUp)
    prevUpper = upper; prevLower = lower; prevSt = st
  }
  return { line, up }
}

// Moving-average envelopes (% bands around an SMA).
function computeEnvelopes(closes: number[], period = 20, pct = 2.5): { basis: (number | null)[]; upper: (number | null)[]; lower: (number | null)[] } {
  const basis = computeSMA(closes, period)
  const upper = basis.map(v => v === null ? null : v * (1 + pct / 100))
  const lower = basis.map(v => v === null ? null : v * (1 - pct / 100))
  return { basis, upper, lower }
}

// Rolling standard deviation (sub-panel).
function computeStdDev(closes: number[], period = 20): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) { out.push(null); continue }
    const slice = closes.slice(i - period + 1, i + 1)
    const mean = slice.reduce((s, v) => s + v, 0) / period
    const variance = slice.reduce((s, v) => s + (v - mean) ** 2, 0) / period
    out.push(Math.sqrt(variance))
  }
  return out
}

// ===== Additional indicator helpers (extended pack) =====
// Arnaud Legoux Moving Average — Gaussian-weighted MA that reduces lag/noise.
function computeALMA(closes: number[], period = 9, offset = 0.85, sigma = 6): (number | null)[] {
  const out: (number | null)[] = []
  const m = offset * (period - 1)
  const s = period / sigma
  const w: number[] = []
  let norm = 0
  for (let i = 0; i < period; i++) { const v = Math.exp(-((i - m) ** 2) / (2 * s * s)); w.push(v); norm += v }
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) { out.push(null); continue }
    let sum = 0
    for (let j = 0; j < period; j++) sum += closes[i - period + 1 + j] * w[j]
    out.push(sum / norm)
  }
  return out
}

// Kaufman Adaptive Moving Average — speeds up in trends, slows down in noise.
function computeKAMA(closes: number[], period = 10, fast = 2, slow = 30): (number | null)[] {
  const out: (number | null)[] = []
  const fastSC = 2 / (fast + 1)
  const slowSC = 2 / (slow + 1)
  let prev: number | null = null
  for (let i = 0; i < closes.length; i++) {
    if (i < period) { out.push(null); continue }
    const change = Math.abs(closes[i] - closes[i - period])
    let vol = 0
    for (let j = i - period + 1; j <= i; j++) vol += Math.abs(closes[j] - closes[j - 1])
    const er = vol === 0 ? 0 : change / vol
    const sc = (er * (fastSC - slowSC) + slowSC) ** 2
    if (prev === null) prev = closes[i - 1]
    prev = prev + sc * (closes[i] - prev)
    out.push(prev)
  }
  return out
}

// Chande Momentum Oscillator (-100..100).
function computeCMO(closes: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    if (i < period) { out.push(null); continue }
    let up = 0, dn = 0
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - closes[j - 1]
      if (d > 0) up += d; else dn -= d
    }
    const sum = up + dn
    out.push(sum === 0 ? 0 : ((up - dn) / sum) * 100)
  }
  return out
}

// CTA Trend Index (-100..+100): replicates managed-futures trend positioning.
// Averages three EMA-crossover signals at increasing horizons (f/s, 2f/2s, 4f/4s);
// each signal is the fast-slow spread scaled so a ±5% spread = full position.
function computeCTA(closes: number[], fast = 10, slow = 50): (number | null)[] {
  const pairs: [number, number][] = [[fast, slow], [fast * 2, slow * 2], [fast * 4, slow * 4]]
  const emas = pairs.map(([f, s]) => [computeEMA(closes, f), computeEMA(closes, s)] as const)
  return closes.map((_, i) => {
    let sum = 0, cnt = 0
    for (const [ef, es] of emas) {
      const f = ef[i], s = es[i]
      if (f == null || s == null || !s) continue
      const sig = Math.max(-1, Math.min(1, ((f - s) / s) / 0.05))
      sum += sig; cnt++
    }
    return cnt ? (sum / cnt) * 100 : null
  })
}

// Equity Risk Index (0-100): composite risk gauge blending trend extension,
// rolling drawdown, RSI extremity, realized volatility and loss of long trend.
// High readings flag euphoric/stressed tape; low readings flag calm uptrends.
function computeEquityRisk(bars: Bar[], smaPeriod = 200, rsiPeriod = 14): (number | null)[] {
  const closes = bars.map(b => b.close)
  const sma = computeSMA(closes, smaPeriod)
  const rsi = computeRSI(closes, rsiPeriod)
  const hv = computeHistVol(closes, 20)
  const look = 252
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    const s = sma[i], r = rsi[i]
    if (s == null || r == null || !s) { out.push(null); continue }
    let peak = -Infinity
    for (let j = Math.max(0, i - look + 1); j <= i; j++) peak = Math.max(peak, closes[j])
    const ext = Math.max(-1, Math.min(1, ((closes[i] - s) / s) / 0.25))
    const extRisk = ext > 0 ? ext : 0
    const ddRisk = peak > 0 ? Math.min(1, ((peak - closes[i]) / peak) / 0.2) : 0
    const rsiRisk = r > 70 ? (r - 70) / 30 : r < 30 ? (30 - r) / 30 : 0
    const v = hv[i]
    const volRisk = v != null ? Math.max(0, Math.min(1, (v - 15) / 45)) : 0
    const belowTrend = closes[i] < s ? 0.5 : 0
    const score = extRisk * 22 + ddRisk * 26 + rsiRisk * 16 + volRisk * 26 + belowTrend * 20
    out.push(Math.max(0, Math.min(100, score)))
  }
  return out
}

// Market Sentiment (-100..+100): blends centered RSI, EMA 12/26 spread, rate of
// change and up/down volume pressure into a single bull/bear sentiment line.
function computeMarketSentiment(bars: Bar[], period = 14): (number | null)[] {
  const closes = bars.map(b => b.close)
  const rsi = computeRSI(closes, period)
  const emaF = computeEMA(closes, 12)
  const emaS = computeEMA(closes, 26)
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    const r = rsi[i]
    if (r == null) { out.push(null); continue }
    const rsiSig = (r - 50) / 50
    const f = emaF[i], s = emaS[i]
    const macdSig = f != null && s != null && s ? Math.max(-1, Math.min(1, ((f - s) / s) / 0.03)) : 0
    const base = closes[i - period]
    const rocSig = i >= period && base ? Math.max(-1, Math.min(1, ((closes[i] - base) / base) * 10)) : 0
    let upV = 0, dnV = 0
    for (let j = Math.max(1, i - period + 1); j <= i; j++) {
      const d = closes[j] - closes[j - 1]
      if (d > 0) upV += bars[j].volume || 0; else if (d < 0) dnV += bars[j].volume || 0
    }
    const volSig = upV + dnV > 0 ? (upV - dnV) / (upV + dnV) : 0
    out.push(Math.max(-100, Math.min(100, rsiSig * 35 + macdSig * 30 + rocSig * 20 + volSig * 15)))
  }
  return out
}

// Detrended Price Oscillator — removes trend to highlight cycles.
function computeDPO(closes: number[], period = 20): (number | null)[] {
  const sma = computeSMA(closes, period)
  const shift = Math.floor(period / 2) + 1
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    const s = sma[i - shift]
    out.push(i - shift >= 0 && s != null ? closes[i] - s : null)
  }
  return out
}

// Coppock Curve — WMA(10) of (ROC14 + ROC11). Long-term momentum.
function computeCoppock(closes: number[], roc1 = 14, roc2 = 11, wma = 10): (number | null)[] {
  const roc = (p: number) => closes.map((c, i) => i >= p ? ((c - closes[i - p]) / closes[i - p]) * 100 : null)
  const r1 = roc(roc1), r2 = roc(roc2)
  const sum: number[] = closes.map((_, i) => (r1[i] ?? 0) + (r2[i] ?? 0))
  const valid = closes.map((_, i) => r1[i] != null && r2[i] != null)
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    if (i < wma - 1 || !valid[i]) { out.push(null); continue }
    let num = 0, den = 0, ok = true
    for (let j = 0; j < wma; j++) { if (!valid[i - j]) { ok = false; break } num += sum[i - j] * (wma - j); den += (wma - j) }
    out.push(ok ? num / den : null)
  }
  return out
}

// Know Sure Thing (KST) momentum + signal line.
function computeKST(closes: number[]): { kst: (number | null)[]; signal: (number | null)[] } {
  const rocSMA = (rocP: number, smaP: number) => {
    const roc = closes.map((c, i) => i >= rocP ? ((c - closes[i - rocP]) / closes[i - rocP]) * 100 : 0)
    return computeSMA(roc, smaP)
  }
  const r1 = rocSMA(10, 10), r2 = rocSMA(15, 10), r3 = rocSMA(20, 10), r4 = rocSMA(30, 15)
  const kst: (number | null)[] = closes.map((_, i) =>
    r1[i] != null && r2[i] != null && r3[i] != null && r4[i] != null
      ? (r1[i]! * 1 + r2[i]! * 2 + r3[i]! * 3 + r4[i]! * 4) : null)
  const signal = computeSMA(kst.map(v => v ?? 0), 9).map((v, i) => kst[i] == null ? null : v)
  return { kst, signal }
}

// Elder Ray — Bull Power (high - EMA) and Bear Power (low - EMA).
function computeElderRay(bars: Bar[], period = 13): { bull: (number | null)[]; bear: (number | null)[] } {
  const ema = computeEMA(bars.map(b => b.close), period)
  const bull = bars.map((b, i) => ema[i] != null ? b.high - ema[i]! : null)
  const bear = bars.map((b, i) => ema[i] != null ? b.low - ema[i]! : null)
  return { bull, bear }
}

// Balance of Power (-1..1).
function computeBOP(bars: Bar[]): (number | null)[] {
  return bars.map(b => { const r = b.high - b.low; return r === 0 ? 0 : (b.close - b.open) / r })
}

// Ease of Movement (smoothed).
function computeEOM(bars: Bar[], period = 14): (number | null)[] {
  const raw = bars.map((b, i) => {
    if (i === 0) return 0
    const dm = (b.high + b.low) / 2 - (bars[i - 1].high + bars[i - 1].low) / 2
    const boxRatio = (b.volume / 1e8) / Math.max(b.high - b.low, 1e-9)
    return boxRatio === 0 ? 0 : dm / boxRatio
  })
  return computeSMA(raw, period)
}

// Relative Vigor Index + signal.
function computeRVI(bars: Bar[], period = 10): { rvi: (number | null)[]; signal: (number | null)[] } {
  const num: number[] = [], den: number[] = []
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    num.push(b.close - b.open)
    den.push(b.high - b.low)
  }
  const swma = (arr: number[], i: number) => i >= 3 ? (arr[i] + 2 * arr[i - 1] + 2 * arr[i - 2] + arr[i - 3]) / 6 : null
  const n = bars.map((_, i) => swma(num, i))
  const d = bars.map((_, i) => swma(den, i))
  const rvi: (number | null)[] = bars.map((_, i) => {
    if (i < period + 3) return null
    let sn = 0, sd = 0, ok = true
    for (let j = 0; j < period; j++) { const a = n[i - j], c = d[i - j]; if (a == null || c == null) { ok = false; break } sn += a; sd += c }
    return ok && sd !== 0 ? sn / sd : null
  })
  const signal = rvi.map((_, i) => i >= 3 && rvi[i] != null && rvi[i - 1] != null && rvi[i - 2] != null && rvi[i - 3] != null
    ? (rvi[i]! + 2 * rvi[i - 1]! + 2 * rvi[i - 2]! + rvi[i - 3]!) / 6 : null)
  return { rvi, signal }
}

// Fisher Transform + trigger.
function computeFisher(bars: Bar[], period = 9): { fisher: (number | null)[]; trigger: (number | null)[] } {
  const out: (number | null)[] = []
  const trig: (number | null)[] = []
  let value = 0, fish = 0, prevFish = 0
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) { out.push(null); trig.push(null); continue }
    let hh = -Infinity, ll = Infinity
    for (let j = i - period + 1; j <= i; j++) { const mp = (bars[j].high + bars[j].low) / 2; if (mp > hh) hh = mp; if (mp < ll) ll = mp }
    const mid = (bars[i].high + bars[i].low) / 2
    const range = hh - ll || 1e-9
    value = 0.66 * ((mid - ll) / range - 0.5) * 2 + 0.67 * value
    value = Math.max(-0.999, Math.min(0.999, value))
    prevFish = fish
    fish = 0.5 * Math.log((1 + value) / (1 - value)) + 0.5 * fish
    out.push(fish)
    trig.push(prevFish)
  }
  return { fisher: out, trigger: trig }
}

// Bollinger Bandwidth and %B.
function computeBBWidth(closes: number[], period = 20, mult = 2): (number | null)[] {
  const bb = computeBB(closes, period, mult)
  return closes.map((_, i) => bb.basis[i] != null && bb.upper[i] != null && bb.lower[i] != null && bb.basis[i] !== 0
    ? ((bb.upper[i]! - bb.lower[i]!) / bb.basis[i]!) * 100 : null)
}
function computeBBPercentB(closes: number[], period = 20, mult = 2): (number | null)[] {
  const bb = computeBB(closes, period, mult)
  return closes.map((c, i) => bb.upper[i] != null && bb.lower[i] != null && bb.upper[i] !== bb.lower[i]
    ? (c - bb.lower[i]!) / (bb.upper[i]! - bb.lower[i]!) : null)
}

// Choppiness Index (0-100): high = choppy/range, low = trending.
function computeChoppiness(bars: Bar[], period = 14): (number | null)[] {
  const atr1 = computeATR(bars, 1)
  const out: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    if (i < period) { out.push(null); continue }
    let sumTR = 0, hh = -Infinity, ll = Infinity
    for (let j = i - period + 1; j <= i; j++) { sumTR += atr1[j] ?? 0; if (bars[j].high > hh) hh = bars[j].high; if (bars[j].low < ll) ll = bars[j].low }
    const range = hh - ll
    out.push(range > 0 ? 100 * Math.log10(sumTR / range) / Math.log10(period) : null)
  }
  return out
}

// Historical Volatility (annualized %, from log returns).
function computeHistVol(closes: number[], period = 20): (number | null)[] {
  const rets = closes.map((c, i) => i > 0 && closes[i - 1] > 0 ? Math.log(c / closes[i - 1]) : 0)
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i++) {
    if (i < period) { out.push(null); continue }
    const slice = rets.slice(i - period + 1, i + 1)
    const mean = slice.reduce((s, v) => s + v, 0) / period
    const variance = slice.reduce((s, v) => s + (v - mean) ** 2, 0) / period
    out.push(Math.sqrt(variance) * Math.sqrt(252) * 100)
  }
  return out
}


// ADX with directional indicators (+DI / -DI).
function computeADX(bars: Bar[], period = 14): { adx: (number | null)[]; plusDI: (number | null)[]; minusDI: (number | null)[] } {
  const n = bars.length
  const tr: number[] = new Array(n).fill(0)
  const plusDM: number[] = new Array(n).fill(0)
  const minusDM: number[] = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    const up = bars[i].high - bars[i - 1].high
    const down = bars[i - 1].low - bars[i].low
    plusDM[i] = up > down && up > 0 ? up : 0
    minusDM[i] = down > up && down > 0 ? down : 0
    const pc = bars[i - 1].close
    tr[i] = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - pc), Math.abs(bars[i].low - pc))
  }
  const wilder = (arr: number[]) => {
    const sm: (number | null)[] = new Array(n).fill(null)
    if (n <= period) return sm
    let seed = 0
    for (let i = 1; i <= period; i++) seed += arr[i]
    sm[period] = seed
    for (let i = period + 1; i < n; i++) {
      sm[i] = (sm[i - 1] as number) - (sm[i - 1] as number) / period + arr[i]
    }
    return sm
  }
  const trS = wilder(tr)
  const plusS = wilder(plusDM)
  const minusS = wilder(minusDM)
  const plusDI: (number | null)[] = new Array(n).fill(null)
  const minusDI: (number | null)[] = new Array(n).fill(null)
  const dx: (number | null)[] = new Array(n).fill(null)
  for (let i = 0; i < n; i++) {
    if (trS[i] === null || (trS[i] as number) === 0) continue
    const pdi = 100 * (plusS[i] as number) / (trS[i] as number)
    const mdi = 100 * (minusS[i] as number) / (trS[i] as number)
    plusDI[i] = pdi; minusDI[i] = mdi
    const sum = pdi + mdi
    dx[i] = sum === 0 ? 0 : 100 * Math.abs(pdi - mdi) / sum
  }
  const adx: (number | null)[] = new Array(n).fill(null)
  let started = false, prevAdx = 0, count = 0, acc = 0
  for (let i = 0; i < n; i++) {
    if (dx[i] === null) continue
    if (!started) {
      acc += dx[i] as number; count++
      if (count === period) { prevAdx = acc / period; adx[i] = prevAdx; started = true }
    } else {
      prevAdx = (prevAdx * (period - 1) + (dx[i] as number)) / period
      adx[i] = prevAdx
    }
  }
  return { adx, plusDI, minusDI }
}

// Stochastic RSI (0-100).
function computeStochRSI(closes: number[], rsiPeriod = 14, stochPeriod = 14, kSmooth = 3, dSmooth = 3): { k: (number | null)[]; d: (number | null)[] } {
  const rsi = computeRSI(closes, rsiPeriod)
  const raw: (number | null)[] = []
  for (let i = 0; i < rsi.length; i++) {
    if (i < stochPeriod - 1 || rsi[i] === null) { raw.push(null); continue }
    let hi = -Infinity, lo = Infinity, valid = true
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      const r = rsi[j]
      if (r === null) { valid = false; break }
      hi = Math.max(hi, r); lo = Math.min(lo, r)
    }
    if (!valid) { raw.push(null); continue }
    const range = hi - lo
    raw.push(range === 0 ? 0 : ((rsi[i] as number) - lo) / range * 100)
  }
  const k = smaOfNullable(raw, kSmooth)
  const d = smaOfNullable(k, dSmooth)
  return { k, d }
}

function smaOfNullable(vals: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < vals.length; i++) {
    if (i < period - 1) { out.push(null); continue }
    let sum = 0, ok = true
    for (let j = i - period + 1; j <= i; j++) { if (vals[j] === null) { ok = false; break } sum += vals[j] as number }
    out.push(ok ? sum / period : null)
  }
  return out
}

// Rate of Change (%).
function computeROC(closes: number[], period = 12): (number | null)[] {
  return closes.map((c, i) => i < period || closes[i - period] === 0 ? null : (c - closes[i - period]) / closes[i - period] * 100)
}

// TRIX: 1-bar % change of a triple-smoothed EMA.
function computeTRIX(closes: number[], period = 15): (number | null)[] {
  const e1 = computeEMA(closes, period)
  const e2 = emaOfNullable(e1, period)
  const e3 = emaOfNullable(e2, period)
  return e3.map((v, i) => v === null || e3[i - 1] === null || (e3[i - 1] as number) === 0 ? null : (v - (e3[i - 1] as number)) / (e3[i - 1] as number) * 10000)
}

// Awesome Oscillator: SMA(median,5) − SMA(median,34).
function computeAO(bars: Bar[]): (number | null)[] {
  const med = bars.map(b => (b.high + b.low) / 2)
  const fast = computeSMA(med, 5)
  const slow = computeSMA(med, 34)
  return med.map((_, i) => fast[i] !== null && slow[i] !== null ? (fast[i] as number) - (slow[i] as number) : null)
}

// Percentage Price Oscillator.
function computePPO(closes: number[], fast = 12, slow = 26): (number | null)[] {
  const ef = computeEMA(closes, fast)
  const es = computeEMA(closes, slow)
  return closes.map((_, i) => ef[i] !== null && es[i] !== null && (es[i] as number) !== 0 ? ((ef[i] as number) - (es[i] as number)) / (es[i] as number) * 100 : null)
}

// Ultimate Oscillator.
function computeUO(bars: Bar[], s1 = 7, s2 = 14, s3 = 28): (number | null)[] {
  const n = bars.length
  const bp: number[] = new Array(n).fill(0)
  const tr: number[] = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    const pc = bars[i - 1].close
    const low = Math.min(bars[i].low, pc)
    const high = Math.max(bars[i].high, pc)
    bp[i] = bars[i].close - low
    tr[i] = high - low
  }
  const out: (number | null)[] = new Array(n).fill(null)
  const sumRange = (arr: number[], i: number, p: number) => { let s = 0; for (let j = i - p + 1; j <= i; j++) s += arr[j]; return s }
  for (let i = 0; i < n; i++) {
    if (i < s3) continue
    const avg1 = sumRange(bp, i, s1) / (sumRange(tr, i, s1) || 1)
    const avg2 = sumRange(bp, i, s2) / (sumRange(tr, i, s2) || 1)
    const avg3 = sumRange(bp, i, s3) / (sumRange(tr, i, s3) || 1)
    out[i] = 100 * (4 * avg1 + 2 * avg2 + avg3) / 7
  }
  return out
}

// Aroon Up / Aroon Down (0-100).
function computeAroon(bars: Bar[], period = 25): { up: (number | null)[]; down: (number | null)[] } {
  const up: (number | null)[] = []
  const down: (number | null)[] = []
  for (let i = 0; i < bars.length; i++) {
    if (i < period) { up.push(null); down.push(null); continue }
    let hiIdx = i, loIdx = i
    for (let j = i - period; j <= i; j++) {
      if (bars[j].high >= bars[hiIdx].high) hiIdx = j
      if (bars[j].low <= bars[loIdx].low) loIdx = j
    }
    up.push(100 * (period - (i - hiIdx)) / period)
    down.push(100 * (period - (i - loIdx)) / period)
  }
  return { up, down }
}

// Vortex Indicator (VI+ / VI−).
function computeVortex(bars: Bar[], period = 14): { plus: (number | null)[]; minus: (number | null)[] } {
  const n = bars.length
  const vmPlus: number[] = new Array(n).fill(0)
  const vmMinus: number[] = new Array(n).fill(0)
  const tr: number[] = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    vmPlus[i] = Math.abs(bars[i].high - bars[i - 1].low)
    vmMinus[i] = Math.abs(bars[i].low - bars[i - 1].high)
    const pc = bars[i - 1].close
    tr[i] = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - pc), Math.abs(bars[i].low - pc))
  }
  const plus: (number | null)[] = new Array(n).fill(null)
  const minus: (number | null)[] = new Array(n).fill(null)
  for (let i = period; i < n; i++) {
    let sp = 0, sm = 0, st = 0
    for (let j = i - period + 1; j <= i; j++) { sp += vmPlus[j]; sm += vmMinus[j]; st += tr[j] }
    if (st === 0) continue
    plus[i] = sp / st
    minus[i] = sm / st
  }
  return { plus, minus }
}

// Money Flow Index (volume-weighted RSI).
function computeMFI(bars: Bar[], period = 14): (number | null)[] {
  const n = bars.length
  const tp = bars.map(b => (b.high + b.low + b.close) / 3)
  const posFlow: number[] = new Array(n).fill(0)
  const negFlow: number[] = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    const raw = tp[i] * bars[i].volume
    if (tp[i] > tp[i - 1]) posFlow[i] = raw
    else if (tp[i] < tp[i - 1]) negFlow[i] = raw
  }
  const out: (number | null)[] = new Array(n).fill(null)
  for (let i = period; i < n; i++) {
    let pos = 0, neg = 0
    for (let j = i - period + 1; j <= i; j++) { pos += posFlow[j]; neg += negFlow[j] }
    out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg)
  }
  return out
}

// Accumulation / Distribution Line.
function computeADL(bars: Bar[]): number[] {
  const out: number[] = []
  let acc = 0
  for (const b of bars) {
    const range = b.high - b.low
    const mfm = range === 0 ? 0 : ((b.close - b.low) - (b.high - b.close)) / range
    acc += mfm * b.volume
    out.push(acc)
  }
  return out
}

// Chaikin Money Flow.
function computeCMF(bars: Bar[], period = 20): (number | null)[] {
  const n = bars.length
  const mfv: number[] = bars.map(b => {
    const range = b.high - b.low
    const mfm = range === 0 ? 0 : ((b.close - b.low) - (b.high - b.close)) / range
    return mfm * b.volume
  })
  const out: (number | null)[] = new Array(n).fill(null)
  for (let i = period - 1; i < n; i++) {
    let sv = 0, sVol = 0
    for (let j = i - period + 1; j <= i; j++) { sv += mfv[j]; sVol += bars[j].volume }
    out[i] = sVol === 0 ? 0 : sv / sVol
  }
  return out
}

// Chaikin Oscillator: EMA3(ADL) − EMA10(ADL).
function computeChaikinOsc(bars: Bar[]): (number | null)[] {
  const adl = computeADL(bars)
  const e3 = computeEMA(adl, 3)
  const e10 = computeEMA(adl, 10)
  return adl.map((_, i) => e3[i] !== null && e10[i] !== null ? (e3[i] as number) - (e10[i] as number) : null)
}

// Force Index (EMA-smoothed).
function computeForceIndex(bars: Bar[], period = 13): (number | null)[] {
  const raw: number[] = [0]
  for (let i = 1; i < bars.length; i++) raw.push((bars[i].close - bars[i - 1].close) * bars[i].volume)
  return computeEMA(raw, period)
}

// ========== Component ==========
export default function AdvancedChart({ symbol: propSymbol = 'SPY', onSymbolChange, height = 520, className = '', activeTool: activeToolProp, onToolChange, leftSlot, rightSlot, bottomSlot, onChartApi, theme = 'blue' }: Props) {
  const themeTokens = CHART_THEMES[theme] || CHART_THEMES.blue
  const chartContainerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null)
  const volumeSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null)
  const overlaySeriesRef = useRef<ISeriesApi<SeriesType>[]>([])
  // User-resized sub-pane heights keyed by pane id (e.g. 'rsi-panel') — survive
  // chart rebuilds so shrinking an indicator pane sticks across ticker changes.
  const paneHeightsRef = useRef<Record<string, number>>({})
  const tooltipRef = useRef<HTMLDivElement>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null)

  // Expose an imperative screenshot API to the parent (reads chartRef at call time).
  const onChartApiRef = useRef(onChartApi)
  onChartApiRef.current = onChartApi
  useEffect(() => {
    onChartApiRef.current?.({
      screenshot: () => {
        try {
          const base = chartRef.current?.takeScreenshot() ?? null
          if (!base) return null
          // Composite the drawings/indicator overlay canvas on top so saved
          // images match exactly what is on screen.
          const overlay = overlayCanvasRef.current
          if (overlay && overlay.width > 0 && overlay.height > 0) {
            const out = document.createElement('canvas')
            out.width = base.width
            out.height = base.height
            const ctx = out.getContext('2d')
            if (ctx) {
              ctx.drawImage(base, 0, 0)
              ctx.drawImage(overlay, 0, 0, overlay.width, overlay.height, 0, 0, base.width, base.height)
              return out
            }
          }
          return base
        } catch { return null }
      },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [symbol, setSymbol] = useState(() => normalizeSymbol(propSymbol))
  const [rangeKey, setRangeKey] = useLocalStorage<RangeKey>('mkt:rangeKey', '1Y')
  const [chartStyle, setChartStyle] = useLocalStorage<ChartStyle>('mkt:chartStyle', 'candle')
  const [indicatorList, setIndicatorList] = useLocalStorage<IndicatorKey[]>('mkt:indicators', ['volume'])
  const { plan, isAdmin, isDevUser } = useAuth()
  const isPaidUser = plan === 'premium' || isAdmin || isDevUser
  const [lockNotice, setLockNotice] = useState<string | null>(null)
  const indicators = useMemo(
    () => new Set(indicatorList.filter(k => isPaidUser || !PREMIUM_INDICATORS.has(k))),
    [indicatorList, isPaidUser],
  )
  const setIndicators = useCallback((updater: Set<IndicatorKey> | ((prev: Set<IndicatorKey>) => Set<IndicatorKey>)) => {
    setIndicatorList((prev) => {
      const prevSet = new Set(prev)
      const nextSet = typeof updater === 'function' ? updater(prevSet) : updater
      return Array.from(nextSet)
    })
  }, [setIndicatorList])
  const [indicatorsOpen, setIndicatorsOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [rangeOpen, setRangeOpen] = useState(false)
  const [styleOpen, setStyleOpen] = useState(false)
  // Per-indicator user settings (colors / length / width / style / mult / OB-OS).
  const [indSettings, setIndSettings] = useLocalStorage<Record<string, Partial<IndicatorConfig>>>('mkt:indSettings', {})
  const [settingsKey, setSettingsKey] = useState<IndicatorKey | null>(null)
  const cfgFor = useCallback(
    (key: IndicatorKey): IndicatorConfig => ({ ...DEFAULT_IND_CONFIG, ...IND_DEFAULTS[key], ...indSettings[key] }),
    [indSettings],
  )
  const updateIndSetting = useCallback((key: IndicatorKey, patch: Partial<IndicatorConfig>) => {
    setIndSettings(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }))
  }, [setIndSettings])
  const resetIndSetting = useCallback((key: IndicatorKey) => {
    setIndSettings(prev => { const next = { ...prev }; delete next[key]; return next })
  }, [setIndSettings])
  const [compareSyms, setCompareSyms] = useLocalStorage<string[]>('mkt:compareSyms', [])
  // How compared symbols are displayed: shared % scale, own price scale, or own pane.
  const [compareMode, setCompareMode] = useLocalStorage<'percent' | 'scale' | 'pane'>('mkt:cmpMode', 'percent')
  const [compareInput, setCompareInput] = useState('')
  // Compare-symbol autocomplete (live Yahoo search dropdown)
  const [compareResults, setCompareResults] = useState<{ symbol: string; name: string; exchange?: string; type?: string }[]>([])
  const [compareSearchOpen, setCompareSearchOpen] = useState(false)
  const [compareData, setCompareData] = useState<Record<string, Bar[]>>({})
  const [bars, setBars] = useState<Bar[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastPrice, setLastPrice] = useState<{ price: number; change: number; changePct: number } | null>(null)
  // Past earnings reports + dividends (badges in a lane under the price pane).
  const [earningsMarks, setEarningsMarks] = useState<{ date: string; surprisePct: number | null; eps: number | null; estimate: number | null }[]>([])
  const [dividendMarks, setDividendMarks] = useState<{ date: string; amount: number | null }[]>([])
  // Popup shown when the user taps an E/D badge (earnings / dividend details).
  const [badgePopup, setBadgePopup] = useState<{ x: number; y: number; title: string; lines: string[]; color: string } | null>(null)
  const badgeAreasRef = useRef<{ x: number; y: number; title: string; lines: string[]; color: string }[]>([])
  // Pre/after-hours quote for the TradingView-style legend badge inside the chart.
  const [extSession, setExtSession] = useState<{ label: 'Pre' | 'After'; price: number; pct: number | null } | null>(null)
  const [crosshairData, setCrosshairData] = useState<{ time: string; o: number; h: number; l: number; c: number; v: number; chg: number | null; chgPct: number | null } | null>(null)

  // Drawing state
  const [activeToolLocal, setActiveToolLocal] = useState<DrawingTool>('cursor')
  const activeTool = activeToolProp ?? activeToolLocal
  const setActiveTool = (t: DrawingTool) => {
    setActiveToolLocal(t)
    onToolChange?.(t)
    setPendingPts([])
    setSelectedDrawingId(null)
    setDrawMenu(null)
  }
  // Drawings are scoped PER SYMBOL so analysis drawn on AAPL never shows up on
  // AMZN. We persist a { SYMBOL: Drawing[] } map and expose the current symbol's
  // slice as `drawings` plus a `setDrawings` that only mutates that slice, so all
  // downstream code keeps working unchanged.
  const [drawingsMap, setDrawingsMap] = useLocalStorage<Record<string, Drawing[]>>('mkt:drawingsMap', {})
  const drawingsSymKey = symbol.toUpperCase()
  const drawings = useMemo(() => drawingsMap[drawingsSymKey] || [], [drawingsMap, drawingsSymKey])
  // Writes the current symbol's slice without touching the undo history
  // (used for bookkeeping that is not a user edit).
  const setDrawingsRaw = useCallback((updater: Drawing[] | ((prev: Drawing[]) => Drawing[])) => {
    setDrawingsMap(prev => {
      const cur = prev[drawingsSymKey] || []
      const next = typeof updater === 'function' ? (updater as (p: Drawing[]) => Drawing[])(cur) : updater
      return next === cur ? prev : { ...prev, [drawingsSymKey]: next }
    })
  }, [setDrawingsMap, drawingsSymKey])
  // Undo / redo: every user edit pushes the previous list of this symbol's
  // drawings; the stacks are per symbol and live for the session.
  const committedRef = useRef<Drawing[]>(drawings)
  committedRef.current = drawings
  const historyRef = useRef<{ key: string; undo: Drawing[][]; redo: Drawing[][] }>({ key: '', undo: [], redo: [] })
  const [, setHistoryTick] = useState(0)
  const historyFor = useCallback((key: string) => {
    const h = historyRef.current
    if (h.key !== key) { h.key = key; h.undo = []; h.redo = [] }
    return h
  }, [])
  const setDrawings = useCallback((updater: Drawing[] | ((prev: Drawing[]) => Drawing[])) => {
    const cur = committedRef.current
    const next = typeof updater === 'function' ? (updater as (p: Drawing[]) => Drawing[])(cur) : updater
    if (next === cur) return
    const h = historyFor(drawingsSymKey)
    h.undo.push(cur)
    if (h.undo.length > 100) h.undo.shift()
    h.redo = []
    committedRef.current = next
    setHistoryTick(t => t + 1)
    setDrawingsRaw(next)
  }, [setDrawingsRaw, drawingsSymKey, historyFor])
  const [pendingPts, setPendingPts] = useState<DrawPoint[]>([])
  const [hoverPt, setHoverPt] = useState<DrawPoint | null>(null)
  // Selected drawing + floating edit menu (click a drawing with the cursor tool)
  const [selectedDrawingId, setSelectedDrawingId] = useState<number | null>(null)
  // Magnet: a new or dragged anchor sticks to the candle's open/high/low/close
  // when the pointer is within a few pixels of it.
  const [magnet, setMagnet] = useLocalStorage<boolean>('mkt:magnet', true)
  // Keep the same tool armed after a drawing is placed.
  const [stayInTool, setStayInTool] = useLocalStorage<boolean>('mkt:stayDraw', false)
  const [lockAll, setLockAll] = useLocalStorage<boolean>('mkt:drawLock', false)
  const [hideAll, setHideAll] = useLocalStorage<boolean>('mkt:drawHide', false)
  // Colour / thickness of the last drawing the user styled; new drawings start from it.
  const [drawDefaults, setDrawDefaults] = useLocalStorage<{ color: string; width?: number }>('mkt:drawDefaults', { color: '#3b82f6' })
  // Price axis: linear, logarithmic or percent change from the first visible bar; optionally inverted.
  const [scaleMode, setScaleMode] = useLocalStorage<ScaleMode>('mkt:scaleMode', 'normal')
  const [scaleInvert, setScaleInvert] = useLocalStorage<boolean>('mkt:scaleInvert', false)
  // Right-click menu on empty chart space.
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; price: number | null; pt: DrawPoint | null; flipX: boolean; flipY: boolean } | null>(null)
  const [gotoOpen, setGotoOpen] = useState(false)
  const [gotoVal, setGotoVal] = useState('')
  const [gotoMsg, setGotoMsg] = useState('')
  // How much chrome fits in the chart card (it can be a quarter of the screen in
  // a multi-chart layout): 0 phone, 1 drawing rail, 2 + clock, 3 + quick ranges.
  const rootRef = useRef<HTMLDivElement>(null)
  const [rootTier, setRootTier] = useState(0)
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const measure = () => { const w = el.clientWidth; setRootTier(w >= 900 ? 3 : w >= 640 ? 2 : w >= 520 ? 1 : 0) }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [])
  const chartToken = useRef<object>({})
  useEffect(() => {
    const token = chartToken.current
    return () => { if (activeChartToken === token) activeChartToken = null }
  }, [])
  const [drawMenu, setDrawMenu] = useState<{ x: number; y: number; id: number; flipX: boolean; flipY: boolean } | null>(null)
  // Inline text-note editor: rendered directly on the chart at the clicked point
  // (replaces window.prompt — works properly on iPhone/tablet keyboards too).
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; pt: DrawPoint; editId?: number; callout?: DrawPoint[] } | null>(null)
  const [textDraftVal, setTextDraftVal] = useState('')
  const commitTextDraft = useCallback(() => {
    if (!textDraft) return
    const txt = textDraftVal.trim()
    if (txt) {
      if (textDraft.editId != null) {
        setDrawings(ds => ds.map(d => (d.id === textDraft.editId ? { ...d, text: txt } : d)))
      } else if (textDraft.callout) {
        const pts = textDraft.callout
        setDrawings(ds => [...ds, { id: Date.now(), tool: 'callout' as DrawingTool, pts, color: '#fbbf24', text: txt }])
      } else {
        setDrawings(ds => [...ds, { id: Date.now(), tool: 'text' as DrawingTool, pts: [textDraft.pt], color: '#fbbf24', text: txt }])
      }
    }
    setTextDraft(null)
    setTextDraftVal('')
  }, [textDraft, textDraftVal, setDrawings])

  // ===== Price alerts (TradingView-style) =====
  type PriceAlert = { id: number; price: number }
  const [alertsMap, setAlertsMap] = useLocalStorage<Record<string, PriceAlert[]>>('mkt:priceAlerts', {})
  const [triggeredAlert, setTriggeredAlert] = useState<{ price: number } | null>(null)
  const priceLinesRef = useRef<IPriceLine[]>([])
  const prevPriceRef = useRef<number | null>(null)
  const symKey = symbol.toUpperCase()
  const currentAlerts = useMemo(() => alertsMap[symKey] || [], [alertsMap, symKey])
  const addAlert = useCallback((price: number) => {
    if (!Number.isFinite(price) || price <= 0) return
    setAlertsMap((m) => {
      const list = m[symKey] || []
      if (list.some((a) => Math.abs(a.price - price) < price * 1e-6)) return m
      return { ...m, [symKey]: [...list, { id: Date.now(), price }].sort((a, b) => b.price - a.price) }
    })
  }, [setAlertsMap, symKey])
  const removeAlert = useCallback((id: number) => {
    setAlertsMap((m) => ({ ...m, [symKey]: (m[symKey] || []).filter((a) => a.id !== id) }))
  }, [setAlertsMap, symKey])

  // Detect when the live price crosses an alert level and notify the user.
  useEffect(() => {
    const cur = lastPrice?.price
    if (cur == null) return
    const prev = prevPriceRef.current
    prevPriceRef.current = cur
    if (prev == null) return
    for (const a of currentAlerts) {
      const crossed = (prev < a.price && cur >= a.price) || (prev > a.price && cur <= a.price)
      if (crossed) {
        setTriggeredAlert({ price: a.price })
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(`${symKey} hit ${a.price}`, { body: `Price alert triggered at ${cur.toFixed(2)}` })
          }
        } catch { /* ignore */ }
        window.setTimeout(() => setTriggeredAlert(null), 6000)
        removeAlert(a.id)
      }
    }
  }, [lastPrice, currentAlerts, removeAlert, symKey])

  // Pre/after-hours quote poll (60s) for the legend badge — skips FRED/ratio symbols.
  useEffect(() => {
    const v = symbol.trim()
    if (!v || /^fred:/i.test(v) || /^[^/]+\/[^/]+$/.test(v)) { setExtSession(null); return }
    let cancel = false
    const load = async () => {
      try {
        const res = await fetch(`/api/yahoo-extended-quotes?symbols=${encodeURIComponent(v.toUpperCase())}`, { cache: 'no-store', signal: AbortSignal.timeout(9000) })
        if (!res.ok) return
        const j = await res.json()
        const q = (j?.data || [])[0]
        if (cancel || !q) return
        // Outside regular hours show the most recent extended-hours trade. The
        // after-hours quote stays up overnight and over the weekend, until the
        // next pre-market prints; while the market is open there is none.
        const st = String(q.marketState || '').toUpperCase()
        const regularAt = Number(q.regularMarketTime) || 0
        const quotes: { label: 'Pre' | 'After'; price: number; pct: number | null; at: number }[] = []
        if (q.preMarketPrice != null) quotes.push({ label: 'Pre', price: q.preMarketPrice, pct: q.preMarketChangePercent ?? null, at: Number(q.preMarketTime) || 0 })
        if (q.postMarketPrice != null) quotes.push({ label: 'After', price: q.postMarketPrice, pct: q.postMarketChangePercent ?? null, at: Number(q.postMarketTime) || 0 })
        const fresh = quotes.filter(x => !x.at || !regularAt || x.at >= regularAt).sort((a, b) => b.at - a.at)
        // Without timestamps the session decides: pre-market before the open, after-hours otherwise.
        const pick = fresh.find(x => x.at > 0) || fresh.find(x => x.label === (st === 'PRE' ? 'Pre' : 'After')) || fresh[0]
        setExtSession(st === 'REGULAR' || !pick ? null : { label: pick.label, price: pick.price, pct: pick.pct })
      } catch { /* keep previous */ }
    }
    load()
    const id = setInterval(() => { if (!document.hidden) load() }, 60_000)
    return () => { cancel = true; clearInterval(id) }
  }, [symbol])

  // Earnings + dividend dates for the active symbol (plain equities only).
  useEffect(() => {
    const v = symbol.trim().toUpperCase()
    setEarningsMarks([])
    setDividendMarks([])
    if (!v || /^fred:/i.test(v) || /[/^=]/.test(v) || /-USD$/i.test(v) || v.includes('.')) return
    let cancel = false
    fetch(`/api/symbol-earnings?symbol=${encodeURIComponent(v)}`, { cache: 'no-store', signal: AbortSignal.timeout(12000) })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (cancel || !j) return
        if (j.data) setEarningsMarks(j.data.map((r: any) => ({ date: r.date, surprisePct: r.surprisePct ?? null, eps: r.eps ?? null, estimate: r.estimate ?? null })))
        if (j.dividends) setDividendMarks(j.dividends.map((r: any) => ({ date: r.date, amount: r.amount ?? null })))
      })
      .catch(() => { /* markers are optional */ })
    return () => { cancel = true }
  }, [symbol])

  // Refs for handlers (avoid stale closures)
  const activeToolRef = useRef(activeTool); useEffect(() => { activeToolRef.current = activeTool }, [activeTool])
  const drawingsRef = useRef(drawings); useEffect(() => { drawingsRef.current = drawings }, [drawings])
  const pendingPtsRef = useRef(pendingPts); useEffect(() => { pendingPtsRef.current = pendingPts }, [pendingPts])
  const hoverPtRef = useRef(hoverPt); useEffect(() => { hoverPtRef.current = hoverPt }, [hoverPt])
  const selectedDrawingIdRef = useRef(selectedDrawingId); useEffect(() => { selectedDrawingIdRef.current = selectedDrawingId }, [selectedDrawingId])
  // Bars + active indicators exposed to the canvas overlay renderer (volume profiles).
  const barsRef = useRef(bars); useEffect(() => { barsRef.current = bars }, [bars])
  const magnetRef = useRef(magnet); useEffect(() => { magnetRef.current = magnet }, [magnet])
  const stayRef = useRef(stayInTool); stayRef.current = stayInTool
  const lockAllRef = useRef(lockAll); lockAllRef.current = lockAll
  const hideAllRef = useRef(hideAll); hideAllRef.current = hideAll
  const drawDefaultsRef = useRef(drawDefaults); drawDefaultsRef.current = drawDefaults
  const scaleModeRef = useRef(scaleMode); scaleModeRef.current = scaleMode
  const scaleInvertRef = useRef(scaleInvert); scaleInvertRef.current = scaleInvert
  const setActiveToolRef = useRef(setActiveTool); setActiveToolRef.current = setActiveTool
  // Brush stroke being drawn (pointer held down).
  const brushRef = useRef<{ pts: DrawPoint[]; x: number; y: number } | null>(null)

  // ── Time anchoring ────────────────────────────────────────────────────────
  // A drawing anchor is an instant, not a bar number: its position on screen is
  // resolved against the bars currently loaded every time it is painted, so
  // it stays on the same candles through timeframe switches and data reloads.
  const formatTimeRef = useRef<((t: number) => Time) | null>(null)
  const timeIndexCacheRef = useRef<{ bars: Bar[]; n: number; last: number; index: TimeIndex } | null>(null)
  const getTimeIndex = useCallback((): TimeIndex => {
    const b = barsRef.current
    const n = b.length
    const lastTime = n ? b[n - 1].time : 0
    const hit = timeIndexCacheRef.current
    if (hit && hit.bars === b && hit.n === n && hit.last === lastTime) return hit.index
    const scale = chartRef.current?.timeScale()
    const fmt = formatTimeRef.current
    let complete = !!scale && !!fmt
    const index = createTimeIndex(b.map(x => x.time), (i) => {
      // Compare overlays can add their own dates to the time scale, so each
      // bar's scale position is read from the chart rather than assumed.
      let pos: number | null = null
      try { pos = scale && fmt ? scale.timeToIndex(fmt(b[i].time), false) : null } catch { pos = null }
      if (pos == null) complete = false
      return pos
    })
    if (complete) timeIndexCacheRef.current = { bars: b, n, last: lastTime, index }
    return index
  }, [])
  const pointLogical = useCallback(
    (p: DrawPoint): number => (p.t != null ? getTimeIndex().timeToLogical(p.t) ?? p.logical : p.logical),
    [getTimeIndex],
  )
  // Horizontal pixel of an anchor. The chart only converts whole bar positions
  // (a fractional one comes back as 0, which used to throw every re-anchored
  // drawing against the left edge), so in-between positions are interpolated
  // from the two neighbouring bars.
  const pointX = useCallback((p: DrawPoint): number | null => {
    const scale = chartRef.current?.timeScale()
    if (!scale) return null
    const l = pointLogical(p)
    const whole = Math.floor(l)
    const x0 = scale.logicalToCoordinate(whole as Logical)
    if (x0 == null || whole === l) return x0
    const x1 = scale.logicalToCoordinate((whole + 1) as Logical)
    return x1 == null ? x0 : x0 + (l - whole) * (x1 - x0)
  }, [pointLogical])
  // Pixel → anchor: the time snaps to a bar, the price to that bar's OHLC when
  // the magnet is on and the pointer is close to one of them.
  const anchorAt = useCallback((x: number, y: number, useMagnet: boolean): DrawPoint | null => {
    const chart = chartRef.current, main = mainSeriesRef.current
    if (!chart || !main) return null
    const raw = chart.timeScale().coordinateToLogical(x as any)
    let price: number | null = main.coordinateToPrice(y)
    if (raw == null || price == null) return null
    const index = getTimeIndex()
    const logical = index.snapLogical(raw as number)
    if (useMagnet && magnetRef.current) {
      const i = index.barIndexAt(logical)
      const bar = i != null ? barsRef.current[i] : null
      if (bar) {
        let best = Infinity
        for (const level of [bar.open, bar.high, bar.low, bar.close]) {
          const ly = main.priceToCoordinate(level)
          if (ly == null) continue
          const dist = Math.abs(ly - y)
          if (dist < best && dist <= 12) { best = dist; price = level }
        }
      }
    }
    return { logical, price, t: index.logicalToTime(logical) ?? undefined }
  }, [getTimeIndex])
  // Pixel → anchor without snapping to a bar: a brush stroke follows the
  // pointer exactly. The chart reports whole bar positions only, so the
  // fraction is taken from the two neighbouring bar centres.
  const freeAnchorAt = useCallback((x: number, y: number): DrawPoint | null => {
    const chart = chartRef.current, main = mainSeriesRef.current
    if (!chart || !main) return null
    const ts = chart.timeScale()
    const raw = ts.coordinateToLogical(x as any)
    const price = main.coordinateToPrice(y)
    if (raw == null || price == null) return null
    const whole = raw as number
    const xa = ts.logicalToCoordinate(whole as Logical), xb = ts.logicalToCoordinate((whole + 1) as Logical)
    const logical = xa != null && xb != null && xb !== xa ? whole + (x - xa) / (xb - xa) : whole
    const t = getTimeIndex().logicalToTime(logical)
    return { logical: Math.round(logical * 1000) / 1000, price, t: t != null ? Math.round(t) : undefined }
  }, [getTimeIndex])
  // Extended-hours shading applies to plain US-listed equities/ETFs (the only
  // instruments Yahoo returns pre/post bars for). Futures, FX, crypto, ratios,
  // macro series and foreign listings (dotted suffix) are excluded.
  const extHoursRef = useRef(false)
  useEffect(() => {
    const v = symbol.trim().toUpperCase()
    extHoursRef.current = !!v && !/^(FRED|DBN):/.test(v) && !/[/^=.]/.test(v) && !/-USD$/.test(v)
  }, [symbol])
  const earningsRef = useRef(earningsMarks); useEffect(() => { earningsRef.current = earningsMarks }, [earningsMarks])
  const extSessionRef = useRef(extSession); extSessionRef.current = extSession
  // Session of each bar ('pre' | 'post' | '' regular), keyed by bar time: the
  // overlay repaints on every pan and time-zone formatting is slow.
  const sessionCacheRef = useRef(new Map<number, string>())
  const dividendsRef = useRef(dividendMarks); useEffect(() => { dividendsRef.current = dividendMarks }, [dividendMarks])
  const indicatorsRef = useRef(indicators); useEffect(() => { indicatorsRef.current = indicators }, [indicators])
  const themeRef = useRef(themeTokens); useEffect(() => { themeRef.current = themeTokens }, [themeTokens])
  const chartStyleRef = useRef(chartStyle); useEffect(() => { chartStyleRef.current = chartStyle }, [chartStyle])

  // Sync prop → state (currency pairs typed as EUR/USD become EURUSD=X candles)
  useEffect(() => {
    const next = normalizeSymbol(propSymbol)
    if (next !== symbol) { setSymbol(next) }
  }, [propSymbol])

  const currentRange = useMemo(() => RANGE_OPTS.find(r => r.key === rangeKey) || RANGE_OPTS[3], [rangeKey])

  // ========== Fetch Data ==========
  // `barsTagRef` records which symbol + timeframe the loaded bars belong to, and
  // `fetchSeqRef` lets a slow response for an abandoned selection be dropped.
  const fetchSeqRef = useRef(0)
  const barsTagRef = useRef('')
  const fetchData = useCallback(async () => {
    const seq = ++fetchSeqRef.current
    const tag = `${symbol}|${rangeKey}`
    setLoading(true)
    setError(null)
    try {
      // Macro / economic series (CPI, PPI, Fed Funds, ISM PMI, etc.) are served
      // from FRED or DBnomics.
      const isFred = isMacroSymbol(symbol)
      // Relative-strength ratio chart: "SPY/QQQ" → one line of SPY ÷ QQQ.
      const isRatio = !isFred && /^[^/]+\/[^/]+$/.test(symbol.trim())
      // Fetch a larger range when warm-up is configured so long MAs cover the full window.
      const fetchRange = WARMUP_FETCH[rangeKey] || currentRange.range

      // Helper: fetch + normalize bars for a single Yahoo symbol.
      const fetchYahooBarsAt = async (sym: string, range: string, interval: string): Promise<Bar[]> => {
        const q = new URLSearchParams({ symbol: sym, range, interval })
        const r = await fetch(`/api/yahoo-history?${q}`, { cache: 'no-store', signal: AbortSignal.timeout(12000) })
        if (!r.ok) throw new Error(`API ${r.status}`)
        const j = await r.json()
        const rw = j?.bars || j?.data?.bars || j?.data || []
        if (!Array.isArray(rw)) return []
        return rw
          .filter((b: any) => b && Number.isFinite(b.close) && b.close > 0)
          .map((b: any) => ({
            time: typeof b.time === 'number' ? (b.time > 1e12 ? Math.floor(b.time / 1000) : b.time) : Math.floor(new Date(b.time).getTime() / 1000),
            open: b.open || b.close, high: b.high || b.close, low: b.low || b.close, close: b.close, volume: b.volume || 0,
          }))
          .filter((b: Bar) => isSaneEpoch(b.time))
          .sort((a: Bar, b: Bar) => a.time - b.time)
      }
      const fetchYahooBars = (sym: string, range: string) => fetchYahooBarsAt(sym, range, currentRange.interval)

      if (isRatio) {
        const [numSym, denSym] = symbol.split('/').map((s) => s.trim())
        let [numBars, denBars] = await Promise.all([
          fetchYahooBars(numSym, fetchRange).catch(() => [] as Bar[]),
          fetchYahooBars(denSym, fetchRange).catch(() => [] as Bar[]),
        ])
        // Some instruments have no intraday history — fall back to daily bars
        // instead of showing an error.
        if ((numBars.length < 2 || denBars.length < 2) && /(m|h)$/i.test(currentRange.interval)) {
          ;[numBars, denBars] = await Promise.all([
            fetchYahooBarsAt(numSym, '6mo', '1d').catch(() => [] as Bar[]),
            fetchYahooBarsAt(denSym, '6mo', '1d').catch(() => [] as Bar[]),
          ])
        }
        if (numBars.length < 2 || denBars.length < 2) throw new Error(`No data for ${symbol}`)
        // Align by timestamp and divide to build the relative-strength series.
        const denMap = new Map<number, Bar>()
        for (const b of denBars) denMap.set(b.time, b)
        const ratio: Bar[] = []
        for (const n of numBars) {
          const d = denMap.get(n.time)
          if (!d || d.close <= 0) continue
          ratio.push({
            time: n.time,
            open: (n.open) / (d.open || d.close),
            high: (n.high) / (d.high || d.close),
            low: (n.low) / (d.low || d.close),
            close: n.close / d.close,
            volume: 0,
          })
        }
        if (ratio.length < 2) throw new Error(`No overlapping data for ${symbol}`)
        const seenR = new Set<number>()
        const uniqueR = ratio.filter((b) => { if (seenR.has(b.time)) return false; seenR.add(b.time); return true })
        if (seq !== fetchSeqRef.current) return
        barsTagRef.current = tag
        setBars(uniqueR)
        const lastR = uniqueR[uniqueR.length - 1]
        const prevR = uniqueR[uniqueR.length - 2]
        setLastPrice({
          price: lastR.close,
          change: lastR.close - prevR.close,
          changePct: prevR.close ? ((lastR.close - prevR.close) / prevR.close) * 100 : 0,
        })
        return
      }

      let raw: any[] = []
      if (isFred) {
        const endpoint = /^dbn:/i.test(symbol)
          ? `/api/dbnomics-history?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(currentRange.range)}`
          : `/api/fred-history?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(currentRange.range)}`
        const res = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(isFred ? 25000 : 12000) })
        if (!res.ok) {
          if (res.status === 503) throw new Error('Macro data unavailable (FRED API key not configured)')
          const detail = await res.json().then((j) => (typeof j?.error === 'string' ? j.error : '')).catch(() => '')
          throw new Error(detail ? `Source unavailable: ${detail}` : `API ${res.status}`)
        }
        const json = await res.json()
        raw = json?.bars || json?.data?.bars || json?.data || []
      } else {
        const loadRaw = async (range: string, interval: string, prepost: boolean): Promise<any[]> => {
          const qs = new URLSearchParams({ symbol, range, interval })
          // Include pre-market / after-hours bars on intraday intervals so the
          // chart shows extended-hours trading (premarket).
          if (prepost) qs.set('prepost', '1')
          const res = await fetch(`/api/yahoo-history?${qs}`, { cache: 'no-store', signal: AbortSignal.timeout(12000) })
          if (!res.ok) throw new Error(`API ${res.status}`)
          const json = await res.json()
          const rw = json?.bars || json?.data?.bars || json?.data || []
          return Array.isArray(rw) ? rw : []
        }
        const subDaily = /(m|h)$/i.test(currentRange.interval)
        // Extended hours on every sub-daily timeframe, hourly bars included.
        const isIntraday = subDaily
        try {
          raw = await loadRaw(fetchRange, currentRange.interval, isIntraday)
        } catch (e) {
          if (!subDaily && fetchRange === currentRange.range) throw e
          raw = []
        }
        // The warm-up window can predate an instrument's listing (Yahoo errors on
        // e.g. range=5y for young futures/stocks) — retry with the plain range.
        if (raw.length < 2 && fetchRange !== currentRange.range) {
          try { raw = await loadRaw(currentRange.range, currentRange.interval, isIntraday) } catch { raw = [] }
        }
        // Symbols without intraday history (many macro/OTC/foreign listings)
        // gracefully fall back to daily bars instead of erroring out.
        if (raw.length < 2 && subDaily) {
          raw = await loadRaw('6mo', '1d', false)
        }
      }
      if (!Array.isArray(raw) || raw.length < 2) throw new Error('No data for this symbol')
      const parsed: Bar[] = raw
        .filter((b: any) => b && Number.isFinite(b.close) && (isFred || b.close > 0))
        .map((b: any) => ({
          time: typeof b.time === 'number' ? (b.time > 1e12 ? Math.floor(b.time / 1000) : b.time) : Math.floor(new Date(b.time).getTime() / 1000),
          open: b.open || b.close,
          high: b.high || b.close,
          low: b.low || b.close,
          close: b.close,
          volume: b.volume || 0,
        }))
        .filter((b: Bar) => isSaneEpoch(b.time))
        .sort((a: Bar, b: Bar) => a.time - b.time)

      // Deduplicate by time
      const seen = new Set<number>()
      const unique = parsed.filter(b => { if (seen.has(b.time)) return false; seen.add(b.time); return true })
      if (seq !== fetchSeqRef.current) return
      barsTagRef.current = tag
      setBars(unique)

      // Last price info
      if (unique.length >= 2) {
        const last = unique[unique.length - 1]
        const prev = unique[unique.length - 2]
        setLastPrice({
          price: last.close,
          change: last.close - prev.close,
          changePct: prev.close ? ((last.close - prev.close) / prev.close) * 100 : 0,
        })
      }
    } catch (e: any) {
      if (seq !== fetchSeqRef.current) return
      const msg: string = e?.message || 'Failed to load data'
      // "API 404" is meaningless to users — the symbol simply doesn't exist.
      setError(/API 4\d\d/.test(msg) || /No data/i.test(msg) ? `Symbol not found: ${symbol}` : msg)
      setBars([])
      setLastPrice(null)
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false)
    }
  }, [symbol, currentRange, rangeKey])

  useEffect(() => { fetchData() }, [fetchData])

  // ========== Live updates ==========
  // The historical fetch above runs only on symbol/range change, so candles stay
  // frozen. This effect polls the latest bar and pushes it into the chart via
  // series.update() — which updates the forming candle (or appends a new one)
  // WITHOUT resetting the user's zoom/pan or reloading the whole dataset.
  useEffect(() => {
    // Macro (FRED/DBnomics) and relative-strength ratio charts have no intraday ticks.
    const isFred = isMacroSymbol(symbol)
    const isRatio = !isFred && /^[^/]+\/[^/]+$/.test(symbol.trim())
    if (isFred || isRatio) return
    // Only ranges whose right-most bar is "today/now" benefit from live ticks.
    // Skip weekly/monthly intervals (5Y/MAX) where a live tick is meaningless.
    const iv = currentRange.interval
    const isIntraday = /m$|h$/.test(iv)
    const isDaily = iv === '1d'
    if (!isIntraday && !isDaily) return

    const pollMs = isIntraday ? 15000 : 30000
    // Fetch the freshest window only: a tiny slice keeps the request light.
    const liveRange = isIntraday ? '1d' : '5d'

    const isSane = (t: number) => isSaneEpoch(t)
    const toSec = (t: any): number =>
      typeof t === 'number' ? (t > 1e12 ? Math.floor(t / 1000) : t) : Math.floor(new Date(t).getTime() / 1000)
    const formatTime = (t: number): Time => {
      if (isIntraday) return t as Time
      const d = new Date(t * 1000)
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}` as Time
    }

    let stopped = false
    const tick = async () => {
      if (stopped) return
      // Don't poll while the tab is hidden — saves rate limit + battery.
      if (typeof document !== 'undefined' && document.hidden) return
      const main = mainSeriesRef.current
      const cur = barsRef.current
      if (!main || cur.length < 2) return
      try {
        const q = new URLSearchParams({ symbol, range: liveRange, interval: iv })
        if (isIntraday) q.set('prepost', '1')
        const r = await fetch(`/api/yahoo-history?${q}`, { cache: 'no-store', signal: AbortSignal.timeout(9000) })
        if (!r.ok || stopped) return
        const j = await r.json()
        const rw = j?.bars || j?.data?.bars || j?.data || []
        if (!Array.isArray(rw) || rw.length === 0) return
        const live: Bar[] = rw
          .filter((b: any) => b && Number.isFinite(b.close) && b.close > 0)
          .map((b: any) => ({
            time: toSec(b.time),
            open: b.open || b.close, high: b.high || b.close, low: b.low || b.close, close: b.close, volume: b.volume || 0,
          }))
          .filter((b: Bar) => isSane(b.time))
          .sort((a: Bar, b: Bar) => a.time - b.time)
        if (live.length === 0 || stopped) return

        const lb = live[live.length - 1]
        const lastKnown = cur[cur.length - 1]
        // Only forward in time: update() throws if the time goes backwards.
        if (lb.time < lastKnown.time) return

        const t = formatTime(lb.time)
        const style = chartStyleRef.current
        if (style === 'candle') {
          main.update({ time: t, open: lb.open, high: lb.high, low: lb.low, close: lb.close } as CandlestickData)
        } else {
          main.update({ time: t, value: lb.close } as LineData)
        }
        // Volume bar (if shown) for the same slot.
        const vs = volumeSeriesRef.current
        if (vs) {
          const up = lb.close >= lb.open
          vs.update({ time: t, value: lb.volume, color: up ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.35)' } as HistogramData)
        }

        // Keep barsRef in sync so the volume-profile overlay and headers match.
        const next = cur.slice()
        if (lb.time === lastKnown.time) next[next.length - 1] = lb
        else next.push(lb)
        barsRef.current = next

        // Refresh the price header against the prior bar's close.
        const prevClose = (lb.time === lastKnown.time ? cur[cur.length - 2] : lastKnown)?.close
        if (prevClose) {
          setLastPrice({ price: lb.close, change: lb.close - prevClose, changePct: (lb.close - prevClose) / prevClose * 100 })
        }
      } catch { /* transient network error — try again next tick */ }
    }

    const id = window.setInterval(tick, pollMs)
    // Kick once shortly after mount so the first tick isn't a full interval away.
    const warm = window.setTimeout(tick, 4000)
    const onVis = () => { if (!document.hidden) tick() }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      stopped = true
      window.clearInterval(id)
      window.clearTimeout(warm)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [symbol, currentRange])

  // Fetch compare symbols bars (normalized performance overlays)
  useEffect(() => {
    if (!compareSyms.length) { setCompareData({}); return }
    let cancelled = false
    ;(async () => {
      const entries = await Promise.all(
        compareSyms.map(async (sym): Promise<[string, Bar[]]> => {
          try {
            const qs = new URLSearchParams({ symbol: sym, range: currentRange.range, interval: currentRange.interval })
            const res = await fetch(`/api/yahoo-history?${qs}`, { cache: 'no-store', signal: AbortSignal.timeout(12000) })
            if (!res.ok) throw new Error()
            const json = await res.json()
            const raw = json?.bars || json?.data?.bars || json?.data || []
            if (!Array.isArray(raw)) throw new Error()
            const parsed: Bar[] = raw
              .filter((b: any) => b && Number.isFinite(b.close) && b.close > 0)
              .map((b: any) => ({
                time: typeof b.time === 'number' ? (b.time > 1e12 ? Math.floor(b.time / 1000) : b.time) : Math.floor(new Date(b.time).getTime() / 1000),
                open: b.open || b.close, high: b.high || b.close, low: b.low || b.close, close: b.close, volume: b.volume || 0,
              }))
              .filter((b: Bar) => isSaneEpoch(b.time))
              .sort((a: Bar, b: Bar) => a.time - b.time)
            return [sym, parsed]
          } catch {
            return [sym, []]
          }
        })
      )
      if (!cancelled) {
        const next: Record<string, Bar[]> = {}
        for (const [sym, b] of entries) next[sym] = b
        setCompareData(next)
      }
    })()
    return () => { cancelled = true }
  }, [compareSyms, currentRange])

  // Debounced autocomplete for the compare input (live Yahoo symbol search).
  useEffect(() => {
    const q = compareInput.trim()
    if (q.length < 1) { setCompareResults([]); return }
    let aborted = false
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/yahoo-search?q=${encodeURIComponent(q)}`, { cache: 'no-store', signal: AbortSignal.timeout(9000) })
        const json = await res.json()
        if (!aborted) setCompareResults(Array.isArray(json?.data) ? json.data.slice(0, 8) : [])
      } catch {
        if (!aborted) setCompareResults([])
      }
    }, 220)
    return () => { aborted = true; clearTimeout(t) }
  }, [compareInput])

  // Add a symbol to the compare overlays (used by Enter key + dropdown click).
  const addCompareSymbol = useCallback((raw: string) => {
    const v = raw.trim().toUpperCase()
    if (!v) return
    if (!compareSyms.includes(v) && v !== symbol.toUpperCase() && compareSyms.length < COMPARE_COLORS.length) {
      setCompareSyms([...compareSyms, v])
    }
    setCompareInput('')
    setCompareResults([])
    setCompareSearchOpen(false)
  }, [compareSyms, symbol, setCompareSyms])

  // ===== Chart navigation (zoom / scroll / reset) =====
  // Zoom by shrinking/expanding the visible logical range around its center.
  const zoomChart = useCallback((factor: number) => {
    const chart = chartRef.current
    if (!chart) return
    const ts = chart.timeScale()
    const r = ts.getVisibleLogicalRange()
    if (!r) return
    const center = (r.from + r.to) / 2
    const half = ((r.to - r.from) / 2) * factor
    try { ts.setVisibleLogicalRange({ from: center - half, to: center + half }) } catch { /* ignore */ }
  }, [])
  // Scroll left/right by a fraction of the current window width.
  const scrollChart = useCallback((dir: -1 | 1, fraction = 0.25) => {
    const chart = chartRef.current
    if (!chart) return
    const ts = chart.timeScale()
    const r = ts.getVisibleLogicalRange()
    if (!r) return
    const shift = (r.to - r.from) * fraction * dir
    try { ts.setVisibleLogicalRange({ from: r.from + shift, to: r.to + shift }) } catch { /* ignore */ }
  }, [])
  const resetChartView = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    try { chart.timeScale().fitContent() } catch { /* ignore */ }
  }, [])


  // ========== Chart Creation / Update ==========
  // Tick used to safely re-trigger the effect once when the container width is 0
  // on first paint (flex layouts). Bumped at most once per mount cycle.
  const [layoutTick, setLayoutTick] = useState(0)
  useEffect(() => {
    if (!chartContainerRef.current || bars.length < 2) return
    // Right after a symbol or timeframe switch the bars in state are still the
    // previous selection's. Building with them puts candles (and every drawing)
    // in the wrong place for a moment, and intraday bars keyed by date even
    // fail to render — so wait for the set that matches the selection.
    if (barsTagRef.current !== `${symbol}|${rangeKey}`) {
      mainSeriesRef.current = null
      const oc = overlayCanvasRef.current
      oc?.getContext('2d')?.clearRect(0, 0, oc.width, oc.height)
      return
    }
    if (chartContainerRef.current.clientWidth === 0) {
      const id = window.setTimeout(() => setLayoutTick(t => t + 1), 50)
      return () => window.clearTimeout(id)
    }
    let didCreate = false
    try {

    // Clean up previous chart
    if (chartRef.current) {
      chartRef.current.remove()
      chartRef.current = null
    }
    overlaySeriesRef.current = []
    volumeSeriesRef.current = null

    const container = chartContainerRef.current
    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight || height,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: themeTokens.text,
        fontSize: 11,
      },
      grid: {
        vertLines: { color: themeTokens.grid },
        horzLines: { color: themeTokens.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: themeTokens.cross, width: 1, style: LineStyle.Dashed, labelBackgroundColor: themeTokens.crossLabel },
        horzLine: { color: themeTokens.cross, width: 1, style: LineStyle.Dashed, labelBackgroundColor: themeTokens.crossLabel },
      },
      rightPriceScale: {
        borderColor: themeTokens.axisBorder,
        scaleMargins: { top: 0.05, bottom: indicators.has('volume') ? 0.25 : 0.05 },
        // Linear auto-scaling fills the vertical space with the real price range.
        // (A forced logarithmic axis squashed the candles into a thin middle band
        // on long ranges like MAX/5Y, leaving empty space top & bottom.)
        mode: SCALE_MODE[scaleModeRef.current] ?? PriceScaleMode.Normal,
        invertScale: scaleInvertRef.current,
        autoScale: true,
      },
      timeScale: {
        borderColor: themeTokens.axisBorder,
        timeVisible: /m$|h$/.test(currentRange.interval),
        secondsVisible: false,
      },
      handleScroll: { vertTouchDrag: true },
    })
    chartRef.current = chart

    // Format time for chart.
    // lightweight-charts v5 accepts either UTCTimestamp (seconds, number) OR 'YYYY-MM-DD' string.
    // Intraday intervals MUST use a numeric timestamp, otherwise multiple bars per day
    // collapse to the same key and setData() throws "data must be asc ordered by time".
    const isIntraday = /m$|h$/.test(currentRange.interval)
    const formatTime = (t: number): Time => {
      if (isIntraday) return t as Time // t is already in seconds
      const d = new Date(t * 1000)
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}` as Time
    }
    // A rebuilt chart has a new time scale: drawings re-resolve against it.
    formatTimeRef.current = formatTime
    timeIndexCacheRef.current = null

    const candleData: CandlestickData[] = bars.map(b => ({
      time: formatTime(b.time) as Time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
    }))
    const timeLabels = bars.map(b => formatTime(b.time) as Time)
    const closes = bars.map(b => b.close)

    // Macro / FRED series carry a single value per date — render them as a line
    // (candles would just show flat crosses). Ratio (relative-strength) charts
    // also read best as a single line.
    const isFredSeries = isMacroSymbol(symbol)
    const isRatioSeries = !isFredSeries && /^[^/]+\/[^/]+$/.test(symbol.trim())
    const candleFamily = ['candle', 'hollow', 'heikin', 'bar'].includes(chartStyle)
    const effStyle: ChartStyle = (isFredSeries || isRatioSeries) && candleFamily ? 'line' : chartStyle

    // Main series
    if (effStyle === 'candle' || effStyle === 'hollow' || effStyle === 'heikin') {
      const hollow = effStyle === 'hollow'
      // TradingView palette: flat teal/red bodies, matching borders + wicks.
      const cs = chart.addSeries(CandlestickSeries, {
        upColor: hollow ? 'rgba(0,0,0,0)' : '#089981',
        downColor: '#f23645',
        borderUpColor: '#089981',
        borderDownColor: '#f23645',
        wickUpColor: '#089981',
        wickDownColor: '#f23645',
      })
      // Heikin-Ashi transform: smoothed candles from raw OHLC.
      let seriesData: CandlestickData[] = candleData
      if (effStyle === 'heikin' && bars.length) {
        const ha: CandlestickData[] = []
        let prevO = bars[0].open, prevC = bars[0].close
        for (let i = 0; i < bars.length; i++) {
          const b = bars[i]
          const cVal = (b.open + b.high + b.low + b.close) / 4
          const oVal = i === 0 ? (b.open + b.close) / 2 : (prevO + prevC) / 2
          ha.push({ time: timeLabels[i], open: oVal, high: Math.max(b.high, oVal, cVal), low: Math.min(b.low, oVal, cVal), close: cVal })
          prevO = oVal; prevC = cVal
        }
        seriesData = ha
      }
      // Volume Candles: repaint each candle by relative volume (vs its N-bar
      // average) — heavy-volume bars glow, quiet bars fade.
      const vcCfg = cfgFor('volcandles')
      if (effStyle === 'candle' && indicators.has('volcandles') && vcCfg.visible !== false) {
        const per = Math.max(2, vcCfg.period || 20)
        const tint = (hex: string, a: number): string => {
          const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
          if (!m) return hex
          const n = parseInt(m[1], 16)
          return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
        }
        const upC = vcCfg.color || '#089981'
        const dnC = vcCfg.color2 || '#f23645'
        let volSum = 0
        const colored = seriesData.map((cd, i) => {
          const v = bars[i]?.volume || 0
          volSum += v
          if (i >= per) volSum -= bars[i - per]?.volume || 0
          const avg = volSum / Math.min(i + 1, per)
          const rel = avg > 0 ? v / avg : 1
          // Opacity 0.25 (dead volume) → 1 (≥2× average volume)
          const a = Math.max(0.25, Math.min(1, 0.25 + (rel / 2) * 0.75))
          const base = cd.close >= cd.open ? upC : dnC
          const col = tint(base, a)
          return { ...cd, color: col, borderColor: col, wickColor: col }
        })
        cs.setData(colored)
      } else {
        cs.setData(seriesData)
      }
      mainSeriesRef.current = cs
    } else if (effStyle === 'bar') {
      const bs = chart.addSeries(BarSeries, {
        upColor: '#089981',
        downColor: '#f23645',
        thinBars: false,
      })
      bs.setData(candleData)
      mainSeriesRef.current = bs
    } else if (effStyle === 'baseline') {
      const base = closes.length ? closes[0] : 0
      const bl = chart.addSeries(BaselineSeries, {
        baseValue: { type: 'price', price: base },
        topLineColor: '#22c55e',
        topFillColor1: 'rgba(34,197,94,0.28)',
        topFillColor2: 'rgba(34,197,94,0.03)',
        bottomLineColor: '#ef4444',
        bottomFillColor1: 'rgba(239,68,68,0.03)',
        bottomFillColor2: 'rgba(239,68,68,0.28)',
        lineWidth: 2,
      })
      bl.setData(closes.map((c, i) => ({ time: timeLabels[i], value: c } as LineData)))
      mainSeriesRef.current = bl
    } else if (effStyle === 'line') {
      const ls = chart.addSeries(LineSeries, {
        color: '#3b82f6',
        lineWidth: 2,
        crosshairMarkerVisible: true,
        crosshairMarkerRadius: 4,
      })
      ls.setData(closes.map((c, i) => ({ time: timeLabels[i], value: c } as LineData)))
      mainSeriesRef.current = ls
    } else {
      // area
      const as_ = chart.addSeries(AreaSeries, {
        topColor: 'rgba(59,130,246,0.4)',
        bottomColor: 'rgba(59,130,246,0.02)',
        lineColor: '#3b82f6',
        lineWidth: 2,
      })
      as_.setData(closes.map((c, i) => ({ time: timeLabels[i], value: c } as LineData)))
      mainSeriesRef.current = as_
    }

    // ===== Price alert lines (TradingView-style horizontal markers) =====
    priceLinesRef.current = []
    if (mainSeriesRef.current && currentAlerts.length) {
      for (const a of currentAlerts) {
        try {
          const pl = mainSeriesRef.current.createPriceLine({
            price: a.price,
            color: '#f59e0b',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: `⏰ ${a.price}`,
          })
          priceLinesRef.current.push(pl)
        } catch { /* ignore */ }
      }
    }

    // ===== Earnings "E" markers are drawn on the overlay canvas (bottom lane) =====

    // ===== Helper to add overlay line =====
    const addOverlay = (vals: (number | null)[], color: string, style: LineStyle = LineStyle.Solid, width = 1) => {
      const ls = chart.addSeries(LineSeries, { color, lineWidth: width as 1 | 2 | 3 | 4, lineStyle: style, crosshairMarkerVisible: false, priceLineVisible: false, lastValueVisible: false })
      ls.setData(vals.map((v, i) => v !== null ? { time: timeLabels[i], value: v } as LineData : null).filter(Boolean) as LineData[])
      overlaySeriesRef.current.push(ls)
    }

    // Per-indicator user config (color/length/width/style/mult/OB-OS). `on(key)`
    // returns true when the indicator is enabled AND its config is visible.
    const cfg = (key: IndicatorKey): IndicatorConfig => cfgFor(key)
    const on = (key: IndicatorKey): boolean => indicators.has(key) && cfgFor(key).visible !== false
    // Add transparency to a #rrggbb colour (for bands / histograms / guides).
    const hexA = (color: string, a: number): string => {
      const m = /^#?([0-9a-f]{6})$/i.exec(color.trim())
      if (!m) return color
      const n = parseInt(m[1], 16)
      return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
    }

    // Check how many sub-panels we need (for proper margin allocation)
    const subPanelKeys: IndicatorKey[] = ['rsi', 'macd', 'stochastic', 'cci', 'williamsR', 'mom', 'atr', 'obv', 'stddev', 'mfi', 'cmf', 'adl', 'chaikinosc', 'forceindex', 'adx', 'stochrsi', 'roc', 'trix', 'uo', 'ao', 'ppo', 'aroon', 'vortex', 'cta', 'eqrisk', 'mktsent']
    const activeSubPanels = subPanelKeys.filter(k => indicators.has(k))
    const hasVolume = indicators.has('volume')

    // Volume
    if (hasVolume) {
      const vs = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: 'volume',
      })
      chart.priceScale('volume').applyOptions({
        scaleMargins: { top: 0.82, bottom: 0 },
      })
      vs.setData(bars.map((b, i) => ({
        time: timeLabels[i],
        value: b.volume,
        color: b.close >= b.open ? hexA(cfg('volume').color, 0.35) : hexA(cfg('volume').color2 || '#ef4444', 0.35),
      } as HistogramData)))
      volumeSeriesRef.current = vs
    }

    // ── Trend Overlays ──
    if (on('sma20')) { const c = cfg('sma20'); addOverlay(computeSMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('sma50')) { const c = cfg('sma50'); addOverlay(computeSMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('sma100')) { const c = cfg('sma100'); addOverlay(computeSMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('sma200')) { const c = cfg('sma200'); addOverlay(computeSMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('ema9')) { const c = cfg('ema9'); addOverlay(computeEMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('ema20')) { const c = cfg('ema20'); addOverlay(computeEMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('ema50')) { const c = cfg('ema50'); addOverlay(computeEMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('ema200')) { const c = cfg('ema200'); addOverlay(computeEMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('wma20')) { const c = cfg('wma20'); addOverlay(computeWMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('wma50')) { const c = cfg('wma50'); addOverlay(computeWMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('hma')) { const c = cfg('hma'); addOverlay(computeHMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('dema')) { const c = cfg('dema'); addOverlay(computeDEMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('tema')) { const c = cfg('tema'); addOverlay(computeTEMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('vwma')) { const c = cfg('vwma'); addOverlay(computeVWMA(bars, c.period!), c.color, c.style, c.width) }
    if (on('alma')) { const c = cfg('alma'); addOverlay(computeALMA(closes, c.period!), c.color, c.style, c.width) }
    if (on('kama')) { const c = cfg('kama'); addOverlay(computeKAMA(closes, c.period!), c.color, c.style, c.width) }

    // Parabolic SAR (plotted as a thin dotted line tracing the stops)
    if (on('psar')) { const c = cfg('psar'); addOverlay(computePSAR(bars), c.color, c.style, c.width) }

    // SuperTrend (trailing ATR line)
    if (on('supertrend')) {
      const c = cfg('supertrend')
      const st = computeSuperTrend(bars, c.period!, c.mult!)
      // Split into up/down colored segments by inserting nulls on direction flips.
      const upLine = st.line.map((v, i) => st.up[i] ? v : null)
      const downLine = st.line.map((v, i) => !st.up[i] ? v : null)
      addOverlay(upLine, c.color, c.style, c.width)
      addOverlay(downLine, c.color2 || '#ef4444', c.style, c.width)
    }

    // Ichimoku Cloud
    if (on('ichimoku')) {
      const c = cfg('ichimoku')
      const ichi = computeIchimoku(bars, c.period!, c.period2!, c.period3!)
      addOverlay(ichi.tenkanSen, c.color, LineStyle.Solid, c.width) // Tenkan
      addOverlay(ichi.kijunSen, c.color2 || '#dc2626', LineStyle.Solid, c.width)  // Kijun
      addOverlay(ichi.senkouA, hexA(c.color, 0.5), LineStyle.Dotted) // Senkou A
      addOverlay(ichi.senkouB, hexA(c.color2 || '#dc2626', 0.5), LineStyle.Dotted) // Senkou B
    }

    // ── Volatility Overlays ──
    if (on('bb')) {
      const c = cfg('bb')
      const { basis, upper, lower } = computeBB(closes, c.period!, c.mult!)
      addOverlay(upper, hexA(c.color, 0.6), c.style, c.width)
      addOverlay(basis, hexA(c.color, 0.35), LineStyle.Dashed, c.width)
      addOverlay(lower, hexA(c.color, 0.6), c.style, c.width)
    }
    if (on('keltner')) {
      const c = cfg('keltner')
      const kc = computeKeltner(bars, c.period!, c.period2!, c.mult!)
      addOverlay(kc.upper, hexA(c.color, 0.6), c.style, c.width)
      addOverlay(kc.basis, hexA(c.color, 0.35), LineStyle.Dashed, c.width)
      addOverlay(kc.lower, hexA(c.color, 0.6), c.style, c.width)
    }
    if (on('donchian')) {
      const c = cfg('donchian')
      const dc = computeDonchian(bars, c.period!)
      addOverlay(dc.upper, hexA(c.color, 0.6), c.style, c.width)
      addOverlay(dc.lower, hexA(c.color, 0.6), c.style, c.width)
    }
    if (on('envelopes')) {
      const c = cfg('envelopes')
      const env = computeEnvelopes(closes, c.period!, c.mult!)
      addOverlay(env.upper, hexA(c.color, 0.65), c.style, c.width)
      addOverlay(env.basis, hexA(c.color, 0.35), LineStyle.Dashed, c.width)
      addOverlay(env.lower, hexA(c.color, 0.65), c.style, c.width)
    }

    // ── Volume Overlays ──
    if (on('vwap')) { const c = cfg('vwap'); addOverlay(computeVWAP(bars), c.color, c.style, c.width) }

    // ── Volume Profile (POC + Value Area as horizontal bands) ──
    if (indicators.has('volprofile')) {
      const vp = computeVolumeProfile(bars)
      if (vp) {
        const drawVPLine = (val: number, color: string, style: LineStyle, width = 1, title?: string) => {
          const ls = chart.addSeries(LineSeries, {
            color, lineWidth: width as 1 | 2 | 3 | 4, lineStyle: style,
            crosshairMarkerVisible: false, lastValueVisible: true, priceLineVisible: false,
            ...(title ? { title } : {}),
          })
          ls.setData(timeLabels.map(t => ({ time: t, value: val } as LineData)))
          overlaySeriesRef.current.push(ls)
        }
        drawVPLine(vp.poc, '#facc15', LineStyle.Solid, 2, 'POC')
        drawVPLine(vp.vah, 'rgba(250,204,21,0.5)', LineStyle.Dashed, 1, 'VAH')
        drawVPLine(vp.val, 'rgba(250,204,21,0.5)', LineStyle.Dashed, 1, 'VAL')
      }
    }

    // ── Pivot Points (horizontal lines) ──
    if (indicators.has('pivots') && bars.length >= 2) {
      const pv = computePivots(bars)
      if (pv) {
        const drawHLine = (val: number, color: string, style: LineStyle) => {
          const ls = chart.addSeries(LineSeries, { color, lineWidth: 1, lineStyle: style, crosshairMarkerVisible: false, lastValueVisible: true, priceLineVisible: false })
          ls.setData(timeLabels.map(t => ({ time: t, value: val } as LineData)))
          overlaySeriesRef.current.push(ls)
        }
        drawHLine(pv.pp, '#94a3b8', LineStyle.Solid)
        drawHLine(pv.r1, 'rgba(239,68,68,0.6)', LineStyle.Dashed)
        drawHLine(pv.r2, 'rgba(239,68,68,0.4)', LineStyle.Dotted)
        drawHLine(pv.s1, 'rgba(34,197,94,0.6)', LineStyle.Dashed)
        drawHLine(pv.s2, 'rgba(34,197,94,0.4)', LineStyle.Dotted)
      }
    }

    // ── Sub-panel indicators (each rendered in its OWN pane below the price chart) ──
    // lightweight-charts v5 supports real panes via the third arg of addSeries.
    // Pane 0 = main price + volume overlay. Pane 1, 2, … = sub-indicators.
    let nextPaneIdx = 1
    const paneMap = new Map<string, number>()
    const getPane = (key: string) => {
      if (!paneMap.has(key)) paneMap.set(key, nextPaneIdx++)
      return paneMap.get(key)!
    }

    const addSubLine = (vals: (number | null)[], key: string, color: string, style: LineStyle = LineStyle.Solid, width = 1) => {
      const pane = getPane(key)
      const ls = chart.addSeries(LineSeries, {
        color, lineWidth: width as 1 | 2 | 3 | 4, lineStyle: style, crosshairMarkerVisible: false,
        lastValueVisible: true,
      }, pane)
      ls.setData(vals.map((v, i) => v !== null ? { time: timeLabels[i], value: v } as LineData : null).filter(Boolean) as LineData[])
      overlaySeriesRef.current.push(ls)
      return ls
    }

    const addSubHistogram = (vals: (number | null)[], key: string, upColor = '#22c55e', downColor = '#ef4444') => {
      const pane = getPane(key)
      const hs = chart.addSeries(HistogramSeries, {}, pane)
      hs.setData(vals.map((v, i) => v !== null ? ({
        time: timeLabels[i], value: v,
        color: v >= 0 ? hexA(upColor, 0.6) : hexA(downColor, 0.6),
      } as HistogramData) : null).filter(Boolean) as HistogramData[])
      overlaySeriesRef.current.push(hs)
    }

    // Horizontal guide line (e.g. RSI overbought/oversold) in a given pane.
    const addGuide = (key: string, value: number, color: string) => {
      const ls = chart.addSeries(LineSeries, { color, lineWidth: 1, lineStyle: LineStyle.Dotted, crosshairMarkerVisible: false, lastValueVisible: false }, getPane(key))
      ls.setData(timeLabels.map(t => ({ time: t, value } as LineData)))
      overlaySeriesRef.current.push(ls)
    }

    // RSI
    if (on('rsi')) {
      const c = cfg('rsi')
      const sid = 'rsi-panel'
      addSubLine(computeRSI(closes, c.period!), sid, c.color, c.style, c.width)
      addGuide(sid, c.os ?? 30, 'rgba(34,197,94,0.3)')
      addGuide(sid, c.ob ?? 70, 'rgba(239,68,68,0.3)')
    }

    // MACD
    if (on('macd')) {
      const c = cfg('macd')
      const m = computeMACD(closes, c.period!, c.period2!, c.period3!)
      const sid = 'macd-panel'
      addSubLine(m.macdLine, sid, c.color, c.style, c.width)
      addSubLine(m.signal, sid, c.color2 || '#f97316', LineStyle.Dashed, c.width)
      addSubHistogram(m.histogram, sid, c.color, c.color2 || '#ef4444')
    }

    // Stochastic
    if (on('stochastic')) {
      const c = cfg('stochastic')
      const s = computeStochastic(bars, c.period!, c.period2!)
      const sid = 'stoch-panel'
      addSubLine(s.kLine, sid, c.color, c.style, c.width)
      addSubLine(s.dLine, sid, c.color2 || '#f97316', LineStyle.Dashed, c.width)
      addGuide(sid, c.os ?? 20, 'rgba(34,197,94,0.3)')
      addGuide(sid, c.ob ?? 80, 'rgba(239,68,68,0.3)')
    }

    // CCI
    if (on('cci')) {
      const c = cfg('cci')
      const sid = 'cci-panel'
      addSubLine(computeCCI(bars, c.period!), sid, c.color, c.style, c.width)
    }

    // Williams %R
    if (on('williamsR')) {
      const c = cfg('williamsR')
      const sid = 'wr-panel'
      addSubLine(computeWilliamsR(bars, c.period!), sid, c.color, c.style, c.width)
    }

    // Momentum
    if (on('mom')) {
      const c = cfg('mom')
      const sid = 'mom-panel'
      addSubLine(computeMomentum(closes, c.period!), sid, c.color, c.style, c.width)
    }

    // ATR (sub-panel)
    if (on('atr')) {
      const c = cfg('atr')
      const sid = 'atr-panel'
      addSubLine(computeATR(bars, c.period!), sid, c.color, c.style, c.width)
    }

    // OBV (sub-panel)
    if (on('obv')) {
      const c = cfg('obv')
      const sid = 'obv-panel'
      addSubLine(computeOBV(bars).map(v => v as number | null), sid, c.color, c.style, c.width)
    }

    // Std Dev (sub-panel)
    if (on('stddev')) {
      const c = cfg('stddev')
      addSubLine(computeStdDev(closes, c.period!), 'stddev-panel', c.color, c.style, c.width)
    }

    // Money Flow Index (0-100, with OB/OS guides)
    if (on('mfi')) {
      const c = cfg('mfi')
      const sid = 'mfi-panel'
      addSubLine(computeMFI(bars, c.period!), sid, c.color, c.style, c.width)
      addGuide(sid, c.os ?? 20, 'rgba(34,197,94,0.3)')
      addGuide(sid, c.ob ?? 80, 'rgba(239,68,68,0.3)')
    }

    // Chaikin Money Flow (oscillates around 0)
    if (on('cmf')) {
      const c = cfg('cmf')
      addSubHistogram(computeCMF(bars, c.period!), 'cmf-panel', c.color, c.color2 || '#ef4444')
    }

    // Accumulation / Distribution Line
    if (on('adl')) {
      const c = cfg('adl')
      addSubLine(computeADL(bars).map(v => v as number | null), 'adl-panel', c.color, c.style, c.width)
    }

    // Chaikin Oscillator
    if (on('chaikinosc')) {
      const c = cfg('chaikinosc')
      addSubHistogram(computeChaikinOsc(bars), 'chaikinosc-panel', c.color, c.color2 || '#ef4444')
    }

    // Force Index
    if (on('forceindex')) {
      const c = cfg('forceindex')
      addSubHistogram(computeForceIndex(bars, c.period!), 'forceindex-panel', c.color, c.color2 || '#ef4444')
    }

    // ADX with +DI / -DI
    if (on('adx')) {
      const c = cfg('adx')
      const a = computeADX(bars, c.period!)
      const sid = 'adx-panel'
      addSubLine(a.adx, sid, c.color, c.style, c.width)
      addSubLine(a.plusDI, sid, c.color2 || '#22c55e', LineStyle.Solid, c.width)
      addSubLine(a.minusDI, sid, c.color3 || '#ef4444', LineStyle.Solid, c.width)
    }

    // Stochastic RSI
    if (on('stochrsi')) {
      const c = cfg('stochrsi')
      const s = computeStochRSI(closes, c.period!)
      const sid = 'stochrsi-panel'
      addSubLine(s.k, sid, c.color, c.style, c.width)
      addSubLine(s.d, sid, c.color2 || '#f97316', LineStyle.Dashed, c.width)
      addGuide(sid, c.os ?? 20, 'rgba(34,197,94,0.3)')
      addGuide(sid, c.ob ?? 80, 'rgba(239,68,68,0.3)')
    }

    // Rate of Change
    if (on('roc')) {
      const c = cfg('roc')
      addSubLine(computeROC(closes, c.period!), 'roc-panel', c.color, c.style, c.width)
    }

    // TRIX
    if (on('trix')) {
      const c = cfg('trix')
      addSubLine(computeTRIX(closes, c.period!), 'trix-panel', c.color, c.style, c.width)
    }

    // Ultimate Oscillator
    if (on('uo')) {
      const c = cfg('uo')
      addSubLine(computeUO(bars, c.period!, c.period2!, c.period3!), 'uo-panel', c.color, c.style, c.width)
    }

    // Awesome Oscillator (histogram)
    if (on('ao')) {
      const c = cfg('ao')
      addSubHistogram(computeAO(bars), 'ao-panel', c.color, c.color2 || '#ef4444')
    }

    // PPO
    if (on('ppo')) {
      const c = cfg('ppo')
      addSubLine(computePPO(closes, c.period!, c.period2!), 'ppo-panel', c.color, c.style, c.width)
    }

    // Aroon Up / Down
    if (on('aroon')) {
      const c = cfg('aroon')
      const ar = computeAroon(bars, c.period!)
      const sid = 'aroon-panel'
      addSubLine(ar.up, sid, c.color, c.style, c.width)
      addSubLine(ar.down, sid, c.color2 || '#ef4444', c.style, c.width)
    }

    // Vortex VI+ / VI-
    if (on('vortex')) {
      const c = cfg('vortex')
      const v = computeVortex(bars, c.period!)
      const sid = 'vortex-panel'
      addSubLine(v.plus, sid, c.color, c.style, c.width)
      addSubLine(v.minus, sid, c.color2 || '#ef4444', c.style, c.width)
    }

    // Chande Momentum Oscillator (-100..100) with OB/OS guides
    if (on('cmo')) {
      const c = cfg('cmo')
      const sid = 'cmo-panel'
      addSubLine(computeCMO(closes, c.period!), sid, c.color, c.style, c.width)
      addGuide(sid, c.ob ?? 50, 'rgba(239,68,68,0.3)')
      addGuide(sid, c.os ?? -50, 'rgba(34,197,94,0.3)')
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // CTA Trend Index (-100..+100): managed-futures style trend positioning
    if (on('cta')) {
      const c = cfg('cta')
      const sid = 'cta-panel'
      addSubLine(computeCTA(closes, c.period!, c.period2!), sid, c.color, c.style, c.width)
      addGuide(sid, c.ob ?? 60, 'rgba(34,197,94,0.35)')
      addGuide(sid, c.os ?? -60, 'rgba(239,68,68,0.35)')
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Equity Risk Index (0-100): composite risk gauge (premium)
    if (on('eqrisk')) {
      const c = cfg('eqrisk')
      const sid = 'eqrisk-panel'
      addSubLine(computeEquityRisk(bars, c.period!, c.period2!), sid, c.color, c.style, c.width)
      addGuide(sid, c.ob ?? 75, 'rgba(239,68,68,0.35)')
      addGuide(sid, c.os ?? 25, 'rgba(34,197,94,0.35)')
      addGuide(sid, 50, 'rgba(148,163,184,0.25)')
    }

    // Market Sentiment (-100..+100): composite bull/bear gauge (premium)
    if (on('mktsent')) {
      const c = cfg('mktsent')
      const sid = 'mktsent-panel'
      addSubLine(computeMarketSentiment(bars, c.period!), sid, c.color, c.style, c.width)
      addGuide(sid, c.ob ?? 60, 'rgba(34,197,94,0.35)')
      addGuide(sid, c.os ?? -60, 'rgba(239,68,68,0.35)')
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Detrended Price Oscillator
    if (on('dpo')) {
      const c = cfg('dpo')
      const sid = 'dpo-panel'
      addSubLine(computeDPO(closes, c.period!), sid, c.color, c.style, c.width)
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Coppock Curve
    if (on('coppock')) {
      const c = cfg('coppock')
      const sid = 'coppock-panel'
      addSubLine(computeCoppock(closes, c.period!, c.period2!, c.period3!), sid, c.color, c.style, c.width)
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Know Sure Thing (KST) + signal
    if (on('kst')) {
      const c = cfg('kst')
      const k = computeKST(closes)
      const sid = 'kst-panel'
      addSubLine(k.kst, sid, c.color, c.style, c.width)
      addSubLine(k.signal, sid, c.color2 || '#f97316', LineStyle.Dashed, c.width)
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Elder Ray (Bull/Bear Power)
    if (on('elderray')) {
      const c = cfg('elderray')
      const e = computeElderRay(bars, c.period!)
      const sid = 'elderray-panel'
      addSubHistogram(e.bull, sid, c.color, c.color2 || '#ef4444')
      addSubLine(e.bear, sid, c.color2 || '#ef4444', LineStyle.Solid, c.width)
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Relative Vigor Index + signal
    if (on('rvi')) {
      const c = cfg('rvi')
      const r = computeRVI(bars, c.period!)
      const sid = 'rvi-panel'
      addSubLine(r.rvi, sid, c.color, c.style, c.width)
      addSubLine(r.signal, sid, c.color2 || '#f97316', LineStyle.Dashed, c.width)
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Fisher Transform + trigger
    if (on('fisher')) {
      const c = cfg('fisher')
      const f = computeFisher(bars, c.period!)
      const sid = 'fisher-panel'
      addSubLine(f.fisher, sid, c.color, c.style, c.width)
      addSubLine(f.trigger, sid, c.color2 || '#f97316', LineStyle.Dashed, c.width)
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Balance of Power (histogram around 0)
    if (on('bop')) {
      const c = cfg('bop')
      addSubHistogram(computeBOP(bars), 'bop-panel', c.color, c.color2 || '#ef4444')
    }

    // Ease of Movement
    if (on('eom')) {
      const c = cfg('eom')
      const sid = 'eom-panel'
      addSubLine(computeEOM(bars, c.period!), sid, c.color, c.style, c.width)
      addGuide(sid, 0, 'rgba(148,163,184,0.25)')
    }

    // Bollinger Bandwidth
    if (on('bbwidth')) {
      const c = cfg('bbwidth')
      addSubLine(computeBBWidth(closes, c.period!, c.mult!), 'bbwidth-panel', c.color, c.style, c.width)
    }

    // Bollinger %B (0..1 band, OB/OS guides)
    if (on('bbpercent')) {
      const c = cfg('bbpercent')
      const sid = 'bbpercent-panel'
      addSubLine(computeBBPercentB(closes, c.period!, c.mult!), sid, c.color, c.style, c.width)
      addGuide(sid, c.ob ?? 1, 'rgba(239,68,68,0.3)')
      addGuide(sid, c.os ?? 0, 'rgba(34,197,94,0.3)')
    }

    // Choppiness Index (0-100)
    if (on('choppiness')) {
      const c = cfg('choppiness')
      const sid = 'choppiness-panel'
      addSubLine(computeChoppiness(bars, c.period!), sid, c.color, c.style, c.width)
      addGuide(sid, c.ob ?? 61.8, 'rgba(239,68,68,0.3)')
      addGuide(sid, c.os ?? 38.2, 'rgba(34,197,94,0.3)')
    }

    // Historical Volatility (annualized %)
    if (on('histvol')) {
      const c = cfg('histvol')
      addSubLine(computeHistVol(closes, c.period!), 'histvol-panel', c.color, c.style, c.width)
    }

    // ===== COMPARE OVERLAY (mode: same % scale / own price scale / own pane) =====
    const activeCompare = compareSyms.filter((s) => (compareData[s]?.length || 0) > 1)
    if (activeCompare.length > 0) {
      try {
        let scaleUsed = false
        activeCompare.forEach((sym, idx) => {
          const cbars = compareData[sym]
          if (!cbars || cbars.length < 2) return
          const base = cbars[0].close
          if (!base || base <= 0) return
          const color = COMPARE_COLORS[idx % COMPARE_COLORS.length]
          if (compareMode === 'percent') {
            const line: LineData[] = cbars.map((b) => ({
              time: formatTime(b.time) as Time,
              value: (b.close / base - 1) * 100,
            }))
            if (line.length < 2) return
            const cmpSeries = chart.addSeries(LineSeries, {
              color, lineWidth: 2, priceScaleId: 'compare',
              crosshairMarkerVisible: false, lastValueVisible: true,
              title: sym,
            })
            cmpSeries.setData(line)
            overlaySeriesRef.current.push(cmpSeries)
            scaleUsed = true
          } else {
            const line: LineData[] = cbars.map((b) => ({ time: formatTime(b.time) as Time, value: b.close }))
            if (line.length < 2) return
            if (compareMode === 'scale') {
              // Raw prices on the symbol's own autoscaled overlay price scale.
              const cmpSeries = chart.addSeries(LineSeries, {
                color, lineWidth: 2, priceScaleId: `cmp-${sym}`,
                crosshairMarkerVisible: false, lastValueVisible: true,
                title: sym,
              })
              cmpSeries.setData(line)
              try { chart.priceScale(`cmp-${sym}`).applyOptions({ scaleMargins: { top: 0.15, bottom: 0.15 } }) } catch { /* ignore */ }
              overlaySeriesRef.current.push(cmpSeries)
            } else {
              // Dedicated pane below the price chart.
              const cmpSeries = chart.addSeries(LineSeries, {
                color, lineWidth: 2,
                crosshairMarkerVisible: false, lastValueVisible: true,
                title: sym,
              }, getPane(`cmp-${sym}`))
              cmpSeries.setData(line)
              overlaySeriesRef.current.push(cmpSeries)
            }
          }
        })
        if (scaleUsed) {
          chart.priceScale('compare').applyOptions({ scaleMargins: { top: 0.1, bottom: 0.3 }, visible: true })
        }
      } catch { /* ignore */ }
    }

    // Fit content — but when warm-up history was fetched, zoom to the requested
    // window so long moving averages span the entire visible chart (not half).
    // Macro/FRED series are sparse (monthly/weekly) so we always fit their full range.
    const warmupActive = !isMacroSymbol(symbol) && !/^[^/]+\/[^/]+$/.test(symbol.trim()) && !!WARMUP_FETCH[rangeKey]
    if (warmupActive && bars.length > 2) {
      const lastSec = bars[bars.length - 1].time
      let startSec: number
      if (rangeKey === 'YTD') {
        startSec = Math.floor(Date.UTC(new Date(lastSec * 1000).getUTCFullYear(), 0, 1) / 1000)
      } else {
        startSec = lastSec - (WINDOW_SECONDS[rangeKey] || 372 * 86400)
      }
      let fromIdx = bars.findIndex(b => b.time >= startSec)
      if (fromIdx < 0) fromIdx = 0
      const N = bars.length
      // Only zoom if there is real warm-up data to hide on the left.
      if (fromIdx > 1) {
        const rightMargin = Math.max(1, Math.round((N - fromIdx) * 0.04))
        try {
          chart.timeScale().setVisibleLogicalRange({ from: fromIdx - 0.5, to: (N - 1) + rightMargin })
        } catch {
          chart.timeScale().fitContent()
        }
      } else {
        chart.timeScale().fitContent()
      }
    } else {
      chart.timeScale().fitContent()
    }

    // On first paint (and on mobile) the container can still be growing to its
    // final width when fitContent() runs, which leaves the bars bunched in the
    // left half ("chart cut in half", most visible on MAX). Re-fit across several
    // frames once the layout has settled — but only when the user hasn't zoomed
    // to a custom warm-up window.
    if (!warmupActive) {
      const refit = () => {
        const ts = chartRef.current?.timeScale()
        if (!ts) return
        try {
          ts.applyOptions({ rightOffset: 0, barSpacing: 6 })
          ts.fitContent()
        } catch { /* ignore */ }
      }
      requestAnimationFrame(() => requestAnimationFrame(refit))
      setTimeout(refit, 150)
      setTimeout(refit, 450)
    }

    // Crosshair move → tooltip + drawing preview
    chart.subscribeCrosshairMove((param) => {
      // Drawing preview point (only when a drawing tool is active)
      const tool = activeToolRef.current
      const main = mainSeriesRef.current
      if (tool !== 'cursor' && tool !== 'crosshair' && param.point && main) {
        // Preview exactly where the anchor will land (bar + magnet snap).
        const hp = anchorAt(param.point.x, param.point.y, tool !== 'alert')
        const cur = hoverPtRef.current
        if (hp && (!cur || cur.logical !== hp.logical || cur.price !== hp.price)) setHoverPt(hp)
      } else if (hoverPtRef.current) {
        setHoverPt(null)
      }
      if (!param.time || !param.seriesData) {
        setCrosshairData(null)
        return
      }
      if (!main) return
      const data = param.seriesData.get(main) as any
      if (!data) { setCrosshairData(null); return }
      let timeStr = ''
      if (typeof param.time === 'string') timeStr = param.time
      else if (typeof param.time === 'number') {
        const d = new Date(param.time * 1000)
        timeStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
      }
      // Volume and the change from the previous close come from the real bars
      // (the series itself may be showing Heikin-Ashi candles or a line).
      const bi = param.logical != null ? getTimeIndex().barIndexAt(param.logical as number) : null
      const bar = bi != null ? bars[bi] : null
      const prevClose = bi != null && bi > 0 ? bars[bi - 1].close : null
      const extra = {
        v: bar?.volume ?? 0,
        chg: bar && prevClose ? bar.close - prevClose : null,
        chgPct: bar && prevClose ? (bar.close / prevClose - 1) * 100 : null,
      }
      if ('open' in data) {
        setCrosshairData({ time: timeStr, o: data.open, h: data.high, l: data.low, c: data.close, ...extra })
      } else if ('value' in data) {
        setCrosshairData({ time: timeStr, o: data.value, h: data.value, l: data.value, c: data.value, ...extra })
      }
    })

    // ===== Drawing: click handler =====
    chart.subscribeClick((param) => {
      const tool = activeToolRef.current
      if (!param.point || !mainSeriesRef.current) return

      // The click that placed a drawing's last anchor must not also select it.
      if (performance.now() < suppressClickRef.current) return
      // Cursor tool: clicking a drawing selects it and opens the edit menu.
      if (tool === 'cursor') {
        const id = hitTestDrawings(param.point.x, param.point.y)
        if (id != null) {
          const cw = chartContainerRef.current?.clientWidth ?? 0
          const ch = chartContainerRef.current?.clientHeight ?? 0
          setSelectedDrawingId(id)
          setDrawMenu({ x: param.point.x, y: param.point.y, id, flipX: param.point.x > cw - 210, flipY: param.point.y > ch - 130 })
        } else {
          setSelectedDrawingId(null)
          setDrawMenu(null)
        }
        return
      }
      // Every other tool is placed by the pointer handlers (placeToolAt).
    })

    // Redraw overlay on visible range changes
    const redrawOnRange = () => requestAnimationFrame(redrawOverlay)
    chart.timeScale().subscribeVisibleLogicalRangeChange(redrawOnRange)
    // Vertical pans (price-scale drags) don't fire a logical-range change —
    // repaint while the pointer moves with a button held so drawings stay glued.
    const redrawOnDrag = (e: PointerEvent) => { if (e.buttons) requestAnimationFrame(redrawOverlay) }
    container.addEventListener('pointermove', redrawOnDrag)
    container.addEventListener('wheel', redrawOnRange, { passive: true })
    // Touch pans are handled internally by the chart (pointermove may not fire) —
    // keep the overlay glued to the candles while a finger drags.
    container.addEventListener('touchmove', redrawOnRange, { passive: true })

    // Resize observer (debounced via RAF to avoid layout-thrash flicker)
    let roRaf = 0
    const ro = new ResizeObserver(() => {
      if (roRaf) return
      roRaf = requestAnimationFrame(() => {
        roRaf = 0
        if (chartContainerRef.current && chartRef.current) {
          const w = chartContainerRef.current.clientWidth
          const h2 = chartContainerRef.current.clientHeight
          if (w > 0) {
            chartRef.current.applyOptions({ width: w, ...(h2 > 0 ? { height: h2 } : {}) })
            redrawOverlay()
          }
        }
      })
    })
    ro.observe(container)

    // Initial overlay redraw
    requestAnimationFrame(redrawOverlay)
    // Re-apply remembered sub-pane heights after the layout settles.
    if (paneMap.size) {
      requestAnimationFrame(() => {
        try {
          const panes = (chart as any).panes?.() || []
          paneMap.forEach((idx: number, key: string) => {
            const h = paneHeightsRef.current[key]
            if (h && h > 20 && panes[idx]?.setHeight) panes[idx].setHeight(Math.round(h))
          })
        } catch { /* pane API unavailable */ }
      })
    }
    didCreate = true

    return () => {
      if (roRaf) cancelAnimationFrame(roRaf)
      ro.disconnect()
      // Remember the user's pane sizes before tearing the chart down.
      try {
        const panes = (chart as any).panes?.() || []
        paneMap.forEach((idx: number, key: string) => {
          const h = panes[idx]?.getHeight?.()
          if (typeof h === 'number' && h > 20) paneHeightsRef.current[key] = h
        })
      } catch { /* ignore */ }
      chart.remove()
      chartRef.current = null
    }
    } catch (err: any) {
      console.error('[AdvancedChart] creation failed:', err)
      setError(`Chart render error: ${err?.message || 'unknown'}`)
      if (!didCreate && chartRef.current) {
        try { chartRef.current.remove() } catch {}
        chartRef.current = null
      }
    }
  }, [bars, chartStyle, indicators, height, currentRange.interval, layoutTick, compareSyms, compareData, compareMode, symbol, currentAlerts, rangeKey, indSettings, theme])

  // ========== Handlers ==========
  const toggleIndicator = useCallback((key: IndicatorKey) => {
    if (PREMIUM_INDICATORS.has(key) && !isPaidUser) {
      const label = IND_CATEGORIES.flatMap(g => g.items).find(i => i.key === key)?.label || key
      setLockNotice(label)
      window.setTimeout(() => setLockNotice(null), 5000)
      return
    }
    setIndicators(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }, [isPaidUser])

  // (Symbol changes are now driven exclusively by the parent page search bar.)

  // ========== Drawing overlay renderer ==========
  const redrawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current
    const chart = chartRef.current
    const main = mainSeriesRef.current
    const container = chartContainerRef.current
    if (!canvas || !chart || !main || !container) return
    const W = container.clientWidth
    const H = container.clientHeight
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr; canvas.height = H * dpr
      canvas.style.width = `${W}px`; canvas.style.height = `${H}px`
    }
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)

    const toXY = (p: DrawPoint): { x: number; y: number } | null => {
      const x = pointX(p)
      const y = main.priceToCoordinate(p.price)
      if (x == null || y == null) return null
      return { x, y }
    }

    // ===== Volume Profile histograms (VPVR = visible range, VPFR = fixed/full range) =====
    // Drawn directly on the overlay canvas as horizontal volume bars anchored to the
    // right edge, with the POC (point of control) and the 70% value area highlighted.
    const inds = indicatorsRef.current
    const allBars = barsRef.current
    // Bar interval in seconds: the smallest gap among the latest bars. The gap
    // between the last two alone is a whole night when the newest bar is the
    // first of a session.
    let barStep = Infinity
    for (let i = allBars.length - 1; i > 0 && i >= allBars.length - 20; i--) barStep = Math.min(barStep, allBars[i].time - allBars[i - 1].time)

    // ===== Extended-hours shading (TradingView-style) =====
    // On intraday US-equity charts, tint the pre-market (04:00–09:30 ET) and
    // after-hours (16:00–20:00 ET) bars and draw a dashed line at the previous
    // regular-session close, so the overnight move reads at a glance.
    if (allBars.length > 3 && extHoursRef.current) {
      if (barStep <= 3600) {
        const etMinutes = (t: number): number => {
          const d = new Date(t * 1000)
          const p = ET_FMT.formatToParts(d)
          const h = Number(p.find((x) => x.type === 'hour')?.value || 0)
          const m = Number(p.find((x) => x.type === 'minute')?.value || 0)
          return (h % 24) * 60 + m
        }
        const etDay = (t: number): string => {
          const p = ET_FMT.formatToParts(new Date(t * 1000))
          return `${p.find((x) => x.type === 'year')?.value}-${p.find((x) => x.type === 'month')?.value}-${p.find((x) => x.type === 'day')?.value}`
        }
        const sessions = sessionCacheRef.current
        if (sessions.size > 60000) sessions.clear()
        const sessionOf = (t: number): string => {
          let k = sessions.get(t)
          if (k === undefined) {
            const mm = etMinutes(t)
            k = mm < 9 * 60 + 30 ? 'pre' : mm >= 16 * 60 ? 'post' : ''
            sessions.set(t, k)
          }
          return k
        }
        const bw = (() => {
          const x0 = chart.timeScale().logicalToCoordinate(0 as Logical)
          const x1 = chart.timeScale().logicalToCoordinate(1 as Logical)
          return x0 != null && x1 != null ? Math.abs((x1 as number) - (x0 as number)) : 6
        })()
        ctx.save()
        // Shaded runs of consecutive bars of the same extended session. A run
        // ends when the session changes, so one evening's after-hours and the
        // next morning's pre-market each get their own colour.
        let runStart = -1
        let runKind = ''
        for (let i = 0; i <= allBars.length; i++) {
          const kind = i < allBars.length ? sessionOf(allBars[i].time) : ''
          if (runStart >= 0 && kind !== runKind) {
            const xa = chart.timeScale().logicalToCoordinate(runStart as Logical)
            const xb = chart.timeScale().logicalToCoordinate((i - 1) as Logical)
            if (xa != null && xb != null && (xb as number) >= -bw && (xa as number) <= W + bw) {
              ctx.fillStyle = runKind === 'pre' ? 'rgba(245,158,11,0.09)' : 'rgba(96,165,250,0.08)'
              ctx.fillRect((xa as number) - bw / 2, 0, (xb as number) - (xa as number) + bw, H)
            }
            runStart = -1
          }
          if (kind && runStart < 0) { runStart = i; runKind = kind }
        }
        // Previous regular close: last bar at/before 16:00 ET of the latest prior session.
        const lastDay = etDay(allBars[allBars.length - 1].time)
        let prevClose: number | null = null
        for (let i = allBars.length - 1; i >= 0; i--) {
          const t = allBars[i].time
          if (etDay(t) === lastDay) continue
          if (etMinutes(t) < 16 * 60) { prevClose = allBars[i].close; break }
          // bars inside after-hours of the prior day → keep walking back to the 16:00 close
          if (etMinutes(t) >= 16 * 60) {
            // find the last regular bar of that day
            const day = etDay(t)
            for (let j = i; j >= 0 && etDay(allBars[j].time) === day; j--) {
              if (etMinutes(allBars[j].time) < 16 * 60) { prevClose = allBars[j].close; break }
            }
            break
          }
        }
        if (prevClose != null) {
          const y = main.priceToCoordinate(prevClose)
          if (y != null) {
            ctx.strokeStyle = 'rgba(148,163,184,0.75)'
            ctx.lineWidth = 1
            ctx.setLineDash([4, 4])
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
            ctx.setLineDash([])
            ctx.font = '10px ui-monospace, monospace'
            ctx.fillStyle = 'rgba(148,163,184,0.9)'
            ctx.textAlign = 'left'
            ctx.fillText(`prev close ${prevClose.toFixed(prevClose >= 100 ? 2 : 3)}`, 6, y - 4)
          }
        }
        ctx.restore()
      }
    }
    const drawVolumeProfile = (profileBars: Bar[], accent: string, label: string) => {
      const vp = computeVolumeProfile(profileBars, 30)
      if (!vp) return
      const maxV = vp.maxVolume || 1
      const maxBarW = Math.min(180, W * 0.28)
      // Value-area band edges in price → y for shading.
      const yVAH = main.priceToCoordinate(vp.vah)
      const yVAL = main.priceToCoordinate(vp.val)
      ctx.save()
      // Each level becomes a horizontal bar growing leftwards from the right edge.
      const levelH = vp.levels.length > 1
        ? Math.abs((main.priceToCoordinate(vp.levels[1].price) ?? 0) - (main.priceToCoordinate(vp.levels[0].price) ?? 0))
        : 6
      const barH = Math.max(1, levelH - 1)
      for (const lv of vp.levels) {
        const y = main.priceToCoordinate(lv.price)
        if (y == null) continue
        const w = (lv.volume / maxV) * maxBarW
        if (w < 0.5) continue
        const inVA = yVAH != null && yVAL != null && y >= Math.min(yVAH, yVAL) && y <= Math.max(yVAH, yVAL)
        ctx.fillStyle = inVA ? `${accent}55` : `${accent}26`
        ctx.fillRect(W - w, y - barH / 2, w, barH)
      }
      // POC line (brightest).
      const yPoc = main.priceToCoordinate(vp.poc)
      if (yPoc != null) {
        const wPoc = maxBarW
        ctx.fillStyle = `${accent}aa`
        ctx.fillRect(W - wPoc, yPoc - barH / 2, wPoc, barH)
        ctx.strokeStyle = accent
        ctx.lineWidth = 1
        ctx.beginPath(); ctx.moveTo(W - maxBarW, yPoc); ctx.lineTo(W, yPoc); ctx.stroke()
      }
      // Label.
      ctx.fillStyle = accent
      ctx.font = '9px ui-sans-serif, system-ui'
      ctx.textAlign = 'right'
      ctx.fillText(label, W - maxBarW - 4, 12)
      ctx.textAlign = 'left'
      ctx.restore()
    }

    if (inds.has('vpfr') && allBars.length > 4) {
      drawVolumeProfile(allBars, '#38bdf8', 'VPFR')
    }
    if (inds.has('vpvr') && allBars.length > 4) {
      // Slice bars to the currently visible logical range so the profile updates on pan/zoom.
      const lr = chart.timeScale().getVisibleLogicalRange()
      let slice = allBars
      if (lr) {
        const from = Math.max(0, Math.floor(lr.from))
        const to = Math.min(allBars.length - 1, Math.ceil(lr.to))
        if (to - from >= 4) slice = allBars.slice(from, to + 1)
      }
      drawVolumeProfile(slice, '#a78bfa', 'VPVR')
    }

    // ===== Session Volume Profile (TradingView-style): one profile per day
    // (intraday) or per month (daily bars), anchored at the LEFT of each session,
    // blue bars + amber value area + red POC line spanning the session. =====
    if (inds.has('svp') && allBars.length > 4) {
      const step = allBars[allBars.length - 1].time - allBars[allBars.length - 2].time
      if (step < 25 * 86400) { // skip weekly/monthly charts
        const byDay = step < 20 * 3600
        const keyFor = (t: number) => {
          const d = new Date(t * 1000)
          return byDay ? `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}` : `${d.getUTCFullYear()}-${d.getUTCMonth()}`
        }
        const sessions: { from: number; to: number }[] = []
        let sStart = 0
        for (let i = 1; i <= allBars.length; i++) {
          if (i === allBars.length || keyFor(allBars[i].time) !== keyFor(allBars[sStart].time)) {
            sessions.push({ from: sStart, to: i - 1 })
            sStart = i
          }
        }
        ctx.save()
        for (const s of sessions) {
          if (s.to - s.from < 4) continue
          const x0 = chart.timeScale().logicalToCoordinate(s.from as any)
          const x1 = chart.timeScale().logicalToCoordinate(s.to as any)
          if (x0 == null || x1 == null || x1 < 0 || x0 > W) continue
          const sessW = (x1 as number) - (x0 as number)
          if (sessW < 26) continue
          const sBars = allBars.slice(s.from, s.to + 1)
          const vp = computeVolumeProfile(sBars, 22)
          if (!vp) continue
          const maxV = vp.maxVolume || 1
          const maxBarW = Math.min(sessW * 0.38, 130)
          // Faint session backdrop across its high-low box.
          const yHi = main.priceToCoordinate(Math.max(...sBars.map(b => b.high)))
          const yLo = main.priceToCoordinate(Math.min(...sBars.map(b => b.low)))
          if (yHi != null && yLo != null) {
            ctx.fillStyle = 'rgba(56,189,248,0.045)'
            ctx.fillRect(x0 as number, Math.min(yHi, yLo) - 4, sessW, Math.abs(yLo - yHi) + 8)
          }
          const yVAH = main.priceToCoordinate(vp.vah)
          const yVAL = main.priceToCoordinate(vp.val)
          const levelH = vp.levels.length > 1
            ? Math.abs((main.priceToCoordinate(vp.levels[1].price) ?? 0) - (main.priceToCoordinate(vp.levels[0].price) ?? 0))
            : 6
          const barH = Math.max(1, levelH - 1)
          for (const lv of vp.levels) {
            const y = main.priceToCoordinate(lv.price)
            if (y == null) continue
            const w = (lv.volume / maxV) * maxBarW
            if (w < 0.5) continue
            const inVA = yVAH != null && yVAL != null && y >= Math.min(yVAH, yVAL) && y <= Math.max(yVAH, yVAL)
            ctx.fillStyle = inVA ? 'rgba(245,158,11,0.55)' : 'rgba(59,130,246,0.45)'
            ctx.fillRect(x0 as number, y - barH / 2, w, barH)
          }
          // POC: red line from the session start to its end.
          const yPoc = main.priceToCoordinate(vp.poc)
          if (yPoc != null) {
            ctx.strokeStyle = '#ef4444'
            ctx.lineWidth = 1.4
            ctx.beginPath(); ctx.moveTo(x0 as number, yPoc); ctx.lineTo(x1 as number, yPoc); ctx.stroke()
          }
        }
        ctx.restore()
      }
    }

    // Drawings belong to the price pane: clipping them to it keeps a long line
    // from running over the indicator panes below.
    const mainPaneH = (() => {
      try { const ps = (chart as any).paneSize?.(0); return ps?.height ? Math.min(H, ps.height as number) : H } catch { return H }
    })()
    const axisW = (() => { try { return chart.priceScale('right').width() || 0 } catch { return 0 } })()
    const plotW = Math.max(0, W - axisW)
    const seg = (p: XY, q: XY) => { ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke() }
    // A point far past `to` on the line from → to (rays, extended lines).
    const beyond = (from: XY, to: XY): XY => {
      const dx = to.x - from.x, dy = to.y - from.y
      const k = ((W + H) * 2) / (Math.hypot(dx, dy) || 1)
      return { x: to.x + dx * k, y: to.y + dy * k }
    }
    const arrowHead = (tip: XY, ang: number, size = 10) => {
      ctx.beginPath()
      ctx.moveTo(tip.x, tip.y)
      ctx.lineTo(tip.x - size * Math.cos(ang - Math.PI / 6), tip.y - size * Math.sin(ang - Math.PI / 6))
      ctx.moveTo(tip.x, tip.y)
      ctx.lineTo(tip.x - size * Math.cos(ang + Math.PI / 6), tip.y - size * Math.sin(ang + Math.PI / 6))
      ctx.stroke()
    }
    // Small text plate, kept inside the plot area.
    const plate = (label: string, x: number, y: number, color: string, centered = false) => {
      ctx.save()
      ctx.setLineDash([])
      ctx.font = '11px ui-sans-serif, system-ui'
      const tw = ctx.measureText(label).width + 10
      const left = centered ? x - tw / 2 : x
      // A label follows its drawing off screen rather than sticking to the edge.
      if (left + tw < 0 || left > plotW || y < -16 || y > mainPaneH) { ctx.restore(); return }
      const lx = Math.max(2, Math.min(plotW - tw - 2, left))
      const ly = Math.max(2, Math.min(mainPaneH - 18, y))
      ctx.globalAlpha = 0.92; ctx.fillStyle = themeRef.current.plate; ctx.fillRect(lx, ly, tw, 16)
      ctx.globalAlpha = 1; ctx.fillStyle = color
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
      ctx.fillText(label, lx + 5, ly + 8.5)
      ctx.restore()
    }
    // Price tag on the right axis, like the chart's own last-price label.
    const axisTag = (y: number, price: number, color: string) => {
      // The percent axis shows changes, not prices: a price tag would not belong there.
      if (axisW < 24 || y < 8 || y > mainPaneH - 8 || scaleModeRef.current === 'percent') return
      ctx.save()
      ctx.setLineDash([]); ctx.globalAlpha = 1
      ctx.fillStyle = color
      ctx.fillRect(plotW, y - 8, axisW, 16)
      ctx.fillStyle = isLightColor(color) ? '#0b1120' : '#ffffff'
      ctx.font = '11px ui-sans-serif, system-ui'
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
      ctx.fillText(fmtDrawPrice(price), plotW + 6, y + 0.5)
      ctx.restore()
    }
    // "34 bars, 12d" between two anchors.
    const spanText = (p1: DrawPoint, p2: DrawPoint): string => {
      const span = Math.round(Math.abs(pointLogical(p2) - pointLogical(p1)))
      const secs = p1.t != null && p2.t != null ? Math.abs(p2.t - p1.t) : 0
      const elapsed = secs >= 2 * 86400 ? `${Math.round(secs / 86400)}d` : secs >= 3600 ? `${Math.round(secs / 3600)}h` : secs ? `${Math.round(secs / 60)}m` : ''
      return `${span} bars${elapsed ? `, ${elapsed}` : ''}`
    }
    const signed = (v: number, digits = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`

    const drawShape = (d: Drawing | { tool: DrawingTool; pts: DrawPoint[]; color: string; text?: string; width?: number }, isPreview = false, selected = false) => {
      const full = d as Drawing
      if (full.hidden) return
      const pts = d.pts.map(toXY).filter(Boolean) as XY[]
      if (pts.length === 0) return
      ctx.save()
      ctx.beginPath()
      if (d.tool === 'vertical' || d.tool === 'crossline') ctx.rect(0, 0, plotW, H)
      else ctx.rect(0, 0, plotW, mainPaneH)
      ctx.clip()
      // Price shown on the right axis once the clip is lifted.
      let tagAt: { y: number; price: number } | null = null
      ctx.strokeStyle = d.color
      ctx.fillStyle = d.color
      const baseW = full.width || 1.5
      ctx.lineWidth = isPreview ? 1 : (selected ? baseW + 1 : baseW)
      ctx.setLineDash(isPreview ? [5, 4] : LINE_DASH[full.style || 'solid'] || [])
      const [a, b, c] = pts

      switch (d.tool) {
        case 'trendline':
          if (a && b) seg(a, b)
          break
        case 'ray':
          if (a && b) seg(a, beyond(a, b))
          break
        case 'extended':
          if (a && b) seg(beyond(b, a), beyond(a, b))
          break
        case 'arrow':
          if (a && b) {
            seg(a, b)
            ctx.setLineDash([])
            arrowHead(b, Math.atan2(b.y - a.y, b.x - a.x))
          }
          break
        case 'parallel':
          if (a && b && c) {
            // Base line a-b, parallel copy offset so it passes through c.
            const off = { x: c.x - b.x, y: c.y - b.y }
            seg(a, b)
            seg({ x: a.x + off.x, y: a.y + off.y }, { x: b.x + off.x, y: b.y + off.y })
            ctx.globalAlpha = 0.08
            ctx.beginPath()
            ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y)
            ctx.lineTo(b.x + off.x, b.y + off.y); ctx.lineTo(a.x + off.x, a.y + off.y); ctx.closePath()
            ctx.fill(); ctx.globalAlpha = 1
          } else if (a && b) seg(a, b)
          break
        case 'pitchfork':
          if (a && b && c) {
            // Median line from the pivot through the middle of the swing b-c,
            // with a parallel tine from each end of that swing.
            const m = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 }
            const dx = m.x - a.x, dy = m.y - a.y
            seg(a, beyond(a, m))
            seg(b, c)
            seg(b, beyond(b, { x: b.x + dx, y: b.y + dy }))
            seg(c, beyond(c, { x: c.x + dx, y: c.y + dy }))
          } else if (a && b) seg(a, b)
          break
        case 'measure':
          if (a && b) {
            const p0 = d.pts[0]?.price ?? 0, p1 = d.pts[1]?.price ?? 0
            const diff = p1 - p0, pct = p0 ? (diff / p0) * 100 : 0
            const col = diff >= 0 ? '#22c55e' : '#ef4444'
            ctx.strokeStyle = col; ctx.fillStyle = col
            const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
            const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y)
            ctx.globalAlpha = 0.12; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1
            ctx.strokeRect(x, y, w, h)
            plate(`${signed(diff, Math.abs(p0) >= 1 ? 2 : 4)} (${signed(pct)}%)  ·  ${spanText(d.pts[0], d.pts[1])}`, b.x + 6, b.y - 9, col)
          }
          break
        case 'pricerange':
          if (a && b) {
            const p0 = d.pts[0].price, p1 = d.pts[1].price
            const diff = p1 - p0, pct = p0 ? (diff / p0) * 100 : 0
            const col = diff >= 0 ? '#22c55e' : '#ef4444'
            const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x, x0 + 40)
            const mx = (x0 + x1) / 2
            ctx.strokeStyle = col; ctx.fillStyle = col
            ctx.globalAlpha = 0.1; ctx.fillRect(x0, Math.min(a.y, b.y), x1 - x0, Math.abs(b.y - a.y)); ctx.globalAlpha = 1
            seg({ x: x0, y: a.y }, { x: x1, y: a.y })
            seg({ x: x0, y: b.y }, { x: x1, y: b.y })
            seg({ x: mx, y: a.y }, { x: mx, y: b.y })
            ctx.setLineDash([])
            if (Math.abs(b.y - a.y) > 12) arrowHead({ x: mx, y: b.y }, b.y >= a.y ? Math.PI / 2 : -Math.PI / 2, 8)
            plate(`${signed(diff, Math.abs(p0) >= 1 ? 2 : 4)} (${signed(pct)}%)`, mx, b.y < a.y ? b.y - 20 : b.y + 4, col, true)
          }
          break
        case 'daterange':
          if (a && b) {
            const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y, y0 + 40)
            const my = (y0 + y1) / 2
            ctx.globalAlpha = 0.1; ctx.fillRect(Math.min(a.x, b.x), y0, Math.abs(b.x - a.x), y1 - y0); ctx.globalAlpha = 1
            seg({ x: a.x, y: y0 }, { x: a.x, y: y1 })
            seg({ x: b.x, y: y0 }, { x: b.x, y: y1 })
            seg({ x: a.x, y: my }, { x: b.x, y: my })
            ctx.setLineDash([])
            if (Math.abs(b.x - a.x) > 12) arrowHead({ x: b.x, y: my }, b.x >= a.x ? 0 : Math.PI, 8)
            plate(spanText(d.pts[0], d.pts[1]), (a.x + b.x) / 2, y1 + 4, d.color, true)
          }
          break
        case 'long':
        case 'short': {
          if (!(a && b)) break
          const entry = d.pts[0].price, target = d.pts[1].price
          // While the second click is pending the stop is previewed at half the reward.
          const stop = d.pts[2]?.price ?? entry - (target - entry) / 2
          const yS = main.priceToCoordinate(stop)
          if (yS == null) break
          const x0 = Math.min(a.x, b.x), w = Math.max(40, Math.abs(b.x - a.x))
          ctx.setLineDash([])
          ctx.globalAlpha = isPreview ? 0.12 : 0.2
          ctx.fillStyle = '#089981'; ctx.fillRect(x0, Math.min(a.y, b.y), w, Math.abs(b.y - a.y))
          ctx.fillStyle = '#f23645'; ctx.fillRect(x0, Math.min(a.y, yS), w, Math.abs(yS - a.y))
          ctx.globalAlpha = 1
          ctx.lineWidth = 1
          ctx.strokeStyle = '#089981'; seg({ x: x0, y: b.y }, { x: x0 + w, y: b.y })
          ctx.strokeStyle = '#f23645'; seg({ x: x0, y: yS }, { x: x0 + w, y: yS })
          ctx.strokeStyle = 'rgba(226,232,240,0.9)'; seg({ x: x0, y: a.y }, { x: x0 + w, y: a.y })
          const reward = Math.abs(target - entry), risk = Math.abs(entry - stop)
          const pctT = entry ? (target / entry - 1) * 100 : 0
          const pctS = entry ? (stop / entry - 1) * 100 : 0
          const mid = x0 + w / 2
          const targetOnTop = b.y < a.y
          plate(`Target ${fmtDrawPrice(target)} (${signed(pctT)}%)`, mid, targetOnTop ? b.y - 20 : b.y + 4, '#34d399', true)
          plate(`Stop ${fmtDrawPrice(stop)} (${signed(pctS)}%)`, mid, targetOnTop ? yS + 4 : yS - 20, '#f87171', true)
          plate(`${target >= entry ? 'Long' : 'Short'} ${fmtDrawPrice(entry)}  ·  risk/reward ${risk > 0 ? (reward / risk).toFixed(2) : '0'}`, mid, a.y - 8, '#e2e8f0', true)
          break
        }
        case 'horizontal':
          if (a) { seg({ x: 0, y: a.y }, { x: plotW, y: a.y }); tagAt = { y: a.y, price: d.pts[0].price } }
          break
        case 'hray':
          if (a) { seg(a, { x: plotW, y: a.y }); tagAt = { y: a.y, price: d.pts[0].price } }
          break
        case 'vertical':
          if (a) seg({ x: a.x, y: 0 }, { x: a.x, y: H })
          break
        case 'crossline':
          if (a) {
            seg({ x: a.x, y: 0 }, { x: a.x, y: H })
            if (a.y <= mainPaneH) { seg({ x: 0, y: a.y }, { x: plotW, y: a.y }); tagAt = { y: a.y, price: d.pts[0].price } }
          }
          break
        case 'rect':
          if (a && b) {
            const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
            const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y)
            ctx.globalAlpha = 0.15; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1
            ctx.strokeRect(x, y, w, h)
          }
          break
        case 'ellipse':
          if (a && b) {
            const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2
            const rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2
            ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
            ctx.globalAlpha = 0.15; ctx.fill(); ctx.globalAlpha = 1; ctx.stroke()
          }
          break
        case 'triangle':
          if (a && b && c) {
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.closePath()
            ctx.globalAlpha = 0.15; ctx.fill(); ctx.globalAlpha = 1; ctx.stroke()
          } else if (a && b) seg(a, b)
          break
        case 'brush':
          if (pts.length > 1) {
            ctx.lineJoin = 'round'; ctx.lineCap = 'round'
            ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y)
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
            ctx.stroke()
          }
          break
        case 'fib-retr':
        case 'fib-ext': {
          if (!(a && b)) break
          const levels = d.tool === 'fib-retr' ? FIB_LEVELS : FIB_EXT_LEVELS
          const colors = ['#94a3b8', '#22c55e', '#10b981', '#eab308', '#f97316', '#ef4444', '#a855f7', '#ec4899']
          const p0 = d.pts[0].price, p1 = d.pts[1].price
          seg(a, b)
          ctx.setLineDash([])
          ctx.font = '10px ui-sans-serif, system-ui'
          levels.forEach((lv, i) => {
            // Levels are spaced in price, so they stay right on a log or percent axis.
            const price = p0 + (p1 - p0) * lv
            const y = main.priceToCoordinate(price)
            if (y == null) return
            ctx.strokeStyle = colors[i % colors.length]
            seg({ x: 0, y }, { x: plotW, y })
            ctx.fillStyle = colors[i % colors.length]
            ctx.fillText(`${(lv * 100).toFixed(1)}%  ${fmtDrawPrice(price)}`, 4, y - 2)
          })
          break
        }
        case 'text':
          if (a && d.text) {
            ctx.font = '12px ui-sans-serif, system-ui'
            const w = ctx.measureText(d.text).width + 8
            ctx.globalAlpha = 0.85; ctx.fillStyle = themeRef.current.plate; ctx.fillRect(a.x, a.y - 14, w, 18); ctx.globalAlpha = 1
            ctx.fillStyle = d.color; ctx.fillText(d.text, a.x + 4, a.y)
            ctx.beginPath(); ctx.arc(a.x, a.y, 3, 0, Math.PI * 2); ctx.fill()
          }
          break
        case 'callout':
          if (a && b) {
            // Leader line from the point of interest to the note's box.
            seg(a, b)
            ctx.setLineDash([])
            ctx.beginPath(); ctx.arc(a.x, a.y, 3, 0, Math.PI * 2); ctx.fill()
            const txt = d.text || ''
            ctx.font = '12px ui-sans-serif, system-ui'
            const tw = Math.max(36, ctx.measureText(txt).width + 16)
            ctx.globalAlpha = 0.94; ctx.fillStyle = themeRef.current.plate; ctx.fillRect(b.x - tw / 2, b.y - 12, tw, 24); ctx.globalAlpha = 1
            ctx.strokeRect(b.x - tw / 2, b.y - 12, tw, 24)
            ctx.fillStyle = d.color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
            ctx.fillText(txt, b.x, b.y + 0.5)
          }
          break
        case 'pricelabel':
          if (a) {
            const txt = fmtDrawPrice(d.pts[0].price)
            ctx.setLineDash([])
            ctx.font = '600 11px ui-sans-serif, system-ui'
            const tw = ctx.measureText(txt).width + 12
            ctx.beginPath()
            ctx.moveTo(a.x, a.y); ctx.lineTo(a.x + 8, a.y - 9); ctx.lineTo(a.x + 8 + tw, a.y - 9)
            ctx.lineTo(a.x + 8 + tw, a.y + 9); ctx.lineTo(a.x + 8, a.y + 9); ctx.closePath()
            ctx.fill()
            ctx.fillStyle = isLightColor(d.color) ? '#0b1120' : '#ffffff'
            ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
            ctx.fillText(txt, a.x + 14, a.y + 0.5)
          }
          break
      }
      // Selection handles: draggable squares at each anchor of the selected drawing.
      // Sized for finger taps so endpoints are easy to grab and stretch on mobile.
      if (selected && !isPreview) {
        ctx.setLineDash([])
        ctx.lineWidth = 1.5
        const fixed = !!full.locked || lockAllRef.current
        // A brush stroke only marks its two ends; other drawings mark every anchor.
        const marks = d.tool === 'brush' ? [pts[0], pts[pts.length - 1]] : pts
        for (const p of marks) {
          ctx.fillStyle = fixed ? '#475569' : '#0ea5e9'
          ctx.strokeStyle = '#ffffff'
          ctx.fillRect(p.x - 5, p.y - 5, 10, 10)
          ctx.strokeRect(p.x - 5, p.y - 5, 10, 10)
        }
        // Read-out for a selected line: move, bars spanned and elapsed time.
        if ((d.tool === 'trendline' || d.tool === 'ray' || d.tool === 'extended' || d.tool === 'arrow') && a && b && d.pts.length >= 2) {
          const [p1, p2] = d.pts
          const pct = p1.price ? (p2.price / p1.price - 1) * 100 : 0
          const span = Math.round(Math.abs(pointLogical(p2) - pointLogical(p1)))
          const secs = p1.t != null && p2.t != null ? Math.abs(p2.t - p1.t) : 0
          const elapsed = secs >= 2 * 86400 ? `${Math.round(secs / 86400)}d` : secs >= 3600 ? `${Math.round(secs / 3600)}h` : secs ? `${Math.round(secs / 60)}m` : ''
          const label = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%  ·  ${span} bars${elapsed ? `  ·  ${elapsed}` : ''}`
          ctx.font = '600 11px ui-sans-serif, system-ui'
          const tw = ctx.measureText(label).width + 12
          const mx = Math.max(4, Math.min(W - tw - 4, (a.x + b.x) / 2 - tw / 2))
          const my = Math.max(4, Math.min(H - 22, (a.y + b.y) / 2 - 26))
          ctx.fillStyle = 'rgba(2,6,23,0.9)'
          ctx.strokeStyle = pct >= 0 ? 'rgba(8,153,129,0.9)' : 'rgba(242,54,69,0.9)'
          ctx.lineWidth = 1
          ctx.beginPath(); ctx.rect(mx, my, tw, 18); ctx.fill(); ctx.stroke()
          ctx.fillStyle = '#e2e8f0'
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
          ctx.fillText(label, mx + 6, my + 9.5)
        }
      }
      ctx.restore()
      if (tagAt && !isPreview) axisTag(tagAt.y, tagAt.price, d.color)
    }

    if (!hideAllRef.current) drawingsRef.current.forEach(d => drawShape(d, false, d.id === selectedDrawingIdRef.current))
    // Pre-market / after-hours price on daily and longer charts, whose candles
    // only cover the regular session: a dotted line and a tag on the price axis.
    const ext = extSessionRef.current
    if (ext && allBars.length > 1 && barStep >= 20 * 3600) {
      const y = main.priceToCoordinate(ext.price)
      if (y != null && y > 8 && y < mainPaneH - 8) {
        const col = ext.label === 'Pre' ? '#f59e0b' : '#a855f7'
        ctx.save()
        ctx.strokeStyle = col; ctx.globalAlpha = 0.75; ctx.lineWidth = 1; ctx.setLineDash([2, 3])
        seg({ x: 0, y }, { x: plotW, y })
        ctx.restore()
        // Keep the tag clear of the chart's own last-price label.
        const yLast = main.priceToCoordinate(allBars[allBars.length - 1].close)
        const tagY = yLast != null && Math.abs(y - yLast) < 17 ? yLast + (y <= yLast ? -17 : 17) : y
        axisTag(Math.max(9, Math.min(mainPaneH - 9, tagY)), ext.price, col)
      }
    }
    // Brush stroke in progress.
    const liveBrush = brushRef.current
    if (liveBrush && liveBrush.pts.length > 1) {
      drawShape({ tool: 'brush', pts: liveBrush.pts, color: drawDefaultsRef.current.color, width: drawDefaultsRef.current.width || 2 })
    }

    // ===== Earnings (E) + Dividend (D) badge lane — bottom of the price pane,
    // TradingView-style, so report dates never cover the candles. Daily+ only.
    badgeAreasRef.current = []
    const badgeBars = barsRef.current
    const marksE = earningsRef.current
    const marksD = dividendsRef.current
    if (badgeBars.length > 1 && (marksE.length || marksD.length)) {
      const step = badgeBars[badgeBars.length - 1].time - badgeBars[badgeBars.length - 2].time
      if (step >= 20 * 3600) {
        let laneY = H - 12
        try {
          const ps = (chart as any).paneSize?.(0)
          if (ps?.height) laneY = Math.min(ps.height - 12, H - 12)
        } catch { /* fall back to chart bottom */ }
        const drawBadge = (dateStr: string, letter: string, color: string, title: string, lines: string[]) => {
          const target = Math.floor(new Date(`${dateStr}T00:00:00Z`).getTime() / 1000)
          if (target < badgeBars[0].time - step || target > badgeBars[badgeBars.length - 1].time + step) return
          let lo = 0, hi = badgeBars.length - 1
          while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (badgeBars[mid].time <= target) lo = mid; else hi = mid }
          const idx = Math.abs(badgeBars[lo].time - target) <= Math.abs(badgeBars[hi].time - target) ? lo : hi
          const x = chart.timeScale().logicalToCoordinate(idx as any)
          if (x == null || x < -8 || x > W + 8) return
          badgeAreasRef.current.push({ x, y: laneY, title, lines, color })
          ctx.save()
          ctx.beginPath(); ctx.arc(x, laneY, 7, 0, Math.PI * 2)
          ctx.fillStyle = 'rgba(2,6,23,0.88)'; ctx.fill()
          ctx.lineWidth = 1.4; ctx.strokeStyle = color; ctx.stroke()
          ctx.fillStyle = color; ctx.font = '700 9px ui-sans-serif, system-ui'
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
          ctx.fillText(letter, x, laneY + 0.5)
          ctx.restore()
        }
        for (const m of marksD) {
          drawBadge(m.date, 'D', '#c084fc', `Dividend · ${m.date}`, [
            m.amount != null ? `Amount: $${m.amount} per share` : 'Amount: n/a',
            'Ex-dividend date',
          ])
        }
        for (const m of marksE) {
          const beat = m.surprisePct == null ? null : m.surprisePct >= 0
          drawBadge(m.date, 'E', beat == null ? '#94a3b8' : beat ? '#22c55e' : '#ef4444', `Earnings · ${m.date}`, [
            m.eps != null ? `EPS actual: $${m.eps}` : 'EPS actual: n/a',
            m.estimate != null ? `EPS estimate: $${m.estimate}` : 'EPS estimate: n/a',
            m.surprisePct != null ? `Surprise: ${m.surprisePct >= 0 ? '+' : ''}${m.surprisePct}% ${beat ? '✓ beat' : '✗ miss'}` : 'Surprise: n/a',
          ])
        }
      }
    }

    // Preview pending drawing with current hover
    const tool = activeToolRef.current
    const pend = pendingPtsRef.current
    if (tool && tool !== 'cursor' && tool !== 'crosshair' && pend.length > 0 && hoverPtRef.current) {
      drawShape({ tool, pts: [...pend, hoverPtRef.current], color: '#60a5fa' }, true)
      // Mark placed points
      pend.forEach(p => {
        const xy = toXY(p); if (!xy) return
        ctx.save(); ctx.fillStyle = '#60a5fa'
        ctx.beginPath(); ctx.arc(xy.x, xy.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.restore()
      })
    }
  }, [pointLogical, pointX])

  // Trigger redraw on drawings/pending/hover/tool changes
  useEffect(() => { requestAnimationFrame(redrawOverlay) }, [drawings, pendingPts, hoverPt, activeTool, selectedDrawingId, indicators, redrawOverlay, bars, earningsMarks, dividendMarks, hideAll, lockAll, extSession])

  const clearDrawings = useCallback(() => {
    if (committedRef.current.length) setDrawings([])
    setPendingPts([]); setSelectedDrawingId(null); setDrawMenu(null)
  }, [setDrawings])
  const undoDrawing = useCallback(() => {
    const h = historyFor(drawingsSymKey)
    const cur = committedRef.current
    let prev: Drawing[]
    if (h.undo.length) prev = h.undo.pop()!
    // Nothing recorded in this session (e.g. after a reload): step back one drawing.
    else if (cur.length) prev = cur.slice(0, -1)
    else return
    h.redo.push(cur)
    committedRef.current = prev
    setDrawingsRaw(prev)
    setHistoryTick(t => t + 1)
    setSelectedDrawingId(null); setDrawMenu(null)
  }, [historyFor, drawingsSymKey, setDrawingsRaw])
  const redoDrawing = useCallback(() => {
    const h = historyFor(drawingsSymKey)
    const next = h.redo.pop()
    if (!next) return
    h.undo.push(committedRef.current)
    committedRef.current = next
    setDrawingsRaw(next)
    setHistoryTick(t => t + 1)
    setSelectedDrawingId(null); setDrawMenu(null)
  }, [historyFor, drawingsSymKey, setDrawingsRaw])

  // Price-axis mode (linear / log / percent, inverted) applied to the live chart.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    try {
      chart.priceScale('right').applyOptions({ mode: SCALE_MODE[scaleMode] ?? PriceScaleMode.Normal, invertScale: scaleInvert })
    } catch { /* chart is being rebuilt; the new one reads the same setting */ }
    requestAnimationFrame(() => requestAnimationFrame(redrawOverlay))
  }, [scaleMode, scaleInvert, redrawOverlay])
  const autoFitPrice = useCallback(() => {
    try { chartRef.current?.priceScale('right').applyOptions({ autoScale: true }) } catch { /* ignore */ }
    requestAnimationFrame(() => requestAnimationFrame(redrawOverlay))
  }, [redrawOverlay])

  // Centre the view on a calendar date. Returns '' or the reason it could not.
  const goToDate = useCallback((iso: string): string => {
    const chart = chartRef.current, b = barsRef.current
    if (!chart || !b.length) return 'The chart is still loading.'
    const t = Math.floor(new Date(`${iso}T00:00:00Z`).getTime() / 1000)
    if (!iso || !Number.isFinite(t)) return 'Pick a date first.'
    const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10)
    if (t < b[0].time - 86400 || t > b[b.length - 1].time + 86400) {
      return `This timeframe is loaded from ${day(b[0].time)} to ${day(b[b.length - 1].time)}. Pick a longer one to reach that date.`
    }
    const l = getTimeIndex().timeToLogical(t)
    if (l == null) return 'The chart is still loading.'
    const ts = chart.timeScale()
    const r = ts.getVisibleLogicalRange()
    const half = r ? (r.to - r.from) / 2 : 60
    try { ts.setVisibleLogicalRange({ from: l - half, to: l + half }) } catch { return 'The chart is still loading.' }
    return ''
  }, [getTimeIndex])

  // Map a drawing point to pixel coords using the live chart/series scales.
  const ptToXY = useCallback((p: DrawPoint): { x: number; y: number } | null => {
    const chart = chartRef.current, main = mainSeriesRef.current
    if (!chart || !main) return null
    const x = pointX(p)
    const y = main.priceToCoordinate(p.price)
    if (x == null || y == null) return null
    return { x, y }
  }, [pointX])

  // Keep each anchor's cached bar position in step with the loaded bars, and
  // give anchors saved before time anchoring existed a timestamp (once, from
  // the timeframe they are first seen on). Painting never depends on this: it
  // always resolves from the timestamp.
  useEffect(() => {
    if (!bars.length) return
    const index = getTimeIndex()
    setDrawingsRaw(list => {
      let changed = false
      const next = list.map(d => {
        const pts = d.pts.map(p => {
          if (p.t != null) {
            const l = index.timeToLogical(p.t)
            if (l != null && Math.abs(l - p.logical) > 1e-6) { changed = true; return { ...p, logical: l } }
            return p
          }
          const t = index.logicalToTime(p.logical)
          if (t != null) { changed = true; return { ...p, t } }
          return p
        })
        return pts.some((p, i) => p !== d.pts[i]) ? { ...d, pts } : d
      })
      return changed ? next : list
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars])

  // Return the id of the drawing closest to a pixel click (or null). Iterates in
  // reverse so the topmost (last-drawn) shape wins. Tolerance ≈ 7px.
  const hitTestDrawings = useCallback((px: number, py: number): number | null => {
    const container = chartContainerRef.current
    const W = container?.clientWidth ?? 0
    const H = container?.clientHeight ?? 0
    const TOL = 7
    if (hideAllRef.current) return null
    const list = drawingsRef.current
    const near = (p: XY, q: XY) => distToSegment(px, py, p.x, p.y, q.x, q.y) <= TOL
    const beyond = (from: XY, to: XY): XY => {
      const dx = to.x - from.x, dy = to.y - from.y
      const k = ((W + H) * 2) / (Math.hypot(dx, dy) || 1)
      return { x: to.x + dx * k, y: to.y + dy * k }
    }
    const inBox = (x0: number, y0: number, x1: number, y1: number) =>
      px >= Math.min(x0, x1) - TOL && px <= Math.max(x0, x1) + TOL && py >= Math.min(y0, y1) - TOL && py <= Math.max(y0, y1) + TOL
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i]
      if (d.hidden) continue
      const xy = d.pts.map(ptToXY)
      if (xy.some(p => !p)) continue
      const all = xy as XY[]
      const [a, b, c] = all
      let hit = false
      switch (d.tool) {
        case 'trendline':
        case 'arrow':
          if (a && b) hit = near(a, b)
          break
        case 'ray':
          if (a && b) hit = near(a, beyond(a, b))
          break
        case 'extended':
          if (a && b) hit = near(beyond(b, a), beyond(a, b))
          break
        case 'parallel':
          if (a && b && c) {
            const ox = c.x - b.x, oy = c.y - b.y
            hit = near(a, b) || near({ x: a.x + ox, y: a.y + oy }, { x: b.x + ox, y: b.y + oy })
          }
          break
        case 'pitchfork':
          if (a && b && c) {
            const m = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 }
            const dx = m.x - a.x, dy = m.y - a.y
            hit = near(a, beyond(a, m)) || near(b, c)
              || near(b, beyond(b, { x: b.x + dx, y: b.y + dy }))
              || near(c, beyond(c, { x: c.x + dx, y: c.y + dy }))
          }
          break
        case 'measure':
          if (a && b) hit = inBox(a.x, a.y, b.x, b.y)
          break
        case 'pricerange':
          if (a && b) hit = inBox(Math.min(a.x, b.x), a.y, Math.max(a.x, b.x, Math.min(a.x, b.x) + 40), b.y)
          break
        case 'daterange':
          if (a && b) hit = inBox(a.x, Math.min(a.y, b.y), b.x, Math.max(a.y, b.y, Math.min(a.y, b.y) + 40))
          break
        case 'long':
        case 'short':
          if (a && b) {
            const x0 = Math.min(a.x, b.x)
            hit = inBox(x0, Math.min(a.y, b.y, c ? c.y : a.y), x0 + Math.max(40, Math.abs(b.x - a.x)), Math.max(a.y, b.y, c ? c.y : a.y))
          }
          break
        case 'horizontal':
          if (a) hit = Math.abs(py - a.y) <= TOL
          break
        case 'hray':
          if (a) hit = Math.abs(py - a.y) <= TOL && px >= a.x - TOL
          break
        case 'vertical':
          if (a) hit = Math.abs(px - a.x) <= TOL
          break
        case 'crossline':
          if (a) hit = Math.abs(px - a.x) <= TOL || Math.abs(py - a.y) <= TOL
          break
        case 'rect':
          if (a && b) {
            const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x)
            const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y)
            hit = (
              distToSegment(px, py, x0, y0, x1, y0) <= TOL ||
              distToSegment(px, py, x1, y0, x1, y1) <= TOL ||
              distToSegment(px, py, x1, y1, x0, y1) <= TOL ||
              distToSegment(px, py, x0, y1, x0, y0) <= TOL
            )
          }
          break
        case 'ellipse':
          if (a && b) {
            const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2
            const rx = Math.abs(b.x - a.x) / 2 || 1, ry = Math.abs(b.y - a.y) / 2 || 1
            const norm = ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2
            hit = norm > 0.8 && norm < 1.25
          }
          break
        case 'triangle':
          if (a && b && c) hit = near(a, b) || near(b, c) || near(c, a)
          break
        case 'brush':
          for (let k = 1; k < all.length && !hit; k++) hit = near(all[k - 1], all[k])
          break
        case 'fib-retr':
        case 'fib-ext':
          if (a && b) {
            if (near(a, b)) { hit = true; break }
            // Levels are grabbable only within the fib's own x-span, otherwise a
            // fib on screen hijacks every chart pan attempt.
            const x0 = Math.min(a.x, b.x) - TOL, x1 = Math.max(a.x, b.x) + TOL
            const levels = d.tool === 'fib-retr' ? FIB_LEVELS : FIB_EXT_LEVELS
            const main = mainSeriesRef.current
            const p0 = d.pts[0].price, p1 = d.pts[1].price
            hit = !!main && px >= x0 && px <= x1 && levels.some(lv => {
              const y = main.priceToCoordinate(p0 + (p1 - p0) * lv)
              return y != null && Math.abs(py - y) <= TOL
            })
          }
          break
        case 'text':
          if (a) hit = Math.abs(px - a.x) <= 70 && Math.abs(py - a.y) <= 14
          break
        case 'callout':
          if (a && b) {
            const half = Math.max(18, ((d.text || '').length * 7 + 16) / 2)
            hit = near(a, b) || inBox(b.x - half, b.y - 12, b.x + half, b.y + 12)
          }
          break
        case 'pricelabel':
          if (a) hit = px >= a.x - TOL && px <= a.x + 20 + fmtDrawPrice(d.pts[0].price).length * 7 && Math.abs(py - a.y) <= 11
          break
      }
      if (hit) return d.id
    }
    void H
    return null
  }, [ptToXY])

  const patchDrawing = useCallback((id: number, patch: Partial<Drawing>) => {
    setDrawings(list => list.map(d => (d.id === id ? { ...d, ...patch } : d)))
  }, [setDrawings])

  const updateSelectedColor = useCallback((color: string) => {
    const id = selectedDrawingIdRef.current
    if (id == null) return
    patchDrawing(id, { color })
    // Notes keep their own amber default; every other tool remembers the choice.
    const tool = drawingsRef.current.find(d => d.id === id)?.tool
    if (tool !== 'text' && tool !== 'callout') setDrawDefaults(prev => ({ ...prev, color }))
  }, [patchDrawing, setDrawDefaults])

  const updateSelectedWidth = useCallback((width: number) => {
    const id = selectedDrawingIdRef.current
    if (id == null) return
    patchDrawing(id, { width })
    setDrawDefaults(prev => ({ ...prev, width }))
  }, [patchDrawing, setDrawDefaults])

  const deleteSelected = useCallback(() => {
    const id = selectedDrawingIdRef.current
    if (id == null) return
    setDrawings(list => list.filter(d => d.id !== id))
    setSelectedDrawingId(null)
    setDrawMenu(null)
  }, [setDrawings])

  // Duplicate a drawing a few bars to the right of the original and select it.
  const cloneDrawing = useCallback((src: Drawing) => {
    const index = getTimeIndex()
    const pts = src.pts.map(p => {
      const l = pointLogical(p) + 3
      return { ...p, logical: l, t: index.logicalToTime(l) ?? p.t }
    })
    const copy: Drawing = { ...src, id: Date.now(), pts, locked: false, hidden: false }
    setDrawings(list => [...list, copy])
    setSelectedDrawingId(copy.id)
    setDrawMenu(null)
  }, [getTimeIndex, pointLogical, setDrawings])

  // Rows of the "drawings on this chart" list in the left rail.
  const railObjects = useMemo(() => drawings.map(d => ({
    id: d.id, tool: d.tool, color: d.color, hidden: !!d.hidden, locked: !!d.locked,
    note: d.text ? d.text : d.tool === 'vertical' || d.tool === 'brush' || !d.pts[0] ? '' : fmtDrawPrice(d.pts[0].price),
  })), [drawings])
  const onRailObject = useCallback((id: number, action: 'select' | 'hide' | 'lock' | 'delete') => {
    const d = drawingsRef.current.find(x => x.id === id)
    if (!d) return
    if (action === 'hide') { patchDrawing(id, { hidden: !d.hidden }); return }
    if (action === 'lock') { patchDrawing(id, { locked: !d.locked }); return }
    if (action === 'delete') {
      setDrawings(list => list.filter(x => x.id !== id))
      if (selectedDrawingIdRef.current === id) { setSelectedDrawingId(null); setDrawMenu(null) }
      return
    }
    setActiveToolRef.current('cursor')
    setSelectedDrawingId(id)
    // Bring the drawing into view when it sits outside the visible window.
    const ts = chartRef.current?.timeScale()
    const r = ts?.getVisibleLogicalRange()
    const l = d.pts[0] ? pointLogical(d.pts[0]) : null
    if (ts && r && l != null && (l < r.from || l > r.to)) {
      const half = (r.to - r.from) / 2
      try { ts.setVisibleLogicalRange({ from: l - half, to: l + half }) } catch { /* ignore */ }
    }
  }, [patchDrawing, pointLogical, setDrawings])

  // Keyboard shortcuts. They act on the chart the pointer was last over, so a
  // multi-chart layout does not answer four times.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      if (activeChartToken && activeChartToken !== chartToken.current) return
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'Escape') {
        setSelectedDrawingId(null); setDrawMenu(null); setPendingPts([]); setCtxMenu(null); setGotoOpen(false)
        if (activeToolRef.current !== 'cursor') setActiveToolRef.current('cursor')
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingIdRef.current != null) {
        e.preventDefault(); deleteSelected()
        return
      }
      if (mod && !e.altKey) {
        const k = e.key.toLowerCase()
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) redoDrawing(); else undoDrawing() }
        else if (k === 'y') { e.preventDefault(); redoDrawing() }
        else if (k === 'c' && selectedDrawingIdRef.current != null && !window.getSelection()?.toString()) {
          const d = drawingsRef.current.find(x => x.id === selectedDrawingIdRef.current)
          if (d) { drawingClipboard = { ...d, pts: d.pts.map(p => ({ ...p })) }; e.preventDefault() }
        } else if (k === 'v' && drawingClipboard) { e.preventDefault(); cloneDrawing(drawingClipboard) }
        return
      }
      if (e.altKey && !mod) {
        const tool = ALT_TOOL_KEYS[e.code]
        if (tool) { e.preventDefault(); setActiveToolRef.current(tool) }
        else if (e.code === 'KeyR') { e.preventDefault(); resetChartView(); autoFitPrice() }
        else if (e.code === 'KeyL') { e.preventDefault(); setScaleMode(m => (m === 'log' ? 'normal' : 'log')) }
        else if (e.code === 'KeyP') { e.preventDefault(); setScaleMode(m => (m === 'percent' ? 'normal' : 'percent')) }
        else if (e.code === 'KeyI') { e.preventDefault(); setScaleInvert(v => !v) }
        else if (e.code === 'KeyG') { e.preventDefault(); setGotoMsg(''); setGotoOpen(true) }
        return
      }
      if (e.key === 'ArrowLeft') { e.preventDefault(); scrollChart(-1, 0.05) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); scrollChart(1, 0.05) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deleteSelected, undoDrawing, redoDrawing, cloneDrawing, resetChartView, autoFitPrice, scrollChart, setScaleMode, setScaleInvert])

  // Pixel → drawing point (inverse of ptToXY); used while dragging so the shape
  // follows the pointer in data space. A single anchor uses the magnet; a whole
  // shape keeps its own geometry and only snaps to bars.
  const xyToPt = useCallback((x: number, y: number, useMagnet = false): DrawPoint | null => anchorAt(x, y, useMagnet), [anchorAt])

  // Return which anchor handle of a drawing (if any) sits under the pixel. Larger
  // tolerance for touch so endpoints are easy to grab with a finger.
  const grabHandleAt = useCallback((px: number, py: number, tol = 10): { id: number; idx: number } | null => {
    if (hideAllRef.current) return null
    const list = drawingsRef.current
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i]
      // A brush stroke has no editable anchors: it only moves as a whole.
      if (d.hidden || d.tool === 'brush') continue
      const xy = d.pts.map(ptToXY)
      for (let j = 0; j < xy.length; j++) {
        const p = xy[j]
        if (p && Math.hypot(px - p.x, py - p.y) <= tol) return { id: d.id, idx: j }
      }
    }
    return null
  }, [ptToXY])

  // ===== Drawing drag/resize =====
  // Drag an endpoint to stretch a trend line, or drag the body to move the whole
  // shape. Works for every drawing (line, fib, rect, ellipse, triangle, text).
  // Places the armed drawing tool at a pixel of the chart. Driven by the pointer
  // handlers below rather than the chart's click event, which drops the second
  // of two quick clicks while it waits to see whether they form a double click.
  const suppressClickRef = useRef(0)
  const placeToolAt = (x: number, y: number) => {
    const tool = activeToolRef.current
    const main = mainSeriesRef.current
    if (!main || tool === 'cursor' || tool === 'crosshair' || tool === 'brush') return
    suppressClickRef.current = performance.now() + 400
    if (tool === 'eraser') {
      const id = hitTestDrawings(x, y)
      if (id != null) setDrawings(list => list.filter(d => d.id !== id))
      return
    }

    const price = main.coordinateToPrice(y)
    const pt = anchorAt(x, y, true)
    if (price == null || !pt) return
    const setPending = (pts: DrawPoint[]) => { pendingPtsRef.current = pts; setPendingPts(pts) }
    // A placed drawing hands control back to the cursor, unless the user asked
    // to stay in drawing mode.
    const finish = () => { if (stayRef.current) setPending([]); else setActiveTool('cursor') }

    if (tool === 'alert') {
      addAlert(Math.round(price * 100) / 100)
      setActiveTool('cursor')
      return
    }

    // Inline note editor position (clamped so the input never overflows the
    // chart on small screens).
    const cw = chartContainerRef.current?.clientWidth ?? 0
    const chH = chartContainerRef.current?.clientHeight ?? 0
    const editorAt = { x: Math.max(4, Math.min(x, cw - 220)), y: Math.max(4, Math.min(y, chH - 40)) }
    if (tool === 'text') {
      setTextDraftVal('')
      setTextDraft({ ...editorAt, pt })
      setActiveTool('cursor')
      return
    }

    const need = TOOL_STEPS[tool] || 2
    const next = [...pendingPtsRef.current, pt]
    if (next.length < need) { setPending(next); return }

    if (tool === 'callout') {
      // Both anchors are placed: type the note where its label will sit.
      setTextDraftVal('')
      setTextDraft({ ...editorAt, pt, callout: next })
      setActiveTool('cursor')
      return
    }

    const look = drawDefaultsRef.current
    let kind: DrawingTool = tool
    let pts = next
    if (tool === 'long' || tool === 'short') {
      const [entry, target] = next
      if (target.price === entry.price) { setPending([entry]); return }
      // The side follows the target; the stop starts at half the reward (2:1)
      // and is then dragged where the user wants it.
      kind = target.price > entry.price ? 'long' : 'short'
      pts = [entry, target, { ...target, price: entry.price - (target.price - entry.price) / 2 }]
    }
    setDrawings(d => [...d, { id: Date.now(), tool: kind, pts, color: look.color, ...(look.width ? { width: look.width } : {}) }])
    finish()
  }
  const placeToolRef = useRef(placeToolAt); placeToolRef.current = placeToolAt
  // Press that may turn into a tool placement (released on the same spot).
  const tapRef = useRef<{ x: number; y: number; id: number } | null>(null)

  const dragRef = useRef<{
    id: number; idx: number; moved: boolean; tool: DrawingTool
    startX: number; startY: number
    origPts: DrawPoint[]; origXY: XY[]
  } | null>(null)

  useEffect(() => {
    const el = chartContainerRef.current
    if (!el) return

    const localXY = (e: { clientX: number; clientY: number }) => {
      const rect = el.getBoundingClientRect()
      return { x: e.clientX - rect.left, y: e.clientY - rect.top }
    }
    // Freeze chart pan/zoom + page scroll while the pointer works on a drawing.
    const freeze = (e: PointerEvent) => {
      chartRef.current?.applyOptions({ handleScroll: false, handleScale: false })
      el.style.touchAction = 'none'
      try { el.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    }
    // Re-enable EVERY scroll flag: `handleScroll: false` zeroed them all, so a
    // partial restore would leave mouse pan/wheel dead (chart "frozen" bug).
    const thaw = (e: PointerEvent) => {
      chartRef.current?.applyOptions({
        handleScroll: { pressedMouseMove: true, mouseWheel: true, horzTouchDrag: true, vertTouchDrag: true },
        handleScale: true,
      })
      el.style.touchAction = 'none'
      try { el.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    }

    const onDown = (e: PointerEvent) => {
      if (e.button != null && e.button !== 0) return
      const { x, y } = localXY(e)
      // Brush: the stroke starts under the pointer and follows it until release.
      if (activeToolRef.current === 'brush') {
        const p = freeAnchorAt(x, y)
        if (!p) return
        freeze(e)
        brushRef.current = { pts: [p], x, y }
        e.preventDefault(); e.stopPropagation()
        return
      }
      if (activeToolRef.current !== 'cursor') {
        // A tool is armed: a release on the same spot places an anchor, while
        // a drag still pans the chart.
        if (activeToolRef.current !== 'crosshair') tapRef.current = { x, y, id: e.pointerId }
        return
      }
      const touch = e.pointerType === 'touch'
      // E/D badge tap → show earnings/dividend details popup.
      const hitBadge = badgeAreasRef.current.find(b => Math.hypot(x - b.x, y - b.y) <= (touch ? 14 : 10))
      if (hitBadge) {
        setBadgePopup({ x: hitBadge.x, y: hitBadge.y, title: hitBadge.title, lines: hitBadge.lines, color: hitBadge.color })
        e.preventDefault(); e.stopPropagation()
        return
      }
      setBadgePopup(null)
      const handle = grabHandleAt(x, y, touch ? 16 : 10)
      const id = handle ? handle.id : hitTestDrawings(x, y)
      if (id == null) return // empty space → let the chart pan/zoom normally
      // TradingView-style: an UNSELECTED drawing never blocks panning. First click
      // (no move) selects it via subscribeClick; only a selected drawing is draggable.
      if (selectedDrawingIdRef.current !== id) return
      const d = drawingsRef.current.find(dd => dd.id === id)
      // A locked drawing can be selected and restyled, never moved.
      if (!d || d.locked || lockAllRef.current) return
      freeze(e)
      dragRef.current = {
        id, idx: handle ? handle.idx : -1, moved: false, tool: d.tool,
        startX: e.clientX, startY: e.clientY,
        origPts: d.pts.map(p => ({ ...p })),
        origXY: d.pts.map(ptToXY).map(p => p ?? { x: 0, y: 0 }),
      }
      setSelectedDrawingId(id)
      setDrawMenu(null)
      e.preventDefault(); e.stopPropagation()
    }

    const onMove = (e: PointerEvent) => {
      const stroke = brushRef.current
      if (stroke) {
        const { x, y } = localXY(e)
        if (Math.hypot(x - stroke.x, y - stroke.y) >= 3) {
          const p = freeAnchorAt(x, y)
          if (p) { stroke.pts.push(p); stroke.x = x; stroke.y = y; requestAnimationFrame(redrawOverlay) }
        }
        e.preventDefault()
        return
      }
      const drag = dragRef.current
      if (!drag) return
      const dx = e.clientX - drag.startX
      const dy = e.clientY - drag.startY
      if (!drag.moved && Math.hypot(dx, dy) > 3) drag.moved = true
      let nextPts: DrawPoint[] | null = null
      if (drag.idx === -1) {
        // Move the whole shape: shift every anchor by the pixel delta. A brush
        // stroke keeps its exact outline, so its points are not snapped to bars.
        const free = drag.tool === 'brush'
        const moved = drag.origXY.map(p => (free ? freeAnchorAt(p.x + dx, p.y + dy) : xyToPt(p.x + dx, p.y + dy, false)))
        if (moved.every(Boolean)) nextPts = moved as DrawPoint[]
      } else {
        const p = xyToPt(drag.origXY[drag.idx].x + dx, drag.origXY[drag.idx].y + dy, true)
        if (p) nextPts = drag.origPts.map((pt, i) => (i === drag.idx ? p : pt))
      }
      if (!nextPts) return
      // A position's stop shares the target's right edge: only its price is free.
      if ((drag.tool === 'long' || drag.tool === 'short') && nextPts.length === 3) {
        const edge = nextPts[1]
        nextPts = nextPts.map((p, i) => (i === 2 ? { ...p, logical: edge.logical, t: edge.t } : p))
      }
      const ptsFinal = nextPts
      drawingsRef.current = drawingsRef.current.map(d => (d.id === drag.id ? { ...d, pts: ptsFinal } : d))
      requestAnimationFrame(redrawOverlay)
      e.preventDefault()
    }

    const endDrag = (e: PointerEvent) => {
      const tap = tapRef.current
      if (tap && tap.id === e.pointerId) {
        tapRef.current = null
        const { x, y } = localXY(e)
        if (e.type === 'pointerup' && Math.hypot(x - tap.x, y - tap.y) <= 5) placeToolRef.current(x, y)
        return
      }
      const stroke = brushRef.current
      if (stroke) {
        brushRef.current = null
        thaw(e)
        if (stroke.pts.length > 2) {
          // Long strokes are thinned so a scribble does not fill local storage.
          const every = Math.ceil(stroke.pts.length / 300)
          const pts = every > 1 ? stroke.pts.filter((_, i) => i % every === 0 || i === stroke.pts.length - 1) : stroke.pts
          const look = drawDefaultsRef.current
          setDrawings(list => [...list, { id: Date.now(), tool: 'brush' as DrawingTool, pts, color: look.color, width: look.width || 2 }])
        }
        requestAnimationFrame(redrawOverlay)
        if (!stayRef.current) setActiveToolRef.current('cursor')
        return
      }
      const drag = dragRef.current
      if (!drag) return
      dragRef.current = null
      thaw(e)
      if (drag.moved) {
        // Commit the new geometry to React state (persists to localStorage). A
        // position dragged through its entry changes side.
        setDrawings(drawingsRef.current.map(d => ({
          ...d,
          tool: (d.tool === 'long' || d.tool === 'short') && d.pts.length > 1
            ? (d.pts[1].price >= d.pts[0].price ? 'long' : 'short') as DrawingTool
            : d.tool,
          pts: d.pts.map(p => ({ ...p })),
        })))
      } else {
        // A tap without movement = open the edit menu, like before.
        const cw = el.clientWidth, ch = el.clientHeight
        const { x, y } = localXY(e)
        setDrawMenu({ x, y, id: drag.id, flipX: x > cw - 230, flipY: y > ch - 200 })
      }
    }

    // Cursor feedback so users see anchors/lines are draggable (selected only).
    const onHover = (e: PointerEvent) => {
      if (dragRef.current || brushRef.current) return
      if (activeToolRef.current !== 'cursor') { el.style.cursor = ''; return }
      const { x, y } = localXY(e)
      const selId = selectedDrawingIdRef.current
      const handle = grabHandleAt(x, y)
      if (handle && handle.id === selId) el.style.cursor = 'pointer'
      else if (selId != null && hitTestDrawings(x, y) === selId) el.style.cursor = 'move'
      else el.style.cursor = ''
    }

    // Right click: a drawing opens its own menu, empty space the chart menu.
    const onContext = (e: MouseEvent) => {
      const main = mainSeriesRef.current
      if (!main) return
      e.preventDefault()
      const { x, y } = localXY(e)
      const cw = el.clientWidth, ch = el.clientHeight
      const id = hitTestDrawings(x, y)
      if (id != null) {
        setCtxMenu(null)
        setSelectedDrawingId(id)
        setDrawMenu({ x, y, id, flipX: x > cw - 230, flipY: y > ch - 200 })
        return
      }
      setDrawMenu(null)
      setCtxMenu({ x, y, price: main.coordinateToPrice(y), pt: anchorAt(x, y, false), flipX: x > cw - 240, flipY: y > ch - 330 })
    }

    el.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', endDrag, true)
    window.addEventListener('pointercancel', endDrag, true)
    el.addEventListener('pointermove', onHover)
    el.addEventListener('contextmenu', onContext)
    return () => {
      el.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', endDrag, true)
      window.removeEventListener('pointercancel', endDrag, true)
      el.removeEventListener('pointermove', onHover)
      el.removeEventListener('contextmenu', onContext)
    }
  }, [grabHandleAt, hitTestDrawings, ptToXY, xyToPt, redrawOverlay, setDrawings, freeAnchorAt, anchorAt])

  const pctColor = lastPrice ? (lastPrice.changePct >= 0 ? 'text-emerald-400' : 'text-red-400') : 'text-gray-400'
  const history = historyRef.current
  const canRedo = history.key === drawingsSymKey && history.redo.length > 0
  const canUndo = drawings.length > 0 || (history.key === drawingsSymKey && history.undo.length > 0)
  const toggleHideAll = () => { setHideAll(!hideAll); setSelectedDrawingId(null); setDrawMenu(null) }
  // Macro series: TradingView-style code + name + source in the legend, no "$".
  const isMacro = isMacroSymbol(symbol)
  const macroMeta = isMacro ? ECON_BY_SYMBOL.get(symbol.toUpperCase()) || null : null
  const fmtMacro = (v: number) => {
    const a = Math.abs(v)
    if (a >= 1e12) return `${(v / 1e12).toFixed(2)}T`
    if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`
    if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`
    if (a >= 1e4) return v.toLocaleString('en-US', { maximumFractionDigits: 0 })
    return v.toFixed(a < 10 ? 2 : 1)
  }

  return (
    <div
      ref={rootRef}
      onPointerEnter={() => { activeChartToken = chartToken.current }}
      onPointerDown={() => { activeChartToken = chartToken.current }}
      className={`flex flex-col h-full bg-slate-900/60 border border-white/10 rounded-lg overflow-hidden ${className}`}
    >
      {/* ===== TOP BAR ===== */}
      <div className="flex flex-wrap items-center gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 bg-slate-800/50 border-b border-white/10">
        {/* Custom left slot (symbol search bar injected by the page) */}
        {leftSlot}

        {/* Active symbol pill (read-only — price now lives in the in-chart legend). */}
        <div className="hidden sm:flex items-center gap-2 text-sm" title={macroMeta ? `${macroMeta.name} · ${macroMeta.source} · ${symbol}` : undefined}>
          <span className="text-white font-bold tracking-wide">{macroMeta ? macroMeta.code : symbol}</span>
        </div>

        {/* Separator */}
        <div className="h-5 w-px bg-white/15 mx-1" />

        {/* Chart style dropdown (candles, hollow, Heikin-Ashi, bars, line, area, baseline) */}
        <div className="relative">
          <button
            onClick={() => { setStyleOpen(o => !o); setRangeOpen(false); setToolsOpen(false); setIndicatorsOpen(false) }}
            className="flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-white/5 border border-white/10 text-gray-200 hover:bg-white/10"
            title="Chart style"
          >
            <span>{CHART_STYLES.find(s => s.key === chartStyle)?.icon || '🕯'}</span>
            <svg className={`w-3 h-3 transition-transform ${styleOpen ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z" clipRule="evenodd"/></svg>
          </button>
          {styleOpen && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setStyleOpen(false)} />
              <div className="absolute top-full left-0 mt-1 w-44 z-30 bg-slate-900 border border-white/15 rounded-md shadow-xl p-1">
                {CHART_STYLES.map(s => (
                  <button
                    key={s.key}
                    onClick={() => { setChartStyle(s.key); setStyleOpen(false) }}
                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-[11px] text-left ${chartStyle === s.key ? 'bg-blue-600/30 text-blue-200' : 'text-gray-300 hover:bg-white/5'}`}
                  >
                    <span className="w-5 text-center">{s.icon}</span>
                    <span className="font-semibold">{s.label}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Separator */}
        <div className="h-5 w-px bg-white/15 mx-1" />

        {/* Timeframe dropdown (1m → MAX) */}
        <div className="relative">
          <button
            onClick={() => { setRangeOpen(o => !o); setToolsOpen(false); setIndicatorsOpen(false) }}
            className="flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-white/10 bg-white/5 text-gray-200 hover:text-white hover:border-white/20 transition-colors"
            title="Timeframe"
          >
            <span className="font-semibold tracking-wider">{RANGE_OPTS.find(r => r.key === rangeKey)?.label || rangeKey}</span>
            <svg className={`w-3 h-3 transition-transform ${rangeOpen ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z" clipRule="evenodd"/></svg>
          </button>
          {rangeOpen && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setRangeOpen(false)} />
              <div className="fixed left-2 right-2 top-24 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-1 z-30 sm:w-44 p-2 rounded-md border border-white/15 bg-slate-900/95 backdrop-blur shadow-xl">
                <div className="grid grid-cols-3 gap-1">
                  {RANGE_OPTS.map(r => (
                    <button
                      key={r.key}
                      onClick={() => { setRangeKey(r.key); setRangeOpen(false) }}
                      className={`px-1.5 py-1 text-[10px] font-medium rounded transition-colors ${rangeKey === r.key ? 'bg-blue-600/80 text-white' : 'bg-white/5 text-gray-300 hover:bg-white/10'}`}
                      title={r.key === 'MAX' ? 'Max history available' : `${r.label} · ${r.interval} candles`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Custom right slot (grouped actions menu injected by the page) */}
        {rightSlot && (
          <>
            <div className="h-5 w-px bg-white/15 mx-1" />
            {rightSlot}
          </>
        )}

        {/* Separator */}
        <div className="h-5 w-px bg-white/15 mx-1" />

        {/* Tools dropdown */}
        <div className="relative">
          <button
            onClick={() => { setToolsOpen(o => !o); setIndicatorsOpen(false) }}
            className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded border transition-colors ${
              activeTool !== 'cursor' && activeTool !== 'crosshair'
                ? 'bg-amber-600/20 border-amber-500/40 text-amber-200'
                : 'bg-white/5 border-white/10 text-gray-300 hover:text-white hover:border-white/20'
            }`}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            <span className="text-[10px] opacity-70">{CHART_TOOLS.find(t => t.id === activeTool)?.label}</span>
            <svg className={`w-3 h-3 transition-transform ${toolsOpen ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z" clipRule="evenodd"/></svg>
          </button>
          {toolsOpen && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setToolsOpen(false)} />
              <div className="fixed left-2 right-2 top-24 sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-1 z-30 sm:w-[310px] max-h-[70vh] overflow-y-auto p-1.5 rounded-md border border-white/15 bg-slate-900/95 backdrop-blur shadow-xl">
                <div className="grid grid-cols-2 gap-x-1">
                  {CHART_TOOLS.map(t => (
                    <button
                      key={t.id}
                      onClick={() => { setActiveTool(t.id); setToolsOpen(false) }}
                      className={`flex items-center gap-1.5 min-w-0 text-left px-2 py-1.5 sm:py-1 text-[11px] rounded transition-colors ${
                        activeTool === t.id ? 'bg-amber-600/30 text-amber-200' : 'text-gray-300 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <ToolIcon name={t.id} className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{t.label}</span>
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => setMagnet(!magnet)}
                  className="w-full flex items-center justify-between border-t border-white/10 mt-1 pt-1.5 px-2 pb-1 text-[11px] text-gray-300 hover:text-white"
                  title="Stick anchors to the candle's open, high, low or close"
                >
                  <span>🧲 Magnet (snap to OHLC)</span>
                  <span className={`px-1.5 rounded text-[9px] font-bold ${magnet ? 'bg-amber-500/25 text-amber-200' : 'bg-white/5 text-gray-500'}`}>{magnet ? 'ON' : 'OFF'}</span>
                </button>
                <div className="border-t border-white/10 mt-1 pt-1 grid grid-cols-3 gap-1">
                  {([
                    ['Stay in tool', stayInTool, () => setStayInTool(!stayInTool)],
                    ['Lock all', lockAll, () => setLockAll(!lockAll)],
                    ['Hide all', hideAll, toggleHideAll],
                  ] as const).map(([label, isOn, toggle]) => (
                    <button
                      key={label}
                      onClick={toggle}
                      className={`px-1 py-1 text-[10px] rounded border ${isOn ? 'border-amber-500/40 bg-amber-500/20 text-amber-200' : 'border-transparent bg-white/5 text-gray-300 hover:bg-white/10'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {(canUndo || canRedo) && (
                  <div className="border-t border-white/10 mt-1 pt-1 flex gap-1">
                    <button onClick={undoDrawing} disabled={!canUndo} className="flex-1 px-2 py-1 text-[10px] rounded bg-white/5 hover:bg-white/10 text-gray-300 disabled:opacity-40">↶ Undo</button>
                    <button onClick={redoDrawing} disabled={!canRedo} className="flex-1 px-2 py-1 text-[10px] rounded bg-white/5 hover:bg-white/10 text-gray-300 disabled:opacity-40">↷ Redo</button>
                    <button onClick={() => { clearDrawings(); setToolsOpen(false) }} disabled={drawings.length === 0} className="flex-1 px-2 py-1 text-[10px] rounded bg-white/5 hover:bg-rose-500/20 text-rose-300 disabled:opacity-40">Clear</button>
                  </div>
                )}
                {currentAlerts.length > 0 && (
                  <div className="border-t border-white/10 mt-1 pt-1">
                    <div className="px-2 py-0.5 text-[9px] uppercase tracking-wider text-gray-500">Active alerts</div>
                    {currentAlerts.map((a) => (
                      <div key={a.id} className="flex items-center justify-between px-2 py-1 text-[11px] text-amber-200">
                        <span>⏰ {a.price}</span>
                        <button onClick={() => removeAlert(a.id)} className="text-gray-400 hover:text-rose-300" title="Remove alert">✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Compare input (multi-symbol) */}
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-[10px] text-gray-500 uppercase tracking-wider">vs</span>
          <div className="relative">
            <input
              value={compareInput}
              onChange={(e) => { setCompareInput(e.target.value.toUpperCase()); setCompareSearchOpen(true) }}
              onFocus={() => setCompareSearchOpen(true)}
              onBlur={() => setTimeout(() => setCompareSearchOpen(false), 150)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addCompareSymbol(compareInput)
                if (e.key === 'Escape') { setCompareInput(''); setCompareSearchOpen(false) }
              }}
              placeholder="Compare (SPY, QQQ…)"
              className="bg-white/5 border border-white/10 rounded px-2 py-1 text-[16px] sm:text-[11px] text-white w-28 sm:w-28 focus:outline-none focus:border-pink-500 placeholder-gray-500"
            />
            {compareSearchOpen && compareResults.length > 0 && (
              <div className="fixed left-2 right-2 top-24 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-1 z-40 sm:w-[min(15rem,calc(100vw-2rem))] max-h-64 overflow-y-auto bg-slate-900/98 border border-white/15 rounded-lg shadow-xl backdrop-blur">
                {compareResults.map((r) => (
                  <button
                    key={`${r.symbol}-${r.exchange ?? ''}`}
                    onMouseDown={(e) => { e.preventDefault(); addCompareSymbol(r.symbol) }}
                    className="w-full text-left px-2 py-1.5 hover:bg-white/10 border-b border-white/5 last:border-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-white">{r.symbol}</span>
                      {r.type && <span className="text-[9px] uppercase text-gray-500">{r.type}</span>}
                    </div>
                    {r.name && <div className="text-[10px] text-gray-400 truncate">{r.name}{r.exchange ? ` · ${r.exchange}` : ''}</div>}
                  </button>
                ))}
              </div>
            )}
          </div>
          {compareSyms.length > 0 && (
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value as 'percent' | 'scale' | 'pane')}
              className="bg-slate-800 border border-white/10 rounded px-1 py-1 text-[10px] text-gray-300 focus:outline-none focus:border-pink-500"
              title="How compared symbols are displayed"
            >
              <option value="percent">Same % scale</option>
              <option value="scale">New price scale</option>
              <option value="pane">New pane</option>
            </select>
          )}
          {compareSyms.map((s, idx) => (
            <span
              key={s}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border"
              style={{ color: COMPARE_COLORS[idx % COMPARE_COLORS.length], borderColor: `${COMPARE_COLORS[idx % COMPARE_COLORS.length]}66` }}
            >
              <span className="w-2 h-2 rounded-full" style={{ background: COMPARE_COLORS[idx % COMPARE_COLORS.length] }} />
              {s}
              <button
                onClick={() => setCompareSyms(compareSyms.filter((x) => x !== s))}
                className="text-gray-400 hover:text-rose-300"
                title={`Remove ${s}`}
              >
                ✕
              </button>
            </span>
          ))}
          {compareSyms.length > 1 && (
            <button
              onClick={() => setCompareSyms([])}
              className="text-[10px] text-gray-500 hover:text-rose-300"
              title="Clear all"
            >
              clear
            </button>
          )}
          {compareSyms.length === 1 && !symbol.includes('/') && (
            <button
              onClick={() => {
                const ratio = `${symbol}/${compareSyms[0]}`
                setCompareSyms([])
                setSymbol(ratio)
                onSymbolChange?.(ratio)
              }}
              className="px-1.5 py-0.5 text-[10px] rounded border border-pink-500/40 text-pink-300 hover:bg-pink-500/15"
              title={`Show relative strength ${symbol} / ${compareSyms[0]} as a single line`}
            >
              ⇄ RS
            </button>
          )}
        </div>

        {/* Price alerts live inside the Tools dropdown (⏰ Price Alert). */}
      </div>

      {/* ===== INDICATORS BAR (single dropdown) ===== */}
      <div className="px-2 sm:px-3 py-1.5 bg-slate-800/30 border-b border-white/5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <button
              onClick={() => { setIndicatorsOpen(o => !o); setToolsOpen(false) }}
              className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded border transition-colors ${
                indicators.size > 0
                  ? 'bg-blue-600/20 border-blue-500/40 text-blue-200'
                  : 'bg-white/5 border-white/10 text-gray-300 hover:text-white hover:border-white/20'
              }`}
            >
              <span className="font-semibold uppercase tracking-wider text-[10px]">Indicators</span>
              {indicators.size > 0 && (
                <span className="px-1 rounded bg-blue-500/30 text-blue-100 text-[9px]">{indicators.size}</span>
              )}
              <svg className={`w-3 h-3 transition-transform ${indicatorsOpen ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z" clipRule="evenodd"/></svg>
            </button>
            {indicatorsOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setIndicatorsOpen(false)} />
                <div className="absolute left-0 top-full mt-1 z-30 w-[520px] max-w-[90vw] p-2 rounded-md border border-white/15 bg-slate-900/95 backdrop-blur shadow-xl max-h-[70vh] overflow-y-auto">
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                    {IND_CATEGORIES.map(cat => {
                      const activeCount = cat.items.filter(i => indicators.has(i.key)).length
                      return (
                        <div key={cat.category} className="bg-white/5 rounded p-1.5">
                          <div className="flex items-center justify-between mb-1 px-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">{cat.category}</span>
                            {activeCount > 0 && <span className="px-1 rounded bg-blue-500/30 text-blue-100 text-[9px]">{activeCount}</span>}
                          </div>
                          <div className="flex flex-col gap-0.5">
                            {cat.items.map(ind => {
                              const isActive = indicators.has(ind.key)
                              const hasSettings = !!IND_DEFAULTS[ind.key]
                              const locked = PREMIUM_INDICATORS.has(ind.key) && !isPaidUser
                              return (
                                <div
                                  key={ind.key}
                                  className={`flex items-center rounded transition-colors ${
                                    isActive ? 'bg-blue-600/30 text-blue-200' : locked ? 'text-gray-500' : 'text-gray-300 hover:bg-white/5 hover:text-white'
                                  }`}
                                >
                                  <button
                                    onClick={() => toggleIndicator(ind.key)}
                                    className="flex-1 flex items-center justify-between px-2 py-1 text-[11px] text-left"
                                    title={locked ? 'Premium indicator — upgrade to unlock' : undefined}
                                  >
                                    <span>{ind.label}</span>
                                    {locked ? <span className="text-amber-400">🔒</span> : isActive ? <span className="text-blue-400">✓</span> : null}
                                  </button>
                                  {isActive && (
                                    <button
                                      onClick={(e) => { e.stopPropagation(); updateIndSetting(ind.key, { visible: cfgFor(ind.key).visible === false }) }}
                                      className="px-1.5 py-1 text-[12px] leading-none hover:text-white"
                                      title={cfgFor(ind.key).visible === false ? 'Show on chart' : 'Hide on chart'}
                                      style={{ opacity: cfgFor(ind.key).visible === false ? 0.4 : 1 }}
                                    >
                                      {cfgFor(ind.key).visible === false ? '🙈' : '👁'}
                                    </button>
                                  )}
                                  {isActive && hasSettings && (
                                    <button
                                      onClick={(e) => { e.stopPropagation(); setSettingsKey(k => k === ind.key ? null : ind.key) }}
                                      className={`px-1.5 py-1 text-[11px] hover:text-white ${settingsKey === ind.key ? 'text-blue-300' : 'text-gray-400'}`}
                                      title="Settings"
                                    >
                                      ⚙
                                    </button>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </>
            )}
            {/* Per-indicator settings editor */}
            {settingsKey && IND_DEFAULTS[settingsKey] && (() => {
              const key = settingsKey
              const def = IND_DEFAULTS[key]!
              const c = cfgFor(key)
              const labels = IND_FIELD_LABELS[key] || {}
              const indLabel = IND_CATEGORIES.flatMap(g => g.items).find(i => i.key === key)?.label || key
              const numField = (field: 'period' | 'period2' | 'period3' | 'mult' | 'ob' | 'os', label: string, step = 1, min = 1) => (
                <label className="flex items-center justify-between gap-2">
                  <span className="text-gray-400">{label}</span>
                  <input
                    type="number" step={step} min={min}
                    value={c[field] as number}
                    onChange={e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) updateIndSetting(key, { [field]: v }) }}
                    className="w-16 bg-white/5 border border-white/10 rounded px-1.5 py-0.5 text-white text-right focus:outline-none focus:border-blue-500"
                  />
                </label>
              )
              const colorField = (field: 'color' | 'color2' | 'color3', label: string) => (
                <label className="flex items-center justify-between gap-2">
                  <span className="text-gray-400">{label}</span>
                  <input
                    type="color"
                    value={(c[field] as string) || '#888888'}
                    onChange={e => updateIndSetting(key, { [field]: e.target.value })}
                    className="w-8 h-5 bg-transparent border border-white/10 rounded cursor-pointer"
                  />
                </label>
              )
              return (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setSettingsKey(null)} />
                  <div className="absolute left-0 top-full mt-1 z-40 w-60 p-3 rounded-md border border-white/15 bg-slate-900/95 backdrop-blur shadow-xl">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-semibold text-white">{indLabel} settings</span>
                      <button onClick={() => setSettingsKey(null)} className="text-gray-400 hover:text-white text-xs">✕</button>
                    </div>
                    <div className="flex flex-col gap-1.5 text-[11px]">
                      <label className="flex items-center justify-between gap-2">
                        <span className="text-gray-400">Show on chart</span>
                        <input type="checkbox" checked={c.visible !== false} onChange={e => updateIndSetting(key, { visible: e.target.checked })} className="accent-blue-500" />
                      </label>
                      {def.period !== undefined && numField('period', labels.period || 'Length')}
                      {def.period2 !== undefined && numField('period2', labels.period2 || 'Length 2')}
                      {def.period3 !== undefined && numField('period3', labels.period3 || 'Length 3')}
                      {def.mult !== undefined && numField('mult', labels.mult || 'Multiplier', 0.1, 0.1)}
                      {colorField('color', def.color2 !== undefined ? 'Color 1' : 'Color')}
                      {def.color2 !== undefined && colorField('color2', 'Color 2')}
                      {def.color3 !== undefined && colorField('color3', 'Color 3')}
                      {def.ob !== undefined && numField('ob', 'Overbought', 1, 0)}
                      {def.os !== undefined && numField('os', 'Oversold', 1, 0)}
                      <label className="flex items-center justify-between gap-2">
                        <span className="text-gray-400">Line width</span>
                        <select value={c.width} onChange={e => updateIndSetting(key, { width: Number(e.target.value) as 1 | 2 | 3 | 4 })} className="bg-white/5 border border-white/10 rounded px-1.5 py-0.5 text-white focus:outline-none focus:border-blue-500">
                          {[1, 2, 3, 4].map(w => <option key={w} value={w} className="bg-slate-800">{w}px</option>)}
                        </select>
                      </label>
                      <label className="flex items-center justify-between gap-2">
                        <span className="text-gray-400">Line style</span>
                        <select value={c.style} onChange={e => updateIndSetting(key, { style: Number(e.target.value) as LineStyle })} className="bg-white/5 border border-white/10 rounded px-1.5 py-0.5 text-white focus:outline-none focus:border-blue-500">
                          <option value={LineStyle.Solid} className="bg-slate-800">Solid</option>
                          <option value={LineStyle.Dashed} className="bg-slate-800">Dashed</option>
                          <option value={LineStyle.Dotted} className="bg-slate-800">Dotted</option>
                        </select>
                      </label>
                    </div>
                    <button
                      onClick={() => resetIndSetting(key)}
                      className="mt-2 w-full px-2 py-1 text-[10px] rounded border border-white/10 text-gray-300 hover:text-white hover:border-white/30"
                    >
                      Reset to default
                    </button>
                  </div>
                </>
              )
            })()}
          </div>
          {indicators.size > 0 && (
            <button
              onClick={() => setIndicators(new Set())}
              className="ml-auto px-2 py-1 text-[10px] rounded border border-white/10 text-gray-400 hover:text-red-300 hover:border-red-400/40"
            >
              Clear indicators
            </button>
          )}
        </div>
        {/* Active indicator legend — click any chip to remove that indicator */}
        {indicators.size > 0 && (() => {
          const LEGEND: { key: IndicatorKey; label: string; cls: string }[] = [
            { key: 'sma20', label: 'SMA 20', cls: 'text-amber-400' },
            { key: 'sma50', label: 'SMA 50', cls: 'text-purple-400' },
            { key: 'sma100', label: 'SMA 100', cls: 'text-cyan-400' },
            { key: 'sma200', label: 'SMA 200', cls: 'text-red-400' },
            { key: 'ema9', label: 'EMA 9', cls: 'text-emerald-400' },
            { key: 'ema20', label: 'EMA 20', cls: 'text-cyan-400' },
            { key: 'ema50', label: 'EMA 50', cls: 'text-pink-400' },
            { key: 'ema200', label: 'EMA 200', cls: 'text-orange-400' },
            { key: 'ichimoku', label: 'Ichimoku', cls: 'text-blue-400' },
            { key: 'bb', label: 'BB(20,2)', cls: 'text-purple-400/70' },
            { key: 'keltner', label: 'Keltner', cls: 'text-cyan-300' },
            { key: 'donchian', label: 'Donchian', cls: 'text-amber-300' },
            { key: 'vwap', label: 'VWAP', cls: 'text-pink-400' },
            { key: 'vpvr', label: 'VPVR', cls: 'text-violet-400' },
            { key: 'vpfr', label: 'VPFR', cls: 'text-sky-400' },
            { key: 'svp', label: 'SVP', cls: 'text-amber-400' },
            { key: 'obv', label: 'OBV', cls: 'text-cyan-400' },
            { key: 'rsi', label: 'RSI', cls: 'text-purple-400' },
            { key: 'macd', label: 'MACD', cls: 'text-blue-400' },
            { key: 'stochastic', label: 'Stoch', cls: 'text-cyan-400' },
            { key: 'cci', label: 'CCI', cls: 'text-teal-400' },
            { key: 'williamsR', label: 'W%R', cls: 'text-rose-400' },
            { key: 'mom', label: 'Mom', cls: 'text-violet-400' },
            { key: 'atr', label: 'ATR', cls: 'text-orange-400' },
            { key: 'pivots', label: 'Pivots', cls: 'text-gray-400' },
          ]
          return (
            <div className="hidden sm:flex items-center gap-2 text-[9px] flex-wrap">
              {LEGEND.filter(l => indicators.has(l.key)).map(l => (
                <button
                  key={l.key}
                  onClick={() => toggleIndicator(l.key)}
                  className={`group inline-flex items-center gap-1 ${l.cls} hover:opacity-100 opacity-90`}
                  title="Click to remove"
                >
                  <span>● {l.label}</span>
                  <span className="text-gray-500 group-hover:text-red-300">✕</span>
                </button>
              ))}
            </div>
          )
        })()}
      </div>

      {/* ===== CROSSHAIR TOOLTIP (always rendered, fixed height to prevent layout shift) ===== */}
      <div
        className="flex items-center gap-2.5 sm:gap-4 px-3 text-[10px] bg-slate-800/20 border-b border-white/5 tabular-nums whitespace-nowrap overflow-hidden"
        style={{ height: 22, visibility: crosshairData ? 'visible' : 'hidden' }}
      >
        {crosshairData && (
          <>
            <span className="text-gray-500">{crosshairData.time}</span>
            <span className="text-gray-400">O <span className="text-white">{crosshairData.o.toFixed(2)}</span></span>
            <span className="text-gray-400">H <span className="text-emerald-400">{crosshairData.h.toFixed(2)}</span></span>
            <span className="text-gray-400">L <span className="text-red-400">{crosshairData.l.toFixed(2)}</span></span>
            <span className="text-gray-400">C <span className={crosshairData.c >= crosshairData.o ? 'text-emerald-400' : 'text-red-400'}>{crosshairData.c.toFixed(2)}</span></span>
            {crosshairData.chg != null && crosshairData.chgPct != null && (
              <span className={crosshairData.chg >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {crosshairData.chg >= 0 ? '+' : ''}{crosshairData.chg.toFixed(2)} ({crosshairData.chgPct >= 0 ? '+' : ''}{crosshairData.chgPct.toFixed(2)}%)
              </span>
            )}
            {crosshairData.v > 0 && (
              <span className="hidden sm:inline text-gray-400">Vol <span className="text-white">{fmtVolume(crosshairData.v)}</span></span>
            )}
          </>
        )}
      </div>

      {/* ===== CHART AREA: drawing rail + chart ===== */}
      <div className="flex flex-1 min-h-0">
      {rootTier >= 1 && (
        <ChartToolRail
          activeTool={activeTool}
          onSelect={setActiveTool}
          magnet={magnet} onMagnet={() => setMagnet(!magnet)}
          stay={stayInTool} onStay={() => setStayInTool(!stayInTool)}
          locked={lockAll} onLock={() => setLockAll(!lockAll)}
          hidden={hideAll} onHide={toggleHideAll}
          onClear={clearDrawings}
          canUndo={canUndo} canRedo={canRedo} onUndo={undoDrawing} onRedo={redoDrawing}
          objects={railObjects}
          selectedId={selectedDrawingId}
          onObject={onRailObject}
        />
      )}
      <div style={{ position: 'relative' }} className="group flex-1 min-w-0 min-h-0 [&_a[href*='tradingview']]:!hidden">
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-900/70">
            <div className="flex items-center gap-2 text-sm text-gray-400">
              <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"/></svg>
              Loading {symbol}…
            </div>
          </div>
        )}
        {error && !loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-900/70">
            <div className="text-center">
              <p className="text-red-400 text-sm mb-2">{error}</p>
              <button onClick={fetchData} className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700">Retry</button>
            </div>
          </div>
        )}
        <div ref={chartContainerRef} className="[&>a]:!hidden [&_a[target='_blank']]:!hidden" style={{ width: '100%', height: '100%', touchAction: 'none', overscrollBehavior: 'contain' }} />
        {/* TradingView-style legend inside the chart: symbol · range + last price/change (+ pre/after badge) */}
        {!loading && !error && (
          <div className="absolute top-1.5 left-2 z-10 pointer-events-none select-none">
            <div className="flex items-center gap-1.5 text-[11px] sm:text-xs leading-tight">
              <span className="font-bold text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">{macroMeta ? macroMeta.code : symbol}</span>
              {macroMeta && <span className="text-gray-300 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">{macroMeta.name}</span>}
              {macroMeta && <span className="px-1 rounded bg-white/10 text-[9px] uppercase tracking-wide text-gray-300">{macroMeta.source}</span>}
              <span className="text-gray-400 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">· {rangeKey}</span>
            </div>
            {lastPrice && (
              <div className="flex items-center gap-1.5 leading-tight">
                <span className="text-sm sm:text-base font-bold text-white tabular-nums [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">{isMacro ? fmtMacro(lastPrice.price) : `$${lastPrice.price.toFixed(2)}`}</span>
                <span className={`text-[11px] sm:text-xs font-semibold tabular-nums ${pctColor} [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]`}>
                  {lastPrice.change >= 0 ? '+' : ''}{isMacro ? fmtMacro(lastPrice.change) : lastPrice.change.toFixed(2)}{isMacro ? ' vs prev' : ` (${lastPrice.changePct >= 0 ? '+' : ''}${lastPrice.changePct.toFixed(2)}%)`}
                </span>
              </div>
            )}
            {extSession && (
              <div className="mt-0.5 inline-flex items-center gap-1">
                <span className={`px-1.5 py-px rounded text-[10px] font-bold ${extSession.label === 'Pre' ? 'bg-amber-500 text-black' : 'bg-purple-500 text-white'}`}>{extSession.label}</span>
                <span className="text-[11px] font-semibold text-amber-200 tabular-nums [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
                  ${extSession.price.toFixed(2)}{extSession.pct != null ? ` (${extSession.pct >= 0 ? '+' : ''}${extSession.pct.toFixed(2)}%)` : ''}
                </span>
              </div>
            )}
          </div>
        )}
        <canvas
          ref={overlayCanvasRef}
          className="absolute inset-0"
          style={{ pointerEvents: 'none', zIndex: 5 }}
        />
        <div ref={tooltipRef} />
        {triggeredAlert && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/50 text-amber-100 text-xs font-semibold shadow-lg">
            ⏰ {symbol} reached {triggeredAlert.price}
            <button onClick={() => setTriggeredAlert(null)} className="text-amber-300 hover:text-white">✕</button>
          </div>
        )}
        {lockNotice && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900/95 border border-amber-500/50 text-xs font-semibold shadow-lg">
            <span className="text-amber-300">🔒 {lockNotice} is a Premium indicator</span>
            <a href="/pricing" className="px-2 py-0.5 rounded bg-gradient-to-r from-blue-600 to-cyan-500 text-white text-[11px] font-bold">Upgrade</a>
            <button onClick={() => setLockNotice(null)} className="text-gray-400 hover:text-white">✕</button>
          </div>
        )}
        {/* E/D badge details popup (earnings / dividends) */}
        {badgePopup && (
          <div
            className="absolute z-30 rounded-lg border bg-slate-900/97 shadow-xl p-2.5 min-w-[190px]"
            style={{
              left: Math.max(6, Math.min(badgePopup.x - 95, (chartContainerRef.current?.clientWidth ?? 300) - 200)),
              top: Math.max(6, badgePopup.y - 118),
              borderColor: `${badgePopup.color}66`,
            }}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-[11px] font-bold" style={{ color: badgePopup.color }}>{badgePopup.title}</span>
              <button onClick={() => setBadgePopup(null)} className="text-gray-500 hover:text-white text-[11px]" title="Close">✕</button>
            </div>
            {badgePopup.lines.map((l, i) => (
              <div key={i} className="text-[11px] text-gray-200 leading-relaxed">{l}</div>
            ))}
          </div>
        )}
        {activeTool === 'alert' && (
          <div className="absolute top-14 left-2 z-10 flex items-center gap-2 px-2 py-1 rounded bg-slate-900/90 border border-amber-500/50 text-[10px] text-amber-200">
            <span className="font-semibold uppercase tracking-wider">Alert</span>
            <span className="text-gray-400">click on the chart at the target price</span>
            <button onClick={() => setActiveTool('cursor')} className="text-gray-400 hover:text-white">✕</button>
          </div>
        )}
        {activeTool !== 'cursor' && activeTool !== 'crosshair' && activeTool !== 'alert' && (
          <div className="absolute top-14 left-2 z-10 flex items-center gap-2 px-2 py-1 rounded bg-slate-900/90 border border-blue-500/40 text-[10px] text-blue-200">
            <span className="font-semibold uppercase tracking-wider">{TOOL_META[activeTool].label}</span>
            <span className="text-gray-400">{toolHint(activeTool, pendingPts.length)}</span>
            <button onClick={() => { setPendingPts([]); setActiveTool('cursor') }} className="text-gray-400 hover:text-white">✕</button>
          </div>
        )}
        {drawings.length > 0 && hideAll && (
          <button
            onClick={toggleHideAll}
            className="absolute top-2 right-2 z-10 px-2 py-1 text-[10px] rounded bg-slate-900/90 border border-blue-400/40 text-blue-200 hover:text-white"
            title="Show the drawings again"
          >
            {drawings.length} {drawings.length === 1 ? 'drawing' : 'drawings'} hidden · show
          </button>
        )}
        {drawings.length > 0 && !hideAll && rootTier < 1 && (
          <div className="absolute top-2 right-2 z-10 flex gap-1">
            <button onClick={undoDrawing} className="px-2 py-1 text-[10px] rounded bg-slate-900/90 border border-white/15 text-gray-300 hover:text-white" title="Undo last drawing">↶ Undo</button>
            <button onClick={clearDrawings} className="px-2 py-1 text-[10px] rounded bg-slate-900/90 border border-red-400/40 text-red-300 hover:text-red-200" title="Clear all drawings">Clear</button>
          </div>
        )}

        {/* Inline text-note editor — type directly on the chart where you clicked */}
        {textDraft && (
          <div
            className="absolute z-30 flex items-center gap-1 p-1 rounded-lg bg-slate-900/95 border border-amber-400/50 shadow-xl backdrop-blur"
            style={{ left: textDraft.x, top: textDraft.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              autoFocus
              value={textDraftVal}
              onChange={(e) => setTextDraftVal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); commitTextDraft() }
                else if (e.key === 'Escape') { setTextDraft(null); setTextDraftVal('') }
              }}
              placeholder="Scrivi nota…"
              maxLength={120}
              className="w-40 sm:w-52 px-2 py-1.5 text-xs rounded bg-white/5 text-white placeholder-gray-500 outline-none border border-white/10 focus:border-amber-400/60"
            />
            <button
              onClick={commitTextDraft}
              className="px-2 py-1.5 rounded text-xs font-bold bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30"
              title="Save note (Enter)"
            >
              ✓
            </button>
            <button
              onClick={() => { setTextDraft(null); setTextDraftVal('') }}
              className="px-2 py-1.5 rounded text-xs text-gray-400 hover:text-white hover:bg-white/10"
              title="Cancel (Esc)"
            >
              ✕
            </button>
          </div>
        )}

        {/* Selected-drawing edit menu: colour, thickness, line style, lock, duplicate, delete */}
        {drawMenu && (() => {
          const sel = drawings.find(d => d.id === drawMenu.id)
          if (!sel) return null
          const chip = 'px-1.5 py-1 rounded border text-[10px]'
          const chipOn = 'border-blue-400 bg-blue-500/20 text-white'
          const chipOff = 'border-white/15 text-gray-300 hover:bg-white/10'
          return (
            <div
              className="absolute z-30 rounded-lg bg-slate-900/95 border border-white/15 shadow-xl p-2 backdrop-blur"
              style={{
                left: drawMenu.x,
                top: drawMenu.y,
                transform: `translate(${drawMenu.flipX ? '-100%' : '8px'}, ${drawMenu.flipY ? '-100%' : '8px'})`,
              }}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-[10px] uppercase tracking-wider text-gray-400">{TOOL_META[sel.tool]?.label || sel.tool}</span>
                <button onClick={() => { setDrawMenu(null); setSelectedDrawingId(null) }} className="text-gray-400 hover:text-white text-[11px] leading-none">✕</button>
              </div>
              <div className="flex items-center gap-1 mb-2">
                {DRAW_COLORS.map(c => (
                  <button
                    key={c}
                    onClick={() => updateSelectedColor(c)}
                    className={`w-4 h-4 rounded-full border ${sel.color === c ? 'border-white ring-1 ring-white' : 'border-white/20'}`}
                    style={{ backgroundColor: c }}
                    title={c}
                  />
                ))}
              </div>
              {(sel.tool === 'text' || sel.tool === 'callout') && (
                <button
                  onClick={() => {
                    // The editor opens where the note's label sits.
                    const anchor = sel.pts[sel.pts.length - 1]
                    const xy = ptToXY(anchor)
                    const cw = chartContainerRef.current?.clientWidth ?? 0
                    const chH = chartContainerRef.current?.clientHeight ?? 0
                    setTextDraftVal(sel.text || '')
                    setTextDraft({
                      x: Math.max(4, Math.min(xy?.x ?? drawMenu.x, cw - 220)),
                      y: Math.max(4, Math.min(xy?.y ?? drawMenu.y, chH - 40)),
                      pt: anchor,
                      editId: sel.id,
                    })
                    setDrawMenu(null)
                    setSelectedDrawingId(null)
                  }}
                  className="w-full mb-2 px-2 py-1 rounded text-[10px] bg-amber-500/15 border border-amber-400/40 text-amber-200 hover:bg-amber-500/25 text-left"
                >
                  ✏ Edit text
                </button>
              )}
              <div className="flex items-center gap-1 mb-2">
                {DRAW_WIDTHS.map(w => (
                  <button
                    key={w}
                    onClick={() => updateSelectedWidth(w)}
                    className={`${chip} ${(sel.width || 1.5) === w ? chipOn : chipOff}`}
                    title={`Thickness ${w}`}
                  >
                    <span className="block bg-current rounded-full" style={{ width: 14, height: w }} />
                  </button>
                ))}
                <span className="w-px h-4 bg-white/10 mx-0.5" />
                {(['solid', 'dashed', 'dotted'] as const).map(st => (
                  <button
                    key={st}
                    onClick={() => patchDrawing(sel.id, { style: st })}
                    className={`${chip} ${(sel.style || 'solid') === st ? chipOn : chipOff}`}
                    title={`${st[0].toUpperCase()}${st.slice(1)} line`}
                  >
                    <svg width="16" height="6" viewBox="0 0 16 6" aria-hidden="true">
                      <line x1="0" y1="3" x2="16" y2="3" stroke="currentColor" strokeWidth="1.6" strokeDasharray={st === 'dashed' ? '5 3' : st === 'dotted' ? '1.5 3' : undefined} />
                    </svg>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => patchDrawing(sel.id, { locked: !sel.locked })}
                  className={`${chip} ${sel.locked ? chipOn : chipOff}`}
                  title={sel.locked ? 'Unlock: allow moving' : 'Lock in place'}
                >
                  <ToolIcon name={sel.locked ? 'lock' : 'unlock'} className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => cloneDrawing(sel)} className={`${chip} ${chipOff}`} title="Duplicate (Ctrl+C, Ctrl+V)">
                  <ToolIcon name="copy" className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={deleteSelected}
                  className="ml-auto px-2 py-1 rounded text-[10px] bg-red-500/15 border border-red-400/40 text-red-300 hover:bg-red-500/25"
                  title="Delete drawing (Del)"
                >
                  🗑 Delete
                </button>
              </div>
            </div>
          )
        })()}

        {/* Right-click menu on empty chart space */}
        {ctxMenu && (() => {
          const price = ctxMenu.price
          const label = price != null ? fmtDrawPrice(price) : ''
          const item = 'w-full flex items-center justify-between gap-3 px-2 py-1.5 rounded text-left hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent'
          const hintCls = 'text-[9px] text-gray-500 tabular-nums'
          const close = () => setCtxMenu(null)
          const tick = (isOn: boolean) => <span className={isOn ? 'text-blue-300' : 'text-transparent'}>✓</span>
          const pasted = drawingClipboard
          return (
            <>
              <div className="fixed inset-0 z-20" onClick={close} onContextMenu={(e) => { e.preventDefault(); close() }} />
              <div
                className="absolute z-30 w-56 rounded-lg bg-slate-900/95 border border-white/15 shadow-xl p-1 backdrop-blur text-[11px] text-gray-200"
                style={{
                  left: ctxMenu.x,
                  top: ctxMenu.y,
                  transform: `translate(${ctxMenu.flipX ? '-100%' : '4px'}, ${ctxMenu.flipY ? '-100%' : '4px'})`,
                }}
                onContextMenu={(e) => e.preventDefault()}
              >
                <button className={item} onClick={() => { resetChartView(); autoFitPrice(); close() }}>
                  <span>Reset chart view</span><span className={hintCls}>Alt+R</span>
                </button>
                {price != null && (
                  <>
                    <button className={item} onClick={() => { addAlert(Math.round(price * 100) / 100); close() }}>
                      <span>Add alert at {label}</span>
                    </button>
                    {ctxMenu.pt && (
                      <button
                        className={item}
                        onClick={() => {
                          const pt = ctxMenu.pt
                          if (pt) setDrawings(list => [...list, { id: Date.now(), tool: 'horizontal' as DrawingTool, pts: [pt], color: drawDefaults.color }])
                          close()
                        }}
                      >
                        <span>Horizontal line at {label}</span>
                      </button>
                    )}
                    <button className={item} onClick={() => { void navigator.clipboard?.writeText(label.replace(/,/g, '')); close() }}>
                      <span>Copy price {label}</span>
                    </button>
                  </>
                )}
                {pasted && (
                  <button className={item} onClick={() => { cloneDrawing(pasted); close() }}>
                    <span>Paste drawing</span><span className={hintCls}>Ctrl+V</span>
                  </button>
                )}
                <div className="my-1 border-t border-white/10" />
                <button className={item} onClick={() => { setScaleMode(scaleMode === 'percent' ? 'normal' : 'percent'); close() }}>
                  <span>{tick(scaleMode === 'percent')} Percent scale</span><span className={hintCls}>Alt+P</span>
                </button>
                <button className={item} onClick={() => { setScaleMode(scaleMode === 'log' ? 'normal' : 'log'); close() }}>
                  <span>{tick(scaleMode === 'log')} Logarithmic scale</span><span className={hintCls}>Alt+L</span>
                </button>
                <button className={item} onClick={() => { setScaleInvert(!scaleInvert); close() }}>
                  <span>{tick(scaleInvert)} Invert scale</span><span className={hintCls}>Alt+I</span>
                </button>
                <div className="my-1 border-t border-white/10" />
                <button className={item} onClick={() => { setLockAll(!lockAll); close() }}>
                  <span>{tick(lockAll)} Lock all drawings</span>
                </button>
                <button className={item} onClick={() => { toggleHideAll(); close() }}>
                  <span>{tick(hideAll)} Hide all drawings</span>
                </button>
                <button className={`${item} text-rose-300`} disabled={drawings.length === 0} onClick={() => { clearDrawings(); close() }}>
                  <span>Remove all drawings{drawings.length ? ` (${drawings.length})` : ''}</span>
                </button>
              </div>
            </>
          )
        })()}

        {/* Chart navigation — appears on hover, kept translucent so the time axis stays readable */}
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-1.5 py-1 rounded-lg bg-slate-900/25 border border-white/5 hover:bg-slate-900/80 hover:border-white/15 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-all duration-150">
          <button onClick={() => scrollChart(-1)} title="Scroll left" className="p-1.5 rounded hover:bg-white/10 text-gray-300 hover:text-white">
            <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12.5 5l-5 5 5 5"/></svg>
          </button>
          <button onClick={() => zoomChart(0.7)} title="Zoom in" className="p-1.5 rounded hover:bg-white/10 text-gray-300 hover:text-white">
            <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="9" r="6"/><path d="M13.5 13.5l3 3M6.5 9h5M9 6.5v5"/></svg>
          </button>
          <button onClick={() => zoomChart(1.4)} title="Zoom out" className="p-1.5 rounded hover:bg-white/10 text-gray-300 hover:text-white">
            <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="9" r="6"/><path d="M13.5 13.5l3 3M6.5 9h5"/></svg>
          </button>
          <button onClick={resetChartView} title="Reset chart view" className="p-1.5 rounded hover:bg-white/10 text-gray-300 hover:text-white">
            <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8a6.5 6.5 0 1 1-.5 2.5"/><path d="M3 5v3h3"/></svg>
          </button>
          <button onClick={() => scrollChart(1)} title="Scroll right" className="p-1.5 rounded hover:bg-white/10 text-gray-300 hover:text-white">
            <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7.5 5l5 5-5 5"/></svg>
          </button>
        </div>
      </div>
      </div>

      {/* ===== BOTTOM BAR: quick ranges · go to date · clock · price-axis modes ===== */}
      <div className="relative flex items-center gap-2 px-2 sm:px-3 py-1 bg-slate-800/30 border-t border-white/10 text-[10px] text-gray-500">
        {bottomSlot}
        {rootTier >= 3 && (
          <div className="flex items-center gap-0.5 shrink-0">
            {QUICK_RANGES.map(k => (
              <button
                key={k}
                onClick={() => setRangeKey(k)}
                className={`px-1.5 py-0.5 rounded font-semibold transition-colors ${rangeKey === k ? 'bg-blue-500/20 text-blue-200' : 'text-gray-400 hover:text-white hover:bg-white/5'}`}
              >
                {k}
              </button>
            ))}
          </div>
        )}
        {rootTier >= 1 && (
          <div className="relative shrink-0">
            <button
              onClick={() => { setGotoMsg(''); setGotoOpen(o => !o) }}
              className={`flex items-center justify-center w-6 h-5 rounded transition-colors ${gotoOpen ? 'bg-blue-500/20 text-blue-200' : 'text-gray-400 hover:text-white hover:bg-white/5'}`}
              title="Go to date (Alt+G)"
              aria-label="Go to date"
            >
              <ToolIcon name="calendar" className="w-3.5 h-3.5" />
            </button>
            {gotoOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setGotoOpen(false)} />
                <form
                  className="absolute bottom-full left-0 mb-1.5 z-30 w-60 p-2 rounded-md border border-white/15 bg-slate-900/95 shadow-xl backdrop-blur"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const msg = goToDate(gotoVal)
                    setGotoMsg(msg)
                    if (!msg) setGotoOpen(false)
                  }}
                >
                  <div className="text-[9px] uppercase tracking-wider text-gray-500 mb-1">Go to date</div>
                  <div className="flex items-center gap-1">
                    <input
                      type="date"
                      autoFocus
                      value={gotoVal}
                      onChange={(e) => setGotoVal(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Escape') setGotoOpen(false) }}
                      className="flex-1 min-w-0 px-2 py-1 rounded bg-white/5 border border-white/10 text-[11px] text-white outline-none focus:border-blue-400/60 [color-scheme:dark]"
                    />
                    <button type="submit" className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold">Go</button>
                  </div>
                  {gotoMsg && <p className="mt-1.5 text-[10px] leading-snug text-amber-300">{gotoMsg}</p>}
                </form>
              </>
            )}
          </div>
        )}
        <span className="truncate min-w-0">{macroMeta ? `${macroMeta.code} · ${macroMeta.source} · ${isMacro ? 'macro' : currentRange.interval}` : `${symbol} · ${currentRange.interval}`}</span>
        <div className="ml-auto flex items-center gap-2 shrink-0">
          {rootTier >= 2 && (
            <ChartClock lastBarTime={bars.length ? bars[bars.length - 1].time : null} intervalSec={INTERVAL_SECONDS[currentRange.interval] || 0} />
          )}
          <div className="flex items-center rounded border border-white/10 overflow-hidden">
            <button
              onClick={() => setScaleMode(scaleMode === 'percent' ? 'normal' : 'percent')}
              className={`px-1.5 py-0.5 font-semibold transition-colors ${scaleMode === 'percent' ? 'bg-blue-500/25 text-blue-200' : 'text-gray-400 hover:text-white hover:bg-white/5'}`}
              title="Percent scale: change from the first visible bar (Alt+P)"
              aria-pressed={scaleMode === 'percent'}
            >
              %
            </button>
            <button
              onClick={() => setScaleMode(scaleMode === 'log' ? 'normal' : 'log')}
              className={`px-1.5 py-0.5 font-semibold border-l border-white/10 transition-colors ${scaleMode === 'log' ? 'bg-blue-500/25 text-blue-200' : 'text-gray-400 hover:text-white hover:bg-white/5'}`}
              title="Logarithmic scale (Alt+L)"
              aria-pressed={scaleMode === 'log'}
            >
              log
            </button>
            <button
              onClick={autoFitPrice}
              className="px-1.5 py-0.5 font-semibold border-l border-white/10 text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
              title="Fit the price axis to the visible bars"
            >
              auto
            </button>
          </div>
          <span className="flex items-center gap-1.5 select-none">
            <img src="/logo-econopulse-wave.svg" alt="" width={14} height={14} className="shrink-0" />
            <span className="font-extrabold tracking-wide bg-gradient-to-r from-cyan-300 via-sky-500 to-blue-600 bg-clip-text text-transparent">ECONOPULSE.AI</span>
          </span>
        </div>
      </div>
    </div>
  )
}
