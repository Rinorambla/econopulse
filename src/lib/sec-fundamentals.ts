// Server-only: financial statements as filed with the SEC (10-K, 10-Q, 20-F),
// read from EDGAR's XBRL "company facts" feed. One request returns every
// figure a company has ever tagged, so the history goes back to ~2008 for US
// filers at no cost and with no daily quota.
//
// Three things make the raw facts usable as a time series:
//  - a line item changes XBRL tag over the years, so each field reads a list of
//    candidate tags;
//  - cash-flow items (and often the fourth quarter of everything) are only
//    filed as year-to-date totals, so single quarters are obtained by
//    subtracting the previous cumulative figure;
//  - per-share figures are stated in the share units of the day they were
//    filed, so they are restated for every stock split that came later.

import type { FieldKey } from '@/lib/fundamentals-history';

export interface SplitEvent {
  /** Effective date, epoch milliseconds. */
  ts: number;
  /** New shares received per old share (10 for a 10-for-1 split). */
  ratio: number;
}

export type SecValues = Partial<Record<FieldKey, number | null>>;

export interface SecResult {
  annual: Map<string, SecValues>;
  quarterly: Map<string, SecValues>;
  currency: string | null;
  name: string | null;
  /** Income statement, balance sheet and cash flow all present, annual and quarterly. */
  complete: boolean;
  anyOk: boolean;
  /** The SEC could not be reached (as opposed to: the company does not file there). */
  failed: boolean;
}

const EMPTY: SecResult = { annual: new Map(), quarterly: new Map(), currency: null, name: null, complete: false, anyOk: false, failed: false };
const FAILED: SecResult = { ...EMPTY, failed: true };

/** One retry: a single dropped connection should not cost a company its history. */
async function secJson(url: string, timeoutMs: number): Promise<unknown | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { headers: SEC_HEADERS, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return await res.json();
      if (res.status === 404) return null;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('sec_unreachable');
}

// The SEC asks automated clients to identify themselves.
const SEC_HEADERS = { 'User-Agent': 'EconoPulse info@econopulse.ai', Accept: 'application/json' };

// ── Ticker → CIK ─────────────────────────────────────────────────────────────

let tickerCache: { ts: number; map: Map<string, { cik: number; title: string }> } | null = null;
const TICKER_TTL_MS = 24 * 60 * 60 * 1000;

async function lookupCik(symbol: string): Promise<{ cik: number; title: string } | null> {
  // US listings only: plain tickers and share classes (BRK.B). Foreign listings
  // carry an exchange suffix of two or more letters (ENI.MI) and are not SEC filers.
  if (!/^[A-Z]{1,5}([.-][A-Z])?$/.test(symbol)) return null;
  if (!tickerCache || Date.now() - tickerCache.ts > TICKER_TTL_MS) {
    const js = (await secJson('https://www.sec.gov/files/company_tickers.json', 8000)) as Record<string, { cik_str: number; ticker: string; title: string }> | null;
    const map = new Map<string, { cik: number; title: string }>();
    for (const row of Object.values(js || {})) {
      if (row?.ticker && !map.has(row.ticker)) map.set(row.ticker.toUpperCase(), { cik: row.cik_str, title: row.title });
    }
    if (!map.size) throw new Error('sec_unreachable');
    tickerCache = { ts: Date.now(), map };
  }
  return tickerCache.map.get(symbol.replace('.', '-')) || null;
}

// ── Facts ────────────────────────────────────────────────────────────────────

interface RawFact { start?: string; end: string; val: number; filed: string; form: string }
/** A fact after tag merging; `annual` marks figures that appeared in an annual report. */
interface Fact { start?: string; end: string; val: number; annual: boolean }
interface Concept { periods: Map<string, Fact>; instants: Map<string, Fact> }
type Taxonomy = Record<string, { units?: Record<string, RawFact[]> }>;

const DAY_MS = 86_400_000;
const dayNumber = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const ANNUAL_FORM = /^(10-K|20-F|40-F)/;

