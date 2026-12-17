// Government debt and population by country, as published.
//
// Debt: IMF World Economic Outlook (general government gross debt, % of GDP),
// with GDP in US dollars and population from the same database to express it
// in dollars and per person. The headline year is the last completed one; the
// current year is the IMF's estimate and is labelled as such.
//
// Population: World Bank World Development Indicators (UN population
// estimates): total, annual growth, share aged 65 and over, and fertility.
//
// Nothing is estimated here. A figure that is not published is null, and a
// country whose latest figure is older than everyone else's is left out
// rather than shown under the wrong year.

import { unstable_cache } from 'next/cache';

export interface DebtRow {
  iso3: string;
  name: string;
  /** Gross debt, % of GDP, in `year`. */
  pct: number;
  /** IMF estimate for `estimateYear`. */
  pctEstimate: number | null;
  /** Change over five years, percentage points. */
  change5y: number | null;
  /** Gross debt in billions of US dollars. */
  usdBn: number | null;
  /** Gross debt per person, US dollars. */
  perCapita: number | null;
}

export interface DebtStats {
  year: number;
  estimateYear: number;
  groups: Array<{ label: string; pct: number }>;
  rows: DebtRow[];
}

export interface PopulationRow {
  iso3: string;
  name: string;
  population: number;
  /** Annual growth, %. */
  growth: number | null;
  /** Share of the population aged 65 and over, %. */
  aged65: number | null;
  /** Births per woman. */
  fertility: number | null;
}

export interface PopulationStats {
  year: number;
  fertilityYear: number | null;
  world: Omit<PopulationRow, 'iso3' | 'name'> | null;
  rows: PopulationRow[];
}

const UA = 'Mozilla/5.0 (compatible; EconoPulse/1.0; +https://www.econopulse.ai)';
const MIN_COUNTRIES = 100;

// Names the way a reader expects them, where the registry form is unwieldy.
const NAME_OVERRIDES: Record<string, string> = {
  COD: 'DR Congo', COG: 'Congo', HKG: 'Hong Kong', MAC: 'Macao', MMR: 'Myanmar', TWN: 'Taiwan',
  KOR: 'South Korea', PRK: 'North Korea', PSE: 'West Bank and Gaza', UVK: 'Kosovo', XKX: 'Kosovo',
};

// ── Sources ──────────────────────────────────────────────────────────────────

type ImfSeries = Record<string, Record<string, number>>;

async function imf(path: string): Promise<any> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://www.imf.org/external/datamapper/api/v1/${path}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json,*/*;q=0.8' },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return await res.json();
    } catch { /* one retry */ }
  }
  throw new Error(`imf ${path}`);
}

async function imfIndicator(code: string): Promise<ImfSeries> {
  const values = (await imf(code))?.values?.[code];
  if (!values || typeof values !== 'object') throw new Error(`imf ${code} empty`);
  return values;
}

interface WbRow { countryiso3code?: string; date?: string; value?: number | null }

