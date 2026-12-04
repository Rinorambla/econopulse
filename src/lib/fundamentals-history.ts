// Server-only: historical fundamentals for the Fundamental Chart.
// Primary source for US-listed companies: the statements filed with the SEC
// (see sec-fundamentals.ts), complete back to ~2008 with no quota. EODHD,
// Alpha Vantage (free tier: 25 req/day) and Yahoo fundamentals-timeseries (~4y)
// only fill what the SEC cannot provide, e.g. listings outside the US.
// Cached for 24h (fundamentals change quarterly).

import fs from 'fs';
import os from 'os';
import path from 'path';
import { env } from '@/lib/env';
import { fetchSecFundamentals, type SplitEvent } from '@/lib/sec-fundamentals';

// Flow fields are summed over 4 quarters for TTM; stock (point-in-time) fields use the
// latest quarter value.
export const FLOW_FIELDS = [
  'revenue',
  'costOfRevenue',
  'grossProfit',
  'operatingExpenses',
  'researchAndDevelopment',
  'sga',
  'operatingIncome',
  'ebitda',
  'ebit',
  'interestExpense',
  'incomeTax',
  'pretaxIncome',
  'netIncome',
  'eps',
  'operatingCashFlow',
  'capex',
  'freeCashFlow',
  'dividendsPaid',
  'buybacks',
] as const;

export const STOCK_FIELDS = [
  'totalAssets',
  'totalLiabilities',
  'equity',
  'cash',
  'totalDebt',
  'inventory',
  'sharesOutstanding',
  'price', // as-traded close nearest to the fiscal period end (for valuation metrics)
] as const;

export type FieldKey = (typeof FLOW_FIELDS)[number] | (typeof STOCK_FIELDS)[number];
export const ALL_FIELDS: FieldKey[] = [...FLOW_FIELDS, ...STOCK_FIELDS];

export type FundamentalPoint = { date: string } & Record<FieldKey, number | null>;

export interface FundamentalsHistory {
  version: number;
  symbol: string;
  name: string | null;
  exchange: string | null;
  currency: string;
  /** Currency the shares trade in when it differs from the statements' (no valuation metrics then). */
  priceCurrency: string | null;
  source: string;
  complete: boolean; // a source delivered the full statement history
  annual: FundamentalPoint[]; // ascending by date
  quarterly: FundamentalPoint[]; // ascending by date
  ttm: FundamentalPoint[]; // rolling 4-quarter aggregates, ascending
  fetchedAt: string;
  /** A main source was unreachable for this answer: retried within a minute and never stored. */
  degraded?: boolean;
}

const CACHE_VERSION = 6;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h for complete data
const PARTIAL_TTL_MS = 2 * 60 * 60 * 1000; // retry sooner when AV was rate-limited
// The project folder is read-only on serverless hosts; the temp folder is the fallback.
const CACHE_DIRS = [
  path.join(process.cwd(), 'data-snapshots', 'fundamentals'),
  path.join(os.tmpdir(), 'econopulse', 'fundamentals'),
];

const memCache = new Map<string, FundamentalsHistory>();

type PointMap = Map<string, FundamentalPoint>;

function emptyPoint(date: string): FundamentalPoint {
  const p = { date } as FundamentalPoint;
  for (const f of ALL_FIELDS) p[f] = null;
  return p;
}