type Span = 'Q' | 'H' | 'N' | 'Y';
function spanOf(f: Fact): Span | null {
  if (!f.start) return null;
  const d = dayNumber(f.end) - dayNumber(f.start) + 1;
  // Ranges also fit companies on 12-week quarters (24- and 36-week year-to-dates).
  if (d >= 80 && d <= 100) return 'Q';
  if (d >= 160 && d <= 192) return 'H';
  if (d >= 245 && d <= 290) return 'N';
  if (d >= 350 && d <= 380) return 'Y';
  return null;
}

/** Fiscal periods end on the last Friday/Saturday/Sunday of a month as often as on its last day. */
export function toMonthEnd(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  let year = y;
  let month = m;
  if (d <= 10) {
    month -= 1;
    if (month === 0) { month = 12; year -= 1; }
  }
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

/**
 * Read one line item. Within a tag the most recently filed figure for a period
 * wins (restatements); across tags the first one that reports the period wins,
 * or the largest when `pick` is 'max' (total revenue vs. one of its parts).
 */
function readConcept(
  taxonomy: Taxonomy,
  tags: string[],
  unit: string,
  restate: (value: number, filed: string) => number = (v) => v,
  pick: 'first' | 'max' = 'first',
): Concept {
  const periods = new Map<string, Fact>();
  const instants = new Map<string, Fact>();
  for (const tag of tags) {
    const rows = taxonomy[tag]?.units?.[unit];
    if (!Array.isArray(rows)) continue;
    const latest = new Map<string, { fact: Fact; filed: string }>();
    for (const r of rows) {
      if (!r || typeof r.val !== 'number' || !Number.isFinite(r.val) || !r.end || !r.filed) continue;
      const key = r.start ? `${r.start}|${r.end}` : r.end;
      const annual = ANNUAL_FORM.test(r.form || '');
      const prev = latest.get(key);
      if (!prev || r.filed >= prev.filed) {
        latest.set(key, {
          filed: r.filed,
          fact: { start: r.start, end: r.end, val: restate(r.val, r.filed), annual: annual || !!prev?.fact.annual },
        });
      } else if (annual) {
        prev.fact.annual = true;
      }
    }
    for (const [key, { fact }] of latest) {
      const target = fact.start ? periods : instants;
      const existing = target.get(key);
      if (!existing) target.set(key, fact);
      else if (pick === 'max' && fact.val > existing.val) target.set(key, { ...fact, annual: fact.annual || existing.annual });
      else if (fact.annual) existing.annual = true;
    }
  }
  return { periods, instants };
}

/** Full fiscal years, keyed by period end. */
function annualValues(c: Concept): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of c.periods.values()) {
    if (spanOf(f) === 'Y' && f.annual) out.set(f.end, f.val);
  }
  return out;
}

/**
 * Single quarters, keyed by period end. Three-month figures are used as filed;
 * when `additive`, missing quarters come from the year-to-date totals that
 * start on the same day (6M − Q1, 9M − 6M, FY − 9M).
 */
function quarterlyValues(c: Concept, additive: boolean): Map<string, number> {
  const out = new Map<string, number>();
  const byStart = new Map<string, Partial<Record<Span, Fact>>>();
  for (const f of c.periods.values()) {
    const span = spanOf(f);
    if (!span || !f.start) continue;
    if (span === 'Q') out.set(f.end, f.val);
    if (span === 'Y' && !f.annual) continue;
    const group = byStart.get(f.start) || {};
    group[span] = f;
    byStart.set(f.start, group);
  }
  if (!additive) return out;
  for (const g of byStart.values()) {
    if (g.H && g.Q && !out.has(g.H.end)) out.set(g.H.end, g.H.val - g.Q.val);
    if (g.N && g.H && !out.has(g.N.end)) out.set(g.N.end, g.N.val - g.H.val);
  }
  for (const g of byStart.values()) {
    const year = g.Y;
    if (!year || !year.start || out.has(year.end)) continue;
    if (g.N) { out.set(year.end, year.val - g.N.val); continue; }
    const start = year.start;
    const inside = Array.from(out.entries()).filter(([end]) => end > start && end < year.end);
    if (inside.length === 3) out.set(year.end, year.val - inside.reduce((sum, [, v]) => sum + v, 0));
  }
  return out;
}

function instantValues(c: Concept): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of c.instants.values()) out.set(f.end, f.val);
  return out;
}

