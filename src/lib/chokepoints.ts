// Ship traffic through the main maritime chokepoints, as published.
//
// Source: IMF PortWatch, "Daily Chokepoint Transit Calls": the number of ships
// crossing each passage every day, estimated from AIS position signals, from
// 1 January 2019. The feed runs a few days behind.
//
// For each passage: the average of the last seven days, the same seven days a
// year earlier, and the 2019–2022 daily average as the norm (the last four
// years before the Red Sea attacks and the Panama drought). Nothing is
// estimated here: a passage without recent data is left out.

import { unstable_cache } from 'next/cache';

export interface ChokepointTraffic {
  id: string;
  name: string;
  /** The two bodies of water the passage joins. */
  connects: string;
  lat: number;
  lon: number;
  /** Last day published for this passage. */
  asOf: string;
  /** Ships per day, average of the last seven days. */
  ships: number;
  tankers: number;
  containers: number;
  dryBulk: number;
  /** Percent change on the same seven days a year earlier. */
  yoy: number | null;
  /** Percent difference from the 2019–2022 daily average. */
  vsNorm: number | null;
  norm: number | null;
  /** Weekly averages of ships per day, oldest first (two years). */
  weekly: number[];
}

export interface Shipping {
  asOf: string;
  normPeriod: string;
  chokepoints: ChokepointTraffic[];
}

const PASSAGES: Array<{ id: string; name: string; connects: string; lat: number; lon: number }> = [
  { id: 'chokepoint6', name: 'Strait of Hormuz', connects: 'Persian Gulf – Gulf of Oman', lat: 26.57, lon: 56.25 },
  { id: 'chokepoint4', name: 'Bab el-Mandeb', connects: 'Red Sea – Gulf of Aden', lat: 12.58, lon: 43.33 },
  { id: 'chokepoint1', name: 'Suez Canal', connects: 'Mediterranean – Red Sea', lat: 30.6, lon: 32.34 },
  { id: 'chokepoint7', name: 'Cape of Good Hope', connects: 'Atlantic – Indian Ocean', lat: -34.36, lon: 18.47 },
  { id: 'chokepoint5', name: 'Strait of Malacca', connects: 'Indian Ocean – South China Sea', lat: 2.5, lon: 101.3 },
  { id: 'chokepoint2', name: 'Panama Canal', connects: 'Atlantic – Pacific', lat: 9.08, lon: -79.68 },
  { id: 'chokepoint3', name: 'Bosporus', connects: 'Black Sea – Mediterranean', lat: 41.12, lon: 29.07 },
  { id: 'chokepoint8', name: 'Strait of Gibraltar', connects: 'Atlantic – Mediterranean', lat: 35.95, lon: -5.6 },
  { id: 'chokepoint10', name: 'Øresund', connects: 'Baltic Sea – North Sea', lat: 55.75, lon: 12.7 },
  { id: 'chokepoint9', name: 'Dover Strait', connects: 'North Sea – English Channel', lat: 51.0, lon: 1.45 },
  { id: 'chokepoint11', name: 'Taiwan Strait', connects: 'East China Sea – South China Sea', lat: 24.5, lon: 119.5 },
  { id: 'chokepoint12', name: 'Korea Strait', connects: 'East China Sea – Sea of Japan', lat: 34.6, lon: 129.8 },
];

const SERVICE = 'https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Chokepoints_Data/FeatureServer/0/query';
const NORM_FROM = 2019;
const NORM_TO = 2022;
const DAY_MS = 86_400_000;
const WEEKS = 104;
const PAGE = 5000;
const MIN_PASSAGES = 6;

interface Day { date: string; total: number; tanker: number; container: number; dryBulk: number }