function num(v: unknown): number | null {
  if (v == null || v === 'None' || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function absNum(v: unknown): number | null {
  const n = num(v);
  return n == null ? null : Math.abs(n);
}

// Fill only missing fields so higher-priority sources win.
function fill(map: PointMap, date: string, values: Partial<Record<FieldKey, number | null>>): void {
  if (!date) return;
  const point = map.get(date) || emptyPoint(date);
  for (const [k, v] of Object.entries(values) as Array<[FieldKey, number | null]>) {
    if (v != null && point[k] == null) point[k] = v;
  }
  map.set(date, point);
}

// ── Cache ────────────────────────────────────────────────────────────────────

function cacheFile(dir: string, symbol: string): string {
  const safe = symbol.replace(/[^A-Z0-9._-]/gi, '_');
  return path.join(dir, `${safe}.json`);
}

function readDiskCache(symbol: string): FundamentalsHistory | null {
  let newest: FundamentalsHistory | null = null;
  for (const dir of CACHE_DIRS) {
    try {
      const file = cacheFile(dir, symbol);
      if (!fs.existsSync(file)) continue;
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as FundamentalsHistory;
      // Older formats used other share and price bases: never mix them in.
      if (data?.version !== CACHE_VERSION) continue;
      if (!newest || data.fetchedAt > newest.fetchedAt) newest = data;
    } catch {
      /* unreadable entry */
    }
  }
  return newest;
}

function writeDiskCache(data: FundamentalsHistory): void {
  for (const dir of CACHE_DIRS) {
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(cacheFile(dir, data.symbol), JSON.stringify(data));
      return;
    } catch {
      /* try the next folder */
    }
  }
}

function isFresh(data: FundamentalsHistory | null | undefined): boolean {
  if (!data || data.version !== CACHE_VERSION) return false;
  const ttl = data.degraded ? 60_000 : data.complete ? CACHE_TTL_MS : PARTIAL_TTL_MS;
  return Date.now() - new Date(data.fetchedAt).getTime() < ttl;
}

// ── EODHD (primary when EODHD_API_KEY is set: ~30y of statements per call) ───

function eodhdSymbol(symbol: string): string {
  // EODHD expects {TICKER}.{EXCHANGE}; default US tickers to ".US".
  return symbol.includes('.') ? symbol : `${symbol}.US`;
}

function eodhdIncomeValues(r: Record<string, unknown>): Partial<Record<FieldKey, number | null>> {
  return {
    revenue: num(r.totalRevenue),
    costOfRevenue: num(r.costOfRevenue),
    grossProfit: num(r.grossProfit),
    operatingExpenses: num(r.totalOperatingExpenses),
    researchAndDevelopment: num(r.researchDevelopment),
    sga: num(r.sellingGeneralAdministrative),
    operatingIncome: num(r.operatingIncome),
    ebitda: num(r.ebitda),
    ebit: num(r.ebit),
    interestExpense: absNum(r.interestExpense),
    incomeTax: num(r.incomeTaxExpense),
    pretaxIncome: num(r.incomeBeforeTax),
    netIncome: num(r.netIncome),
  };
}

function eodhdBalanceValues(r: Record<string, unknown>): Partial<Record<FieldKey, number | null>> {
  let totalDebt = num(r.shortLongTermDebtTotal);
  if (totalDebt == null) {
    const lt = num(r.longTermDebt);
    const st = num(r.shortTermDebt);
    if (lt != null || st != null) totalDebt = (lt ?? 0) + (st ?? 0);
  }
  return {
    totalAssets: num(r.totalAssets),
    totalLiabilities: num(r.totalLiab),
    equity: num(r.totalStockholderEquity),
    cash: num(r.cashAndShortTermInvestments) ?? num(r.cash),
    totalDebt,
    inventory: num(r.inventory),
    sharesOutstanding: num(r.commonStockSharesOutstanding),
  };
}

function eodhdCashflowValues(r: Record<string, unknown>): Partial<Record<FieldKey, number | null>> {
  const ocf = num(r.totalCashFromOperatingActivities);
  const capex = absNum(r.capitalExpenditures);
  const fcf = num(r.freeCashFlow);
  return {
    operatingCashFlow: ocf,
    capex,
    freeCashFlow: fcf ?? (ocf != null && capex != null ? ocf - capex : null),
    dividendsPaid: absNum(r.dividendsPaid),
    buybacks: absNum(r.salePurchaseOfStock),
  };
}

interface EodhdResult {
  annual: PointMap;
  quarterly: PointMap;
  currency: string | null;
  complete: boolean;
  anyOk: boolean;
}

async function fetchEodhd(symbol: string): Promise<EodhdResult> {
  const annual: PointMap = new Map();
  const quarterly: PointMap = new Map();
  let currency: string | null = null;
  let statements = 0;

  const key = env.EODHD_API_KEY;
  if (!key) return { annual, quarterly, currency, complete: false, anyOk: false };

  try {
    const url =
      `https://eodhd.com/api/fundamentals/${encodeURIComponent(eodhdSymbol(symbol))}` +
      `?api_token=${key}&fmt=json&filter=General::CurrencyCode,Financials,Earnings::History,Earnings::Annual`;
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { annual, quarterly, currency, complete: false, anyOk: false };
    const js = await res.json();

    currency = typeof js?.['General::CurrencyCode'] === 'string'
      ? js['General::CurrencyCode']
      : js?.General?.CurrencyCode || null;
    const fin = js?.Financials || {};

    const statementSources: Array<{
      data: Record<string, Record<string, unknown>> | undefined;
      bucket: PointMap;
      mapper: (r: Record<string, unknown>) => Partial<Record<FieldKey, number | null>>;
    }> = [
      { data: fin?.Income_Statement?.yearly, bucket: annual, mapper: eodhdIncomeValues },
      { data: fin?.Income_Statement?.quarterly, bucket: quarterly, mapper: eodhdIncomeValues },
      { data: fin?.Balance_Sheet?.yearly, bucket: annual, mapper: eodhdBalanceValues },
      { data: fin?.Balance_Sheet?.quarterly, bucket: quarterly, mapper: eodhdBalanceValues },
      { data: fin?.Cash_Flow?.yearly, bucket: annual, mapper: eodhdCashflowValues },
      { data: fin?.Cash_Flow?.quarterly, bucket: quarterly, mapper: eodhdCashflowValues },
    ];
    const seen = new Set<unknown>();
    for (const src of statementSources) {
      if (!src.data || typeof src.data !== 'object') continue;
      const entries = Object.values(src.data).filter((r) => r && typeof r === 'object');
      if (!entries.length) continue;
      // Count each statement type (income/balance/cashflow) once.
      if (!seen.has(src.mapper)) {
        seen.add(src.mapper);
        statements++;
      }
      for (const r of entries) {
        const date = typeof r.date === 'string' ? r.date : null;
        if (date) fill(src.bucket, date, src.mapper(r));
      }
    }

    // EPS: actual reported EPS per quarter + per fiscal year.
    const applyEps = (data: unknown, bucket: PointMap) => {
      if (!data || typeof data !== 'object') return;
      for (const r of Object.values(data) as Array<Record<string, unknown>>) {
        const date = typeof r?.date === 'string' ? r.date : null;
        const eps = num(r?.epsActual);
        if (date && eps != null) fill(bucket, date, { eps });
      }
    };
    applyEps(js?.['Earnings::History'] || js?.Earnings?.History, quarterly);
    applyEps(js?.['Earnings::Annual'] || js?.Earnings?.Annual, annual);
  } catch {
    /* fall back to other sources */
  }

  const anyOk = annual.size > 0 || quarterly.size > 0;
  return { annual, quarterly, currency, complete: statements >= 3 && anyOk, anyOk };
}

// ── Alpha Vantage ────────────────────────────────────────────────────────────

type AvReport = Record<string, string> & { fiscalDateEnding: string };

async function fetchAvFunction(fn: string, symbol: string): Promise<any | null> {
  const key = env.ALPHAVANTAGE_API_KEY;
  if (!key) return null;
  try {
    const url = `https://www.alphavantage.co/query?function=${fn}&symbol=${encodeURIComponent(symbol)}&apikey=${key}`;
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
    if (!res.ok) return null;
    const js = await res.json();
    // Rate-limited / error replies carry Note | Information | Error Message.
    if (js?.Note || js?.Information || js?.['Error Message']) return null;
    return js;
  } catch {
    return null;
  }
}

function avIncomeValues(r: AvReport): Partial<Record<FieldKey, number | null>> {
  return {
    revenue: num(r.totalRevenue),
    costOfRevenue: num(r.costOfRevenue),
    grossProfit: num(r.grossProfit),
    operatingExpenses: num(r.operatingExpenses),
    researchAndDevelopment: num(r.researchAndDevelopment),
    sga: num(r.sellingGeneralAndAdministrative),
    operatingIncome: num(r.operatingIncome),
    ebitda: num(r.ebitda),
    ebit: num(r.ebit),
    interestExpense: num(r.interestExpense),
    incomeTax: num(r.incomeTaxExpense),
    pretaxIncome: num(r.incomeBeforeTax),
    netIncome: num(r.netIncome),
  };
}

function avCashflowValues(r: AvReport): Partial<Record<FieldKey, number | null>> {
  const ocf = num(r.operatingCashflow);
  const capex = absNum(r.capitalExpenditures);
  return {
    operatingCashFlow: ocf,
    capex,
    freeCashFlow: ocf != null && capex != null ? ocf - capex : null,
    dividendsPaid: absNum(r.dividendPayoutCommonStock) ?? absNum(r.dividendPayout),
    buybacks: absNum(r.paymentsForRepurchaseOfCommonStock) ?? absNum(r.paymentsForRepurchaseOfEquity),
  };
}

function avBalanceValues(r: AvReport): Partial<Record<FieldKey, number | null>> {
  let totalDebt = num(r.shortLongTermDebtTotal);
  if (totalDebt == null) {
    const lt = num(r.longTermDebt);
    const st = num(r.shortTermDebt) ?? num(r.currentDebt);
    if (lt != null || st != null) totalDebt = (lt ?? 0) + (st ?? 0);
  }
  return {
    totalAssets: num(r.totalAssets),
    totalLiabilities: num(r.totalLiabilities),
    equity: num(r.totalShareholderEquity),
    cash: num(r.cashAndShortTermInvestments) ?? num(r.cashAndCashEquivalentsAtCarryingValue),
    totalDebt,
    inventory: num(r.inventory),
    sharesOutstanding: num(r.commonStockSharesOutstanding),
  };
}

interface AvResult {
  annual: PointMap;
  quarterly: PointMap;
  currency: string | null;
  complete: boolean; // all four endpoints answered
  anyOk: boolean;
}

async function fetchAlphaVantage(symbol: string): Promise<AvResult> {
  const annual: PointMap = new Map();
  const quarterly: PointMap = new Map();
  let currency: string | null = null;
  let ok = 0;

  const [inc, bal, cf, earn] = await Promise.all([
    fetchAvFunction('INCOME_STATEMENT', symbol),
    fetchAvFunction('BALANCE_SHEET', symbol),
    fetchAvFunction('CASH_FLOW', symbol),
    fetchAvFunction('EARNINGS', symbol),
  ]);

  const apply = (
    js: any,
    mapper: (r: AvReport) => Partial<Record<FieldKey, number | null>>
  ): boolean => {
    const a: AvReport[] = js?.annualReports || [];
    const q: AvReport[] = js?.quarterlyReports || [];
    if (!a.length && !q.length) return false;
    currency = currency || a[0]?.reportedCurrency || q[0]?.reportedCurrency || null;
    for (const r of a) if (r?.fiscalDateEnding) fill(annual, r.fiscalDateEnding, mapper(r));
    for (const r of q) if (r?.fiscalDateEnding) fill(quarterly, r.fiscalDateEnding, mapper(r));
    return true;
  };

  if (apply(inc, avIncomeValues)) ok++;
  if (apply(bal, avBalanceValues)) ok++;
  if (apply(cf, avCashflowValues)) ok++;

  const annEarn: Array<Record<string, string>> = earn?.annualEarnings || [];
  const qEarn: Array<Record<string, string>> = earn?.quarterlyEarnings || [];
  if (annEarn.length || qEarn.length) {
    ok++;
    for (const r of annEarn) if (r?.fiscalDateEnding) fill(annual, r.fiscalDateEnding, { eps: num(r.reportedEPS) });
    for (const r of qEarn) if (r?.fiscalDateEnding) fill(quarterly, r.fiscalDateEnding, { eps: num(r.reportedEPS) });
  }

  return { annual, quarterly, currency, complete: ok === 4, anyOk: ok > 0 };
}

// ── Yahoo fundamentals-timeseries fallback (≈4 years, all fields) ────────────

const YH_TYPES: Array<{ key: FieldKey; type: string; abs?: boolean }> = [
  { key: 'revenue', type: 'TotalRevenue' },
  { key: 'costOfRevenue', type: 'CostOfRevenue' },
  { key: 'grossProfit', type: 'GrossProfit' },
  { key: 'operatingExpenses', type: 'OperatingExpense' },
  { key: 'researchAndDevelopment', type: 'ResearchAndDevelopment' },
  { key: 'sga', type: 'SellingGeneralAndAdministration' },
  { key: 'operatingIncome', type: 'OperatingIncome' },
  { key: 'ebitda', type: 'EBITDA' },
  { key: 'ebit', type: 'EBIT' },
  { key: 'interestExpense', type: 'InterestExpense' },
  { key: 'incomeTax', type: 'TaxProvision' },
  { key: 'pretaxIncome', type: 'PretaxIncome' },
  { key: 'netIncome', type: 'NetIncome' },
  { key: 'eps', type: 'DilutedEPS' },
  { key: 'operatingCashFlow', type: 'OperatingCashFlow' },
  { key: 'capex', type: 'CapitalExpenditure', abs: true },
  { key: 'freeCashFlow', type: 'FreeCashFlow' },
  { key: 'dividendsPaid', type: 'CashDividendsPaid', abs: true },
  { key: 'buybacks', type: 'RepurchaseOfCapitalStock', abs: true },
  { key: 'totalAssets', type: 'TotalAssets' },
  { key: 'totalLiabilities', type: 'TotalLiabilitiesNetMinorityInterest' },
  { key: 'equity', type: 'StockholdersEquity' },
  { key: 'cash', type: 'CashCashEquivalentsAndShortTermInvestments' },
  { key: 'totalDebt', type: 'TotalDebt' },
  { key: 'inventory', type: 'Inventory' },
  { key: 'sharesOutstanding', type: 'DilutedAverageShares' },
  // Yahoo stopped serving average share counts; the period-end count still comes.
  { key: 'sharesOutstanding', type: 'OrdinarySharesNumber' },
];

interface YahooResult {
  annual: PointMap;
  quarterly: PointMap;
  currency: string | null;
  anyOk: boolean;
}

/** Share classes are written with a dash on Yahoo (BRK.B → BRK-B). */
const yahooSymbol = (symbol: string): string => symbol.replace(/\.([A-Z])$/, '-$1');

async function fetchYahoo(symbolRaw: string): Promise<YahooResult> {
  const symbol = yahooSymbol(symbolRaw);
  const annual: PointMap = new Map();
  const quarterly: PointMap = new Map();
  let currency: string | null = null;
  try {
    const now = Math.floor(Date.now() / 1000);
    const period1 = now - 60 * 60 * 24 * 365 * 15;
    const types = YH_TYPES.flatMap((m) => [`annual${m.type}`, `quarterly${m.type}`]).join(',');
    const url =
      `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}` +
      `?symbol=${encodeURIComponent(symbol)}&type=${types}&period1=${period1}&period2=${now}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EconopulseBot/1.0)' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { annual, quarterly, currency, anyOk: false };
    const js = await res.json();
    const results: any[] = js?.timeseries?.result || [];

    const byType = new Map<string, any>();
    for (const row of results) {
      const t = row?.meta?.type?.[0];
      if (t) byType.set(t, row);
    }

    for (const prefix of ['annual', 'quarterly'] as const) {
      const bucket = prefix === 'annual' ? annual : quarterly;
      for (const m of YH_TYPES) {
        const row = byType.get(`${prefix}${m.type}`);
        const series: any[] = row?.[`${prefix}${m.type}`];
        if (!Array.isArray(series)) continue;
        for (const entry of series) {
          if (!entry?.asOfDate) continue;
          if (entry?.currencyCode) currency = currency || entry.currencyCode;
          const raw = num(entry?.reportedValue?.raw);
          fill(bucket, entry.asOfDate, { [m.key]: m.abs && raw != null ? Math.abs(raw) : raw });
        }
      }
    }
  } catch {
    /* fallthrough */
  }
  return { annual, quarterly, currency, anyOk: annual.size > 0 || quarterly.size > 0 };
}

// ── Historical monthly prices (for valuation metrics) ───────────────────────
// Closes are split-adjusted, like the per-share figures of the statements.

interface PriceHistory {
  closes: Array<{ ts: number; close: number }>;
  splits: SplitEvent[];
  currency: string | null;
  name: string | null;
  exchange: string | null;
}

async function fetchMonthlyPrices(symbol: string): Promise<PriceHistory | null> {
  try {
    // An explicit period is required: with range=max Yahoo ignores the interval
    // and answers with three-month bars.
    const url =
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol))}` +
      `?period1=0&period2=${Math.floor(Date.now() / 1000)}&interval=1mo&events=split`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EconopulseBot/1.0)' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const js = await res.json();
    const result = js?.chart?.result?.[0];
    const timestamps: number[] = result?.timestamp || [];
    const closesRaw: Array<number | null> = result?.indicators?.quote?.[0]?.close || [];
    if (!timestamps.length) return null;

    const closes: Array<{ ts: number; close: number }> = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closesRaw[i];
      if (typeof c === 'number' && Number.isFinite(c)) closes.push({ ts: timestamps[i] * 1000, close: c });
    }
    const splits: SplitEvent[] = [];
    for (const ev of Object.values(result?.events?.splits || {}) as Array<{ date?: number; numerator?: number; denominator?: number }>) {
      const ratio = Number(ev?.numerator) / Number(ev?.denominator);
      if (ev?.date && Number.isFinite(ratio) && ratio > 0 && ratio !== 1) splits.push({ ts: ev.date * 1000, ratio });
    }
    const meta = result?.meta || {};
    return closes.length
      ? {
          closes,
          splits,
          currency: typeof meta.currency === 'string' ? meta.currency.toUpperCase() : null,
          name: meta.longName || meta.shortName || null,
          exchange: meta.fullExchangeName || meta.exchangeName || null,
        }
      : null;
  } catch {
    return null;
  }
}