// ── Line items ───────────────────────────────────────────────────────────────

interface TagSet {
  revenue: string[]; costOfRevenue: string[]; grossProfit: string[]; operatingExpenses: string[];
  researchAndDevelopment: string[]; sga: string[]; selling: string[]; generalAdmin: string[];
  operatingIncome: string[]; pretaxIncome: string[]; incomeTax: string[]; netIncome: string[];
  eps: string[]; interestExpense: string[]; netInterestIncome: string[]; depreciation: string[];
  operatingCashFlow: string[]; capex: string[]; dividendsPaid: string[]; buybacks: string[];
  averageShares: string[]; sharesOutstanding: string[];
  totalAssets: string[]; totalLiabilities: string[]; liabilitiesAndEquity: string[]; equity: string[]; equityWithMinorities: string[];
  cashAndInvestments: string[]; cash: string[]; shortTermInvestments: string[];
  totalDebt: string[]; longTermDebt: string[]; longTermDebtAll: string[]; currentDebt: string[]; shortTermDebt: string[];
  inventory: string[];
}

const US_GAAP: TagSet = {
  revenue: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'SalesRevenueGoodsNet', 'RevenuesNetOfInterestExpense'],
  costOfRevenue: ['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold'],
  grossProfit: ['GrossProfit'],
  operatingExpenses: ['OperatingExpenses'],
  researchAndDevelopment: ['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost', 'ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost'],
  sga: ['SellingGeneralAndAdministrativeExpense'],
  selling: ['SellingAndMarketingExpense'],
  generalAdmin: ['GeneralAndAdministrativeExpense'],
  operatingIncome: ['OperatingIncomeLoss'],
  pretaxIncome: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'],
  incomeTax: ['IncomeTaxExpenseBenefit'],
  netIncome: ['NetIncomeLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic', 'ProfitLoss'],
  eps: ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted', 'EarningsPerShareBasic'],
  interestExpense: ['InterestExpense', 'InterestExpenseNonoperating', 'InterestExpenseDebt', 'InterestExpenseBorrowings'],
  netInterestIncome: ['InterestIncomeExpenseNet'],
  depreciation: ['DepreciationDepletionAndAmortization', 'DepreciationAmortizationAndAccretionNet', 'DepreciationAndAmortization', 'DepreciationAmortizationAndOther', 'Depreciation'],
  operatingCashFlow: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets', 'PaymentsForCapitalImprovements', 'PaymentsToAcquireOtherPropertyPlantAndEquipment'],
  dividendsPaid: ['PaymentsOfDividendsCommonStock', 'PaymentsOfDividends', 'PaymentsOfOrdinaryDividends'],
  buybacks: ['PaymentsForRepurchaseOfCommonStock', 'PaymentsForRepurchaseOfEquity'],
  averageShares: ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfSharesOutstandingBasic'],
  sharesOutstanding: ['CommonStockSharesOutstanding'],
  totalAssets: ['Assets'],
  totalLiabilities: ['Liabilities'],
  liabilitiesAndEquity: ['LiabilitiesAndStockholdersEquity'],
  equity: ['StockholdersEquity'],
  equityWithMinorities: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  cashAndInvestments: ['CashCashEquivalentsAndShortTermInvestments'],
  cash: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'Cash'],
  shortTermInvestments: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'AvailableForSaleSecuritiesCurrent'],
  totalDebt: ['DebtLongtermAndShorttermCombinedAmount', 'DebtAndCapitalLeaseObligations'],
  longTermDebt: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations'],
  longTermDebtAll: ['LongTermDebt'],
  currentDebt: ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'],
  shortTermDebt: ['ShortTermBorrowings', 'CommercialPaper'],
  inventory: ['InventoryNet'],
};

