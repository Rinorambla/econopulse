// Central bank policy rates by country, as published.
//
// Source: the BIS policy-rate dataset (WS_CBPOL, daily), which carries the
// official rate of each central bank. The euro area is read from the ECB's own
// deposit facility rate instead: the BIS series switches from the main
// refinancing rate to the deposit rate in September 2024, which draws a cut
// that never happened.
//
// A policy rate only moves on decision days, so each country is stored as its
// list of changes rather than ~10,000 identical daily rows. Nothing is
// estimated: a country that cannot be fetched is left out, and its line ends
// on its own last published observation.

import { unstable_cache } from 'next/cache';

export interface PolicyRateCountry {
  code: string;
  name: string;
  /** Short label used on the chart, e.g. "US". */
  short: string;
  bank: string;
  rateName: string;
  /** Set when the bank targets a range and the series is its midpoint. */
  band?: { from: string; half: number };
  /** Last published observation. */
  asOf: string;
  /** Rate changes, oldest first: [date, rate]. A rate holds until the next entry. */
  steps: Array<[string, number]>;
}

export interface PolicyRates {
  asOf: string;
  start: string;
  countries: PolicyRateCountry[];
}

type Meta = Omit<PolicyRateCountry, 'asOf' | 'steps'>;

// Display order: the G10 first, then the large emerging economies.
const COUNTRIES: Meta[] = [
  { code: 'US', name: 'United States', short: 'US', bank: 'Federal Reserve', rateName: 'Fed funds target range', band: { from: '2008-12-16', half: 0.125 } },
  { code: 'XM', name: 'Eurozone', short: 'EZ', bank: 'European Central Bank', rateName: 'Deposit facility rate' },
  { code: 'GB', name: 'United Kingdom', short: 'UK', bank: 'Bank of England', rateName: 'Bank Rate' },
  { code: 'CA', name: 'Canada', short: 'CA', bank: 'Bank of Canada', rateName: 'Overnight rate target' },
  { code: 'JP', name: 'Japan', short: 'JP', bank: 'Bank of Japan', rateName: 'Short-term policy rate' },
  { code: 'CH', name: 'Switzerland', short: 'CH', bank: 'Swiss National Bank', rateName: 'SNB policy rate' },
  { code: 'AU', name: 'Australia', short: 'AU', bank: 'Reserve Bank of Australia', rateName: 'Cash rate target' },
  { code: 'NZ', name: 'New Zealand', short: 'NZ', bank: 'Reserve Bank of New Zealand', rateName: 'Official Cash Rate' },
  { code: 'SE', name: 'Sweden', short: 'SE', bank: 'Sveriges Riksbank', rateName: 'Policy rate' },
  { code: 'NO', name: 'Norway', short: 'NO', bank: 'Norges Bank', rateName: 'Policy rate' },
  { code: 'CN', name: 'China', short: 'CN', bank: "People's Bank of China", rateName: 'One-year loan prime rate' },
  { code: 'IN', name: 'India', short: 'IN', bank: 'Reserve Bank of India', rateName: 'Repo rate' },
  { code: 'KR', name: 'South Korea', short: 'KR', bank: 'Bank of Korea', rateName: 'Base rate' },
  { code: 'BR', name: 'Brazil', short: 'BR', bank: 'Banco Central do Brasil', rateName: 'Selic target' },
  { code: 'MX', name: 'Mexico', short: 'MX', bank: 'Banco de México', rateName: 'Overnight interbank target' },
  { code: 'ZA', name: 'South Africa', short: 'ZA', bank: 'South African Reserve Bank', rateName: 'Repo rate' },
  { code: 'TR', name: 'Türkiye', short: 'TR', bank: 'Central Bank of the Republic of Türkiye', rateName: 'One-week repo rate' },
];

const START = '2000-01-01';
const MIN_COUNTRIES = 4;
// The BIS answers with every calendar day of every country (~200 KB each), so
// the list is split into a few parallel requests.
const BIS_CHUNK = 6;