const PRICE_MATCH_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;

// Each monthly bar is stamped at the start of its month and closes at its end,
// so a period takes the last bar that opened on or before the period's end.
function attachPrices(points: FundamentalPoint[], prices: PriceHistory | null): void {
  if (!prices?.closes.length) return;
  const closes = prices.closes;
  for (const p of points) {
    const target = Date.parse(`${p.date}T23:59:59Z`);
    if (!Number.isFinite(target)) continue;
    let lo = 0;
    let hi = closes.length - 1;
    if (closes[0].ts > target) continue;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (closes[mid].ts <= target) lo = mid;
      else hi = mid - 1;
    }
    if (target - closes[lo].ts > PRICE_MATCH_WINDOW_MS) continue;
    p.price = closes[lo].close;
  }
}

// Some sources emit stray "annual" rows at off-fiscal dates (e.g. an in-progress year).
// Keep annual rows that carry a revenue figure, or whose month matches the dominant
// fiscal year-end month of the revenue-bearing rows.
function filterAnnualOutliers(points: FundamentalPoint[]): FundamentalPoint[] {
  const monthCount = new Map<string, number>();
  for (const p of points) {
    if (p.revenue != null) {
      const m = p.date.slice(5, 7);
      monthCount.set(m, (monthCount.get(m) || 0) + 1);
    }
  }
  if (!monthCount.size) return points;
  let fiscalMonth = '';
  let max = 0;
  for (const [m, c] of monthCount) {
    if (c > max) {
      max = c;
      fiscalMonth = m;
    }
  }
  return points.filter((p) => p.revenue != null || p.date.slice(5, 7) === fiscalMonth);
}