const IFRS: TagSet = {
  revenue: ['Revenue', 'RevenueFromContractsWithCustomers'],
  costOfRevenue: ['CostOfSales'],
  grossProfit: ['GrossProfit'],
  operatingExpenses: [],
  researchAndDevelopment: ['ResearchAndDevelopmentExpense'],
  sga: ['SellingGeneralAndAdministrativeExpense'],
  selling: ['SellingExpense', 'DistributionCosts'],
  generalAdmin: ['GeneralAndAdministrativeExpense', 'AdministrativeExpense'],
  operatingIncome: ['ProfitLossFromOperatingActivities'],
  pretaxIncome: ['ProfitLossBeforeTax'],
  incomeTax: ['IncomeTaxExpenseContinuingOperations'],
  netIncome: ['ProfitLossAttributableToOwnersOfParent', 'ProfitLoss'],
  eps: ['DilutedEarningsLossPerShare', 'BasicEarningsLossPerShare'],
  interestExpense: ['InterestExpense', 'FinanceCosts'],
  netInterestIncome: [],
  depreciation: ['DepreciationAndAmortisationExpense', 'DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss'],
  operatingCashFlow: ['CashFlowsFromUsedInOperatingActivities'],
  capex: ['PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'],
  dividendsPaid: ['DividendsPaidClassifiedAsFinancingActivities', 'DividendsPaidToEquityHoldersOfParentClassifiedAsFinancingActivities'],
  buybacks: ['PaymentsToAcquireOrRedeemEntitysShares'],
  averageShares: ['AdjustedWeightedAverageShares', 'WeightedAverageShares'],
  sharesOutstanding: ['NumberOfSharesOutstanding'],
  totalAssets: ['Assets'],
  totalLiabilities: ['Liabilities'],
  liabilitiesAndEquity: ['EquityAndLiabilities'],
  equity: ['EquityAttributableToOwnersOfParent'],
  equityWithMinorities: ['Equity'],
  cashAndInvestments: [],
  cash: ['CashAndCashEquivalents'],
  shortTermInvestments: ['CurrentInvestments', 'OtherCurrentFinancialAssets'],
  totalDebt: ['Borrowings'],
  longTermDebt: ['NoncurrentPortionOfNoncurrentBorrowings', 'LongtermBorrowings'],
  longTermDebtAll: [],
  currentDebt: ['CurrentPortionOfLongtermBorrowings'],
  shortTermDebt: ['ShorttermBorrowings', 'CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings'],
  inventory: ['Inventories'],
};

/** The currency the statements are denominated in: the unit most facts of a core tag use. */
function reportingCurrency(taxonomy: Taxonomy, tags: string[]): string | null {
  for (const tag of tags) {
    const units = taxonomy[tag]?.units;
    if (!units) continue;
    let best: string | null = null;
    let count = 0;
    for (const [unit, rows] of Object.entries(units)) {
      if (/^[A-Z]{3}$/.test(unit) && rows.length > count) { best = unit; count = rows.length; }
    }
    if (best) return best;
  }
  return null;
}

// ── Public API ───────────────────────────────────────────────────────────────

