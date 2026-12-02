// Maps chart drawings between time and horizontal scale position.
//
// A drawing anchor is stored as an instant. To paint it on whatever bars are
// loaded (5-minute, daily, weekly…) the instant has to become a fractional
// "logical" position on the chart's time scale, and back again when the user
// places or drags an anchor. Both directions live here so they stay exact
// inverses of each other: an anchor never drifts when bars reload, and it lands
// on the same candle after a timeframe switch.

export interface TimeIndex {
  /** Fractional scale position of an instant (epoch seconds). */
  timeToLogical(t: number): number | null
  /** Instant for a fractional scale position. */
  logicalToTime(l: number): number | null
  /** Nearest bar centre (or whole bar slot beyond the loaded range). */
  snapLogical(l: number): number
  /** Index of the bar centred on a scale position, or null when none is. */
  barIndexAt(l: number): number | null
}

const DAY = 86_400
const WEEK = 7 * DAY

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Calendar seconds per bar once nights, weekends and holidays are counted.
 * Used to place anchors that fall outside the loaded bars: a point six months
 * back on a 5-minute chart must be as many *trading* bars away as it would be
 * if that history were loaded, not six months of round-the-clock bars.
 */
export function calendarSecondsPerBar(times: number[], step: number): number {
  const n = times.length
  if (n < 2) return step || DAY
  const span = times[n - 1] - times[0]
  const tradesSaturday = times.some((t) => new Date(t * 1000).getUTCDay() === 6)
  if (step >= DAY * 0.9) {
    // Weekly / monthly bars are regular; a long daily series averages its own gaps.
    if (step > DAY * 1.5 || span >= 20 * DAY) return span / (n - 1)
    return tradesSaturday ? step : (step * 7) / 5
  }
  // Intraday: bars in a full session, spread over the trading week.
  const perDay = new Map<number, number>()
  for (const t of times) { const d = Math.floor(t / DAY); perDay.set(d, (perDay.get(d) || 0) + 1) }
  const counts = Array.from(perDay.values())
  const barsPerDay = counts.length >= 3 ? median(counts.slice(1, -1)) : Math.max(...counts)
  const daysPerWeek = tradesSaturday ? 7 : 5
  return Math.max(step, (DAY * 7) / (barsPerDay * daysPerWeek))
}

/**
 * @param times     Bar open times in epoch seconds, ascending.
 * @param logicalOf Scale position of bar `i`. Defaults to `i`; pass the chart's
 *                  own lookup when other series add points to the time scale.
 */
export function createTimeIndex(times: number[], logicalOf?: (i: number) => number | null): TimeIndex {
  const n = times.length
  if (!n) {
    return { timeToLogical: () => null, logicalToTime: () => null, snapLogical: (l) => Math.round(l), barIndexAt: () => null }
  }

  const L: number[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const v = logicalOf ? logicalOf(i) : i
    // Positions must stay strictly increasing for the searches below.
    L[i] = v != null && isFinite(v) && (i === 0 || v > L[i - 1]) ? v : i === 0 ? 0 : L[i - 1] + 1
  }

  const gaps: number[] = []
  for (let i = 1; i < n; i++) gaps.push(times[i] - times[i - 1])
  const step = gaps.length ? Math.max(1, median(gaps)) : DAY
  // A bar lasts one step at most: the night/weekend after it belongs to no bar,
  // so an instant inside that gap resolves to the next bar.
  const duration = (i: number): number => (i < n - 1 ? Math.min(times[i + 1] - times[i], step) : step)
  const outside = calendarSecondsPerBar(times, step)

  // Bars that do not exist yet (the blank area right of the last candle) are
  // projected by repeating a recent week of bar times: sessions, overnight
  // breaks and weekends then fall where the market will actually trade, so an
  // anchor placed three candles ahead is still three candles ahead once those
  // candles print. The fullest of the last four weeks is the template, which
  // keeps a holiday-shortened week from being repeated forever.
  // `slots[j]` = seconds after the last bar (plus whole weeks) of future bar j.
  const last = times[n - 1]
  let slots: number[] = []
  if (step < 6 * DAY) {
    for (let k = 1; k <= 4; k++) {
      const from = last - k * WEEK
      if (times[0] > from) break
      const week: number[] = []
      for (let i = n - 1; i >= 0 && times[i] > from; i--) {
        if (times[i] <= from + WEEK) week.push(times[i] - from)
      }
      if (week.length > slots.length) slots = week.reverse()
    }
  }
  const P = slots.length
  // Future bar g (1-based; 0 is the last real bar) → its projected open time.
  const slotTime = (g: number): number => {
    if (g <= 0) return last
    const w = Math.floor((g - 1) / P)
    return last + w * WEEK + slots[g - 1 - w * P]
  }

  const futureToLogical = (t: number): number => {
    if (!P) return L[n - 1] + (t - last) / outside
    const d = t - last
    const w = Math.floor(d / WEEK)
    const rem = d - w * WEEK
    // Number of this week's slots that have already opened at `rem`.
    let lo = 0, hi = P
    while (lo < hi) { const mid = (lo + hi) >> 1; if (slots[mid] <= rem) lo = mid + 1; else hi = mid }
    const g = w * P + lo
    const base = slotTime(g)
    return L[n - 1] + g + Math.min(1, (t - base) / Math.min(slotTime(g + 1) - base, step))
  }
  const futureToTime = (l: number): number => {
    if (!P) return last + (l - L[n - 1]) * outside
    const x = l - L[n - 1]
    const g = Math.floor(x)
    const base = slotTime(g)
    return base + (x - g) * Math.min(slotTime(g + 1) - base, step)
  }

  const timeToLogical = (t: number): number | null => {
    if (!isFinite(t)) return null
    if (t < times[0]) return L[0] - (times[0] - t) / outside
    if (t >= last) return futureToLogical(t)
    let lo = 0, hi = n - 1
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid }
    const frac = Math.min(1, (t - times[lo]) / duration(lo))
    return L[lo] + frac * (L[lo + 1] - L[lo])
  }

  const logicalToTime = (l: number): number | null => {
    if (!isFinite(l)) return null
    if (l < L[0]) return times[0] - (L[0] - l) * outside
    if (l >= L[n - 1]) return futureToTime(l)
    let lo = 0, hi = n - 1
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (L[mid] <= l) lo = mid; else hi = mid }
    const frac = (l - L[lo]) / (L[lo + 1] - L[lo])
    return times[lo] + frac * duration(lo)
  }

  const nearestBar = (l: number): number => {
    let lo = 0, hi = n - 1
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (L[mid] <= l) lo = mid; else hi = mid }
    return Math.abs(L[lo] - l) <= Math.abs(L[hi] - l) ? lo : hi
  }

  const snapLogical = (l: number): number => {
    if (l <= L[0]) return L[0] + Math.round(l - L[0])
    if (l >= L[n - 1]) return L[n - 1] + Math.round(l - L[n - 1])
    return L[nearestBar(l)]
  }

  const barIndexAt = (l: number): number | null => {
    if (l < L[0] - 0.5 || l > L[n - 1] + 0.5) return null
    const i = nearestBar(l)
    return Math.abs(L[i] - l) <= 0.5 ? i : null
  }

  return { timeToLogical, logicalToTime, snapLogical, barIndexAt }
}
