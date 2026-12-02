// Multi-horizon performance (1D … 1Y) from a series of daily closes.

export interface PerfHorizons {
  last: number;
  /** Epoch seconds of the latest bar. */
  asOf: number;
  d1: number | null;
  w1: number | null;
  m1: number | null;
  m3: number | null;
  ytd: number | null;
  y1: number | null;
}

const DAY = 86_400;

export function computeHorizons(timestamps: number[], closes: Array<number | null>): PerfHorizons | null {
  const ts: number[] = [];
  const cl: number[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const c = closes[i];
    if (typeof c === 'number' && isFinite(c) && c > 0 && isFinite(timestamps[i])) { ts.push(timestamps[i]); cl.push(c); }
  }
  const n = cl.length;
  if (n < 2) return null;
  const last = cl[n - 1];
  const lastTs = ts[n - 1];
  const pct = (ref: number | null) => (ref != null && ref > 0 ? +(((last - ref) / ref) * 100).toFixed(2) : null);
  // Latest close at or before the cutoff. `slackDays` lets the very first bar
  // stand in when the cutoff lands just before the start of the series.
  const refAt = (cutoff: number, slackDays = 0): number | null => {
    let ref: number | null = null;
    for (let i = 0; i < n - 1; i++) { if (ts[i] <= cutoff) ref = cl[i]; else break; }
    if (ref == null && ts[0] - cutoff <= slackDays * DAY) ref = cl[0];
    return ref;
  };
  const d = new Date(lastTs * 1000);
  const monthsAgo = (m: number) => {
    const x = new Date(d.getTime());
    x.setUTCMonth(x.getUTCMonth() - m);
    return Math.floor(x.getTime() / 1000);
  };
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1) / 1000;
  return {
    last,
    asOf: lastTs,
    d1: pct(cl[n - 2]),
    w1: pct(refAt(lastTs - 7 * DAY)),
    m1: pct(refAt(monthsAgo(1))),
    m3: pct(refAt(monthsAgo(3))),
    // Year-to-date is measured from the final close of the previous year.
    ytd: pct(refAt(yearStart - 1)),
    y1: pct(refAt(monthsAgo(12), 6)),
  };
}