export async function fetchSecFundamentals(symbol: string, splits: SplitEvent[]): Promise<SecResult> {
  let company: { cik: number; title: string } | null;
  let facts: Record<string, Taxonomy> | null = null;
  try {
    company = await lookupCik(symbol);
    if (!company) return EMPTY;
    const js = (await secJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(company.cik).padStart(10, '0')}.json`, 15000)) as { facts?: Record<string, Taxonomy> } | null;
    facts = js?.facts || null;
  } catch {
    return FAILED;
  }
  if (!facts) return EMPTY;

  const usGaap = facts['us-gaap'];
  const taxonomy: Taxonomy | undefined = usGaap?.Assets ? usGaap : facts['ifrs-full']?.Assets ? facts['ifrs-full'] : usGaap || facts['ifrs-full'];
  if (!taxonomy) return EMPTY;
  const tags = taxonomy === usGaap ? US_GAAP : IFRS;
  const currency = reportingCurrency(taxonomy, ['Assets', ...tags.netIncome, ...tags.revenue]);
  if (!currency) return EMPTY;

  // Share units of a filing → today's share units.
  const splitFactor = (filed: string): number => {
    const at = Date.parse(`${filed}T23:59:59Z`);
    let factor = 1;
    for (const s of splits) if (s.ts > at && s.ratio > 0) factor *= s.ratio;
    return factor;
  };
  const money = (list: string[], pick: 'first' | 'max' = 'first') => readConcept(taxonomy, list, currency, undefined, pick);
  const perShare = (list: string[]) => readConcept(taxonomy, list, `${currency}/shares`, (v, filed) => v / splitFactor(filed));
  const shareCount = (list: string[]) => readConcept(taxonomy, list, 'shares', (v, filed) => v * splitFactor(filed));

  // Flow items: [annual, quarterly] maps keyed by period end.
  const flow = (c: Concept, additive = true): [Map<string, number>, Map<string, number>] => [annualValues(c), quarterlyValues(c, additive)];
  const F = {
    revenue: flow(money(tags.revenue, 'max')),
    costOfRevenue: flow(money(tags.costOfRevenue)),
    grossProfit: flow(money(tags.grossProfit)),
    operatingExpenses: flow(money(tags.operatingExpenses)),
    researchAndDevelopment: flow(money(tags.researchAndDevelopment)),
    sga: flow(money(tags.sga)),
    selling: flow(money(tags.selling)),
    generalAdmin: flow(money(tags.generalAdmin)),
    operatingIncome: flow(money(tags.operatingIncome)),
    pretaxIncome: flow(money(tags.pretaxIncome)),
    incomeTax: flow(money(tags.incomeTax)),
    netIncome: flow(money(tags.netIncome)),
    eps: flow(perShare(tags.eps)),
    interestExpense: flow(money(tags.interestExpense)),
    depreciation: flow(money(tags.depreciation)),
    operatingCashFlow: flow(money(tags.operatingCashFlow)),
    capex: flow(money(tags.capex)),
    dividendsPaid: flow(money(tags.dividendsPaid)),
    buybacks: flow(money(tags.buybacks)),
    // An average is not additive: only periods filed as such.
    averageShares: flow(shareCount(tags.averageShares), false),
  };
  // Balance-sheet items: one map keyed by date.
  const B = {
    sharesOutstanding: instantValues(shareCount(tags.sharesOutstanding)),
    totalAssets: instantValues(money(tags.totalAssets)),
    totalLiabilities: instantValues(money(tags.totalLiabilities)),
    liabilitiesAndEquity: instantValues(money(tags.liabilitiesAndEquity)),
    equity: instantValues(money(tags.equity)),
    equityWithMinorities: instantValues(money(tags.equityWithMinorities)),
    cashAndInvestments: instantValues(money(tags.cashAndInvestments)),
    cash: instantValues(money(tags.cash)),
    shortTermInvestments: instantValues(money(tags.shortTermInvestments)),
    totalDebt: instantValues(money(tags.totalDebt)),
    longTermDebt: instantValues(money(tags.longTermDebt)),
    longTermDebtAll: instantValues(money(tags.longTermDebtAll)),
    currentDebt: instantValues(money(tags.currentDebt)),
    shortTermDebt: instantValues(money(tags.shortTermDebt)),
    inventory: instantValues(money(tags.inventory)),
  };

  // Banks and other lenders report net interest income and have neither a cost
  // of sales nor an operating-income line. For them interest is the cost of the
  // product, not of the capital structure: adding it back to earnings (EBIT,
  // EBITDA) would be meaningless.
  const lender =
    annualValues(money(tags.netInterestIncome)).size >= 3 && F.costOfRevenue[0].size === 0 && F.operatingIncome[0].size === 0;

  const abs = (v: number | undefined): number | null => (v == null ? null : Math.abs(v));
  const val = (v: number | undefined): number | null => (v == null ? null : v);

  const build = (end: string, i: 0 | 1): SecValues => {
    const get = (key: keyof typeof F) => F[key][i].get(end);
    const revenue = val(get('revenue'));
    const costOfRevenue = val(get('costOfRevenue'));
    const operatingIncome = val(get('operatingIncome'));
    const pretaxIncome = val(get('pretaxIncome'));
    const netIncome = val(get('netIncome'));
    const eps = val(get('eps'));
    const interestExpense = abs(get('interestExpense'));
    const depreciation = abs(get('depreciation'));
    const grossProfit = val(get('grossProfit')) ?? (revenue != null && costOfRevenue != null ? revenue - costOfRevenue : null);
    const selling = get('selling');
    const generalAdmin = get('generalAdmin');
    const ebit = lender ? pretaxIncome : pretaxIncome != null && interestExpense != null ? pretaxIncome + interestExpense : operatingIncome;
    const operatingCashFlow = val(get('operatingCashFlow'));
    const capex = abs(get('capex'));

    // Shares: the diluted average of the period; for a fourth quarter (never
    // filed on its own) the full-year average, then the count on the cover.
    let shares = val(get('averageShares'));
    if (shares == null && i === 1) shares = val(F.averageShares[0].get(end));
    if (shares == null) shares = val(B.sharesOutstanding.get(end));
    if (shares == null && netIncome != null && eps != null && Math.abs(eps) >= 0.01 && netIncome / eps > 0) shares = netIncome / eps;

    const equity = val(B.equity.get(end)) ?? val(B.equityWithMinorities.get(end));
    const totalAssets = val(B.totalAssets.get(end));
    const allEquity = val(B.equityWithMinorities.get(end)) ?? equity;
    const liabilitiesAndEquity = val(B.liabilitiesAndEquity.get(end)) ?? totalAssets;
    const totalLiabilities = val(B.totalLiabilities.get(end))
      ?? (liabilitiesAndEquity != null && allEquity != null ? liabilitiesAndEquity - allEquity : null);

    const cashOnly = val(B.cash.get(end));
    const cash = val(B.cashAndInvestments.get(end))
      ?? (cashOnly != null ? cashOnly + (B.shortTermInvestments.get(end) ?? 0) : null);

    let totalDebt = val(B.totalDebt.get(end));
    if (totalDebt == null) {
      const short = B.shortTermDebt.get(end);
      const longOnly = B.longTermDebt.get(end);
      const longAll = B.longTermDebtAll.get(end);
      if (longOnly != null) totalDebt = longOnly + (B.currentDebt.get(end) ?? 0) + (short ?? 0);
      else if (longAll != null) totalDebt = longAll + (short ?? 0);
      else if (short != null) totalDebt = short;
    }

    return {
      revenue,
      costOfRevenue,
      grossProfit,
      operatingExpenses: val(get('operatingExpenses')) ?? (grossProfit != null && operatingIncome != null ? grossProfit - operatingIncome : null),
      researchAndDevelopment: val(get('researchAndDevelopment')),
      sga: val(get('sga')) ?? (selling != null || generalAdmin != null ? (selling ?? 0) + (generalAdmin ?? 0) : null),
      operatingIncome,
      ebit,
      ebitda: !lender && ebit != null && depreciation != null ? ebit + depreciation : null,
      interestExpense,
      incomeTax: val(get('incomeTax')),
      pretaxIncome,
      netIncome,
      eps,
      operatingCashFlow,
      capex,
      freeCashFlow: operatingCashFlow != null && capex != null ? operatingCashFlow - capex : null,
      dividendsPaid: abs(get('dividendsPaid')),
      buybacks: abs(get('buybacks')),
      totalAssets,
      totalLiabilities,
      equity,
      cash,
      totalDebt,
      inventory: val(B.inventory.get(end)),
      sharesOutstanding: shares,
    };
  };

  // A period exists when the company reported its bottom line or its top line for it.
  const periodEnds = (i: 0 | 1): string[] =>
    Array.from(new Set([...F.netIncome[i].keys(), ...F.revenue[i].keys(), ...F.operatingCashFlow[i].keys()])).sort();

  const annual = new Map<string, SecValues>();
  const quarterly = new Map<string, SecValues>();
  for (const end of periodEnds(0)) annual.set(toMonthEnd(end), build(end, 0));
  for (const end of periodEnds(1)) quarterly.set(toMonthEnd(end), build(end, 1));

  const has = (m: Map<string, SecValues>, k: FieldKey, min: number) => {
    let c = 0;
    for (const v of m.values()) if (v[k] != null) c++;
    return c >= min;
  };
  const anyOk = annual.size > 0 || quarterly.size > 0;
  const complete =
    has(annual, 'netIncome', 3) && has(annual, 'totalAssets', 3) && has(annual, 'operatingCashFlow', 3) &&
    has(quarterly, 'netIncome', 8) && has(quarterly, 'totalAssets', 4);

  return { annual, quarterly, currency, name: company.title || null, complete, anyOk, failed: false };
}