type Daily = Array<[string, number]>; // [YYYY-MM-DD, rate], any order

/** Collapses a daily series into its changes. Exported for reuse and checks. */
export function toSteps(daily: Daily): { steps: Array<[string, number]>; asOf: string } | null {
  const rows = daily
    .filter(([d, v]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(v))
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (!rows.length) return null;
  const steps: Array<[string, number]> = [];
  for (const [d, v] of rows) {
    if (!steps.length || steps[steps.length - 1][1] !== v) steps.push([d, v]);
  }
  return { steps, asOf: rows[rows.length - 1][0] };
}

async function fetchCsv(url: string, timeoutMs: number): Promise<string[] | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'text/csv', 'User-Agent': 'Mozilla/5.0 (compatible; EconoPulse/1.0)' },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const lines = (await res.text()).split(/\r?\n/);
    return lines.length > 1 ? lines : null;
  } catch { return null; }
}

// Rows look like "D,US,2026-11-20,3.875"; days without a figure carry "NaN".
async function bisDaily(codes: string[]): Promise<Map<string, Daily>> {
  const out = new Map<string, Daily>();
  const url = `https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/D.${codes.join('+')}?startPeriod=${START}&format=csv&detail=dataonly`;
  const lines = await fetchCsv(url, 25000);
  if (!lines) return out;
  const head = lines[0].split(',');
  const iArea = head.indexOf('REF_AREA'), iDate = head.indexOf('TIME_PERIOD'), iVal = head.indexOf('OBS_VALUE');
  if (iArea < 0 || iDate < 0 || iVal < 0) return out;
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(',');
    const v = parseFloat(p[iVal]);
    if (!Number.isFinite(v)) continue;
    const code = p[iArea];
    let s = out.get(code);
    if (!s) { s = []; out.set(code, s); }
    s.push([p[iDate], v]);
  }
  return out;
}

async function ecbDepositRate(): Promise<Daily | null> {
  const url = `https://data-api.ecb.europa.eu/service/data/FM/D.U2.EUR.4F.KR.DFR.LEV?startPeriod=${START}&format=csvdata&detail=dataonly`;
  const lines = await fetchCsv(url, 15000);
  if (!lines) return null;
  const head = lines[0].split(',');
  const iDate = head.indexOf('TIME_PERIOD'), iVal = head.indexOf('OBS_VALUE');
  if (iDate < 0 || iVal < 0) return null;
  const out: Daily = [];
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(',');
    const v = parseFloat(p[iVal]);
    if (Number.isFinite(v)) out.push([p[iDate], v]);
  }
  return out.length ? out : null;
}

async function compute(): Promise<PolicyRates> {
  const codes = COUNTRIES.map((c) => c.code);
  const chunks: string[][] = [];
  for (let i = 0; i < codes.length; i += BIS_CHUNK) chunks.push(codes.slice(i, i + BIS_CHUNK));
  const [ecb, ...parts] = await Promise.all([ecbDepositRate(), ...chunks.map(bisDaily)]);

  const daily = new Map<string, Daily>();
  for (const part of parts) for (const [code, s] of part) daily.set(code, s);
  // Without the ECB the euro area falls back to the BIS series.
  if (ecb) daily.set('XM', ecb);

  const countries: PolicyRateCountry[] = [];
  for (const meta of COUNTRIES) {
    const s = daily.get(meta.code);
    const compact = s ? toSteps(s) : null;
    if (compact) countries.push({ ...meta, ...compact });
  }
  if (countries.length < MIN_COUNTRIES) throw new Error('policy rates unavailable');

  const asOf = countries.reduce((m, c) => (c.asOf > m ? c.asOf : m), START);
  return { asOf, start: START, countries };
}

const cached = unstable_cache(compute, ['policy-rates-v1'], { revalidate: 6 * 3600 });
let inflight: Promise<PolicyRates> | null = null;

export function getPolicyRates(): Promise<PolicyRates> {
  if (!inflight) inflight = cached().finally(() => { inflight = null; });
  return inflight;
}