// ── TTM (rolling 4-quarter aggregates) ───────────────────────────────────────

function buildTtm(quarterly: FundamentalPoint[]): FundamentalPoint[] {
  const out: FundamentalPoint[] = [];
  for (let i = 3; i < quarterly.length; i++) {
    const window = quarterly.slice(i - 3, i + 1);
    // Four consecutive quarters span nine months end to end; a gap in the
    // series would otherwise add up quarters of different years.
    const spanDays = (Date.parse(window[3].date) - Date.parse(window[0].date)) / 86_400_000;
    if (!(spanDays > 235 && spanDays < 310)) continue;
    const point = emptyPoint(quarterly[i].date);
    for (const k of FLOW_FIELDS) {
      if (window.every((q) => q[k] != null)) {
        point[k] = window.reduce((sum, q) => sum + (q[k] as number), 0);
      }
    }
    for (const k of STOCK_FIELDS) {
      point[k] = quarterly[i][k]; // point-in-time: latest quarter
    }
    out.push(point);
  }
  return out;
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Get full historical fundamentals for a symbol (income, balance sheet, cash flow, EPS).
 * Serves from cache (memory → disk, 24h TTL); otherwise merges SEC filings (primary),
 * EODHD, Alpha Vantage, Yahoo and any cached copy, field by field.
 */
export async function getFundamentalsHistory(symbolRaw: string): Promise<FundamentalsHistory | null> {
  const symbol = symbolRaw.trim().toUpperCase();
  if (!symbol) return null;

  const mem = memCache.get(symbol);
  if (mem && isFresh(mem)) return mem;

  const disk = readDiskCache(symbol);
  if (disk && isFresh(disk)) {
    memCache.set(symbol, disk);
    return disk;
  }

  const none = { annual: new Map() as PointMap, quarterly: new Map() as PointMap, currency: null, complete: false, anyOk: false };
  // Prices first: their split history restates the per-share figures of the filings.
  const [prices, yh] = await Promise.all([fetchMonthlyPrices(symbol), fetchYahoo(symbol)]);
  const sec = await fetchSecFundamentals(symbol, prices?.splits || []);
  // The paid-tier providers are only asked when the filings left real holes.
  const eod = sec.complete ? none : await fetchEodhd(symbol);
  const av = sec.complete || eod.complete ? none : await fetchAlphaVantage(symbol);

  const annual: PointMap = new Map();
  const quarterly: PointMap = new Map();
  // Providers date the same fiscal period a few days apart (actual day vs.
  // month end): a point joins the existing one within five weeks of it.
  const fillNear = (map: PointMap, p: FundamentalPoint, skip: FieldKey[]) => {
    const at = Date.parse(p.date);
    let date = p.date;
    if (!map.has(date)) {
      for (const key of map.keys()) {
        if (Math.abs(Date.parse(key) - at) <= 35 * 86_400_000) { date = key; break; }
      }
    }
    const values: Partial<Record<FieldKey, number | null>> = { ...p };
    delete (values as { date?: string }).date;
    for (const k of skip) delete values[k];
    fill(map, date, values);
  };
  // Per-share figures are only comparable on one share basis, so once the
  // filings supply them no other provider's are mixed in.
  const secHas = (k: FieldKey) => Array.from(sec.annual.values()).filter((v) => v[k] != null).length >= 3;
  const skip: FieldKey[] = (['eps', 'sharesOutstanding'] as FieldKey[]).filter(secHas);
  const mergeFrom = (src: { annual: Iterable<FundamentalPoint>; quarterly: Iterable<FundamentalPoint> }) => {
    for (const p of src.annual) fillNear(annual, p, skip);
    for (const p of src.quarterly) fillNear(quarterly, p, skip);
  };

  // Priority: SEC filings → EODHD → Alpha Vantage → Yahoo → cached copy (keeps
  // long histories alive across rate-limited days).
  for (const [date, values] of sec.annual) fill(annual, date, values);
  for (const [date, values] of sec.quarterly) fill(quarterly, date, values);
  mergeFrom({ annual: eod.annual.values(), quarterly: eod.quarterly.values() });
  mergeFrom({ annual: av.annual.values(), quarterly: av.quarterly.values() });
  if (yh) mergeFrom({ annual: yh.annual.values(), quarterly: yh.quarterly.values() });
  if (disk) mergeFrom({ annual: disk.annual || [], quarterly: disk.quarterly || [] });

  if (!annual.size && !quarterly.size) return null;

  // A period nobody reported a single figure for is not a period.
  const sortPoints = (m: PointMap) =>
    Array.from(m.values())
      .filter((p) => ALL_FIELDS.some((k) => k !== 'price' && p[k] != null))
      .sort((a, b) => a.date.localeCompare(b.date));
  const annualArr = filterAnnualOutliers(sortPoints(annual));
  const quarterlyArr = sortPoints(quarterly);
  // No reported EPS (Yahoo-only symbols): earnings over the share count.
  for (const p of [...annualArr, ...quarterlyArr]) {
    if (p.eps == null && p.netIncome != null && p.sharesOutstanding != null && p.sharesOutstanding > 0) {
      p.eps = p.netIncome / p.sharesOutstanding;
    }
  }
  const currency = sec.currency || eod.currency || av.currency || yh?.currency || disk?.currency || 'USD';
  // A share price in another currency than the statements (ADRs, foreign
  // filers) cannot be divided by them: such symbols get no valuation metrics.
  const priceCurrency = prices?.currency && prices.currency !== currency.toUpperCase() ? prices.currency : null;
  // Attach prices before TTM so TTM rows inherit the latest quarter price.
  if (!priceCurrency) {
    attachPrices(annualArr, prices);
    attachPrices(quarterlyArr, prices);
  }

  const sources: string[] = [];
  if (sec.anyOk) sources.push('sec');
  if (eod.anyOk) sources.push('eodhd');
  if (av.anyOk) sources.push('alphavantage');
  if (yh?.anyOk) sources.push('yahoo');
  if (!sources.length) sources.push('cache');

  const result: FundamentalsHistory = {
    version: CACHE_VERSION,
    symbol,
    name: prices?.name || sec.name || disk?.name || null,
    exchange: prices?.exchange || disk?.exchange || null,
    currency,
    priceCurrency,
    source: sources.join('+'),
    complete: sec.complete || eod.complete || av.complete,
    annual: annualArr,
    quarterly: quarterlyArr,
    ttm: buildTtm(quarterlyArr),
    fetchedAt: new Date().toISOString(),
    degraded: sec.failed || !prices || undefined,
  };

  memCache.set(symbol, result);
  if (result.degraded) return result;
  // Only persist when live data arrived, so a rate-limited day can't shorten the TTL
  // window with cache-only content.
  if (sec.anyOk || eod.anyOk || av.anyOk || yh?.anyOk) writeDiskCache(result);
  return result;
}