async function query(params: Record<string, string>): Promise<any> {
  const qs = new URLSearchParams({ f: 'json', returnGeometry: 'false', ...params });
  const res = await fetch(`${SERVICE}?${qs}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`portwatch ${res.status}`);
  const j = await res.json();
  if (j?.error) throw new Error(`portwatch ${j.error.code}`);
  return j;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x: number) => Math.round(x * 10) / 10;

/** Mean of a field over the seven days ending on `end` (inclusive); null with fewer than five days. */
function week(byDate: Map<string, Day>, end: number, field: keyof Omit<Day, 'date'>): number | null {
  const xs: number[] = [];
  for (let k = 0; k < 7; k++) {
    const d = byDate.get(iso(end - k * DAY_MS));
    if (d) xs.push(d[field]);
  }
  return xs.length >= 5 ? mean(xs) : null;
}

async function compute(): Promise<Shipping> {
  const ids = PASSAGES.map((p) => `'${p.id}'`).join(',');
  // Two years of weekly averages plus the year-ago week.
  const from = iso(Date.now() - (WEEKS * 7 + 21) * DAY_MS);

  const recent = async (): Promise<Map<string, Day[]>> => {
    const out = new Map<string, Day[]>();
    for (let offset = 0; offset < PAGE * 6; offset += PAGE) {
      const j = await query({
        where: `portid IN (${ids}) AND date >= DATE '${from}'`,
        outFields: 'date,portid,n_total,n_tanker,n_container,n_dry_bulk',
        orderByFields: 'date ASC,portid ASC',
        resultRecordCount: String(PAGE),
        resultOffset: String(offset),
      });
      for (const f of j?.features || []) {
        const a = f?.attributes;
        const date = typeof a?.date === 'string' ? a.date.slice(0, 10) : typeof a?.date === 'number' ? iso(a.date) : '';
        if (!date || !Number.isFinite(a?.n_total)) continue;
        let s = out.get(a.portid);
        if (!s) { s = []; out.set(a.portid, s); }
        s.push({ date, total: a.n_total, tanker: a.n_tanker || 0, container: a.n_container || 0, dryBulk: a.n_dry_bulk || 0 });
      }
      if (!j?.exceededTransferLimit) break;
    }
    return out;
  };

  const norms = async (): Promise<Map<string, number>> => {
    const j = await query({
      where: `portid IN (${ids}) AND year >= ${NORM_FROM} AND year <= ${NORM_TO}`,
      groupByFieldsForStatistics: 'portid',
      outStatistics: JSON.stringify([{ statisticType: 'avg', onStatisticField: 'n_total', outStatisticFieldName: 'avg_total' }]),
    });
    const out = new Map<string, number>();
    for (const f of j?.features || []) {
      const v = f?.attributes?.avg_total;
      if (Number.isFinite(v) && v > 0) out.set(f.attributes.portid, v);
    }
    return out;
  };

  const [days, norm] = await Promise.all([recent(), norms().catch(() => new Map<string, number>())]);

  const chokepoints: ChokepointTraffic[] = [];
  for (const p of PASSAGES) {
    const series = days.get(p.id);
    if (!series?.length) continue;
    const byDate = new Map(series.map((d) => [d.date, d]));
    const asOf = series[series.length - 1].date;
    const end = Date.parse(`${asOf}T00:00:00Z`);
    const ships = week(byDate, end, 'total');
    if (ships == null) continue;
    const yearAgo = week(byDate, end - 364 * DAY_MS, 'total');
    const base = norm.get(p.id) ?? null;
    const weekly: number[] = [];
    for (let w = WEEKS - 1; w >= 0; w--) {
      const v = week(byDate, end - w * 7 * DAY_MS, 'total');
      if (v != null) weekly.push(round1(v));
    }
    chokepoints.push({
      ...p,
      asOf,
      ships: round1(ships),
      tankers: round1(week(byDate, end, 'tanker') ?? 0),
      containers: round1(week(byDate, end, 'container') ?? 0),
      dryBulk: round1(week(byDate, end, 'dryBulk') ?? 0),
      yoy: yearAgo ? round1((ships / yearAgo - 1) * 100) : null,
      vsNorm: base ? round1((ships / base - 1) * 100) : null,
      norm: base ? round1(base) : null,
      weekly,
    });
  }
  if (chokepoints.length < MIN_PASSAGES) throw new Error('portwatch incomplete');

  const asOf = chokepoints.reduce((m, c) => (c.asOf > m ? c.asOf : m), '');
  return { asOf, normPeriod: `${NORM_FROM}–${NORM_TO}`, chokepoints };
}

const cached = unstable_cache(compute, ['chokepoints-v1'], { revalidate: 3 * 3600 });
let inflight: Promise<Shipping> | null = null;

export function getShipping(): Promise<Shipping> {
  if (!inflight) inflight = cached().finally(() => { inflight = null; });
  return inflight;
}