async function wb(path: string): Promise<any[]> {
  const res = await fetch(`https://api.worldbank.org/v2/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`worldbank ${res.status}`);
  const j = await res.json();
  if (!Array.isArray(j) || !Array.isArray(j[1])) throw new Error('worldbank empty');
  return j[1];
}

/** Latest published value per economy; aggregates included, keyed by ISO3. */
async function wbLatest(indicator: string): Promise<{ year: number; values: Map<string, number> }> {
  const rows: WbRow[] = await wb(`country/all/indicator/${indicator}?format=json&per_page=400&mrnev=1`);
  const count = new Map<number, number>();
  for (const r of rows) {
    const y = Number(r.date);
    if (Number.isFinite(y) && r.value != null) count.set(y, (count.get(y) || 0) + 1);
  }
  const year = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!year) throw new Error(`worldbank ${indicator} empty`);
  const values = new Map<string, number>();
  // An economy whose last figure is from an earlier year is not shown under this one.
  for (const r of rows) {
    if (r.countryiso3code && Number(r.date) === year && typeof r.value === 'number' && Number.isFinite(r.value)) values.set(r.countryiso3code, r.value);
  }
  return { year, values };
}

/** ISO3 → ISO2 for the World Bank's economies (aggregates excluded). */
async function wbEconomies(): Promise<Record<string, string>> {
  const rows = await wb('country?format=json&per_page=400');
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (r?.region?.id && r.region.id !== 'NA' && /^[A-Z]{3}$/.test(r.id || '') && /^[A-Z]{2}$/.test(r.iso2Code || '')) out[r.id] = r.iso2Code;
  }
  if (Object.keys(out).length < MIN_COUNTRIES) throw new Error('worldbank economies empty');
  return out;
}

const cachedEconomies = unstable_cache(wbEconomies, ['wb-economies-v1'], { revalidate: 7 * 86400 });

const regionNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

function nameOf(iso3: string, iso2: string | undefined, fallback: string | undefined): string {
  return NAME_OVERRIDES[iso3] || (iso2 && regionNames.of(iso2)) || fallback || iso3;
}

// ── Debt ─────────────────────────────────────────────────────────────────────

const DEBT_GROUPS: Array<[string, string]> = [
  ['WEOWORLD', 'World'],
  ['ADVEC', 'Advanced economies'],
  ['OEMDC', 'Emerging and developing'],
  ['EURO', 'Euro area'],
];

async function computeDebt(): Promise<DebtStats> {
  const [debt, gdp, pop, countries, economies] = await Promise.all([
    imfIndicator('GGXWDG_NGDP'),
    imfIndicator('NGDPD').catch(() => ({} as ImfSeries)),
    imfIndicator('LP').catch(() => ({} as ImfSeries)),
    imf('countries').then((j) => (j?.countries || {}) as Record<string, { label?: string }>),
    cachedEconomies().catch(() => ({} as Record<string, string>)),
  ]);

  const estimateYear = new Date().getUTCFullYear();
  const year = estimateYear - 1;
  const at = (s: Record<string, number> | undefined, y: number) => {
    const v = Number(s?.[String(y)]);
    return Number.isFinite(v) ? v : null;
  };

  const rows: DebtRow[] = [];
  for (const iso3 of Object.keys(countries)) {
    const pct = at(debt[iso3], year);
    if (pct == null) continue;
    const before = at(debt[iso3], year - 5);
    const gdpBn = at(gdp[iso3], year);
    const people = at(pop[iso3], year); // millions
    const usdBn = gdpBn != null ? (pct / 100) * gdpBn : null;
    rows.push({
      iso3,
      name: nameOf(iso3, economies[iso3], countries[iso3]?.label),
      pct,
      pctEstimate: at(debt[iso3], estimateYear),
      change5y: before != null ? +(pct - before).toFixed(1) : null,
      usdBn: usdBn != null ? +usdBn.toFixed(2) : null,
      perCapita: usdBn != null && people ? Math.round((usdBn * 1000) / people) : null,
    });
  }
  if (rows.length < MIN_COUNTRIES) throw new Error('imf debt incomplete');
  rows.sort((a, b) => b.pct - a.pct);

  const groups: DebtStats['groups'] = [];
  for (const [code, label] of DEBT_GROUPS) {
    const v = at(debt[code], year);
    if (v != null) groups.push({ label, pct: v });
  }
  return { year, estimateYear, groups, rows };
}

// ── Population ───────────────────────────────────────────────────────────────

async function computePopulation(): Promise<PopulationStats> {
  const none = { year: 0, values: new Map<string, number>() };
  const [total, growth, aged, fertility, economies] = await Promise.all([
    wbLatest('SP.POP.TOTL'),
    wbLatest('SP.POP.GROW').catch(() => none),
    wbLatest('SP.POP.65UP.TO.ZS').catch(() => none),
    wbLatest('SP.DYN.TFRT.IN').catch(() => none),
    cachedEconomies(),
  ]);
  // Growth and age structure are only shown beside a total of the same year.
  const same = (s: typeof none, iso3: string) => (s.year === total.year ? s.values.get(iso3) ?? null : null);
  const pick = (iso3: string) => ({
    population: total.values.get(iso3) as number,
    growth: same(growth, iso3),
    aged65: same(aged, iso3),
    fertility: fertility.values.get(iso3) ?? null,
  });

  const rows: PopulationRow[] = [];
  for (const [iso3, iso2] of Object.entries(economies)) {
    if (!total.values.has(iso3)) continue;
    rows.push({ iso3, name: nameOf(iso3, iso2, undefined), ...pick(iso3) });
  }
  if (rows.length < MIN_COUNTRIES) throw new Error('worldbank population incomplete');
  rows.sort((a, b) => b.population - a.population);

  return {
    year: total.year,
    fertilityYear: fertility.year || null,
    world: total.values.has('WLD') ? pick('WLD') : null,
    rows,
  };
}

// ── Cached entry points ──────────────────────────────────────────────────────

const cachedDebt = unstable_cache(computeDebt, ['country-debt-v1'], { revalidate: 12 * 3600 });
const cachedPopulation = unstable_cache(computePopulation, ['country-population-v1'], { revalidate: 12 * 3600 });
let debtInflight: Promise<DebtStats> | null = null;
let populationInflight: Promise<PopulationStats> | null = null;

export function getDebt(): Promise<DebtStats> {
  if (!debtInflight) debtInflight = cachedDebt().finally(() => { debtInflight = null; });
  return debtInflight;
}

export function getPopulation(): Promise<PopulationStats> {
  if (!populationInflight) populationInflight = cachedPopulation().finally(() => { populationInflight = null; });
  return populationInflight;
}
