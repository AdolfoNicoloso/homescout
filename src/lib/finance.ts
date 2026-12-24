/** Pure money maths. Percent inputs and outputs are in percent units (6.5 = 6.5%). Dollar flows are monthly unless noted. */
import type { Money } from './types'

/** Annual private mortgage insurance, % of the loan, charged while loan-to-value is above 80%. An assumption. */
export const PMI_RATE = 0.5
/** Buyer closing costs, % of price. An assumption. */
export const CLOSING_PCT = 3
/** Agent + transfer costs when selling, % of sale price. An assumption. */
export const SELLING_PCT = 6
/** Property tax used only when neither the user nor the ZIP supplies one (result is flagged `taxAssumed`). */
export const DEFAULT_TAX_RATE = 1.0
/** Used only when there is neither a user rate nor a live rate (result is flagged `rateAssumed`). */
export const FALLBACK_RATE = 6.5
/** Upkeep an owner pays and a renter does not, % of home value per year. An assumption. */
export const MAINTENANCE_PCT = 1
/** maxPrice never returns more than this, even when carrying costs are zero. */
export const PRICE_CEILING = 100_000_000

export type ZipTax = { taxRate: number | null } | null
export type LiveRate = number | null

const EPS = 1e-9
const pos = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0)
const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export function resolveRate(m: Money, live: LiveRate): number {
  if (isNum(m.rate) && m.rate >= 0) return m.rate
  return isNum(live) && live >= 0 ? live : FALLBACK_RATE
}

function resolveTax(m: Money, zip: ZipTax): { taxRate: number; taxAssumed: boolean } {
  if (isNum(m.taxRate) && m.taxRate >= 0) return { taxRate: m.taxRate, taxAssumed: false }
  if (isNum(zip?.taxRate) && zip.taxRate >= 0) return { taxRate: zip.taxRate, taxAssumed: false }
  return { taxRate: DEFAULT_TAX_RATE, taxAssumed: true }
}

const downShare = (m: Money) => Math.min(100, pos(m.downPct)) / 100
const fixedCosts = (m: Money) => pos(m.hoa) + m.other.reduce((s, o) => s + pos(o.amount), 0)

/** Down payment in dollars; never more than the price. */
export function downFor(m: Money, price: number): number {
  const p = pos(price)
  return m.downMode === 'cash' ? Math.min(pos(m.downCash), p) : p * downShare(m)
}

/** Monthly principal + interest per $1 borrowed. */
function factor(rate: number, term: number): number {
  const n = term * 12, i = rate / 1200
  return i < 1e-12 ? 1 / n : i / (1 - Math.pow(1 + i, -n))
}

export interface Payment {
  price: number; down: number; loan: number
  pi: number; tax: number; insurance: number; pmi: number; hoa: number; other: number; total: number
  ltv: number; rate: number; taxRate: number
  taxAssumed: boolean; rateAssumed: boolean
  cashToClose: number
}

export function payment(m: Money, price: number, zip: ZipTax, liveRate: LiveRate): Payment {
  const p = pos(price)
  const rate = resolveRate(m, liveRate)
  const { taxRate, taxAssumed } = resolveTax(m, zip)
  const down = downFor(m, p)
  const loan = Math.max(0, p - down)
  const ltv = p > 0 ? (loan / p) * 100 : 0
  const pi = loan * factor(rate, m.term)
  const tax = (p * taxRate) / 1200
  const insurance = (p * pos(m.insuranceRate)) / 1200
  const pmi = ltv > 80 + EPS ? (loan * PMI_RATE) / 1200 : 0
  const hoa = pos(m.hoa)
  const other = fixedCosts(m) - hoa
  return {
    price: p, down, loan, pi, tax, insurance, pmi, hoa, other,
    total: pi + tax + insurance + pmi + hoa + other,
    ltv, rate, taxRate, taxAssumed,
    rateAssumed: !(isNum(m.rate) && m.rate >= 0) && !(isNum(liveRate) && liveRate >= 0),
    cashToClose: down + (p * CLOSING_PCT) / 100,
  }
}

/**
 * Highest price whose all-in monthly total is within m.monthly (whole dollars, rounded down).
 * Total cost rises with price but jumps up where PMI starts, so each linear piece is solved separately, top piece first.
 */
export function maxPrice(m: Money, zip: ZipTax, liveRate: LiveRate): number {
  const budget = pos(m.monthly) - fixedCosts(m)
  if (budget <= 0) return 0
  const k = factor(resolveRate(m, liveRate), m.term)
  const pmi = PMI_RATE / 1200
  const carry = (resolveTax(m, zip).taxRate + pos(m.insuranceRate)) / 1200 // per $1 of price
  let best: number
  if (m.downMode === 'pct') {
    const share = 1 - downShare(m)
    best = budget / (carry + share * (k + (share > 0.8 + EPS ? pmi : 0)))
  } else {
    const cash = pos(m.downCash)
    const pmiFrom = cash / 0.2 // above this price the loan is over 80%
    const withPmi = (budget + cash * (k + pmi)) / (carry + k + pmi)
    if (withPmi > pmiFrom) best = withPmi
    else {
      const noPmi = Math.min(pmiFrom, (budget + cash * k) / (carry + k))
      best = noPmi > cash ? noPmi : Math.min(cash, budget / carry) // last case: buying outright
    }
  }
  const cap = isNum(m.maxPrice) && m.maxPrice > 0 ? Math.min(m.maxPrice, PRICE_CEILING) : PRICE_CEILING
  return Math.floor(Math.min(best, cap) + 1e-6)
}

/** Monthly housing cost as % of gross monthly income; null without an income. */
export function dti(total: number, income: number | null): number | null {
  return isNum(income) && income > 0 ? (total * 1200) / income : null
}

export interface AmortRow { year: number; balance: number; principal: number; interest: number }
/** Year-end balances, starting with year 0 = the opening loan. principal/interest are the amounts paid during that year. */
export function amortize(loan: number, rate: number, term: number): AmortRow[] {
  const L = pos(loan), i = rate / 1200, pay = L * factor(rate, term)
  const rows: AmortRow[] = [{ year: 0, balance: L, principal: 0, interest: 0 }]
  let balance = L
  for (let year = 1; year <= term; year++) {
    let principal = 0, interest = 0
    for (let n = 0; n < 12; n++) {
      const int = balance * i, pr = Math.min(balance, pay - int)
      interest += int; principal += pr; balance -= pr
    }
    if (balance < 0.005) balance = 0
    rows.push({ year, balance, principal, interest })
  }
  return rows
}

/** Internal rate of return in % per period; null when the flows never change sign or no root exists in range. */
export function irr(flows: number[]): number | null {
  const npv = (r: number) => flows.reduce((s, f, t) => s + f / Math.pow(1 + r, t), 0)
  if (!flows.some(f => f > 0) || !flows.some(f => f < 0)) return null
  let lo = -0.99, hi = 10
  if (npv(lo) * npv(hi) > 0) return null
  const rising = npv(lo) < 0
  for (let n = 0; n < 200; n++) {
    const mid = (lo + hi) / 2
    if ((npv(mid) < 0) === rising) lo = mid
    else hi = mid
  }
  return ((lo + hi) / 2) * 100
}

export interface InvestInput {
  price: number; rent: number; m: Money; zip: ZipTax; liveRate: LiveRate
  vacancyPct?: number; maintenancePct?: number; mgmtPct?: number
  appreciationPct: number; rentGrowthPct: number; years: number
}
export interface InvestResult {
  noi: number                  // $/yr, before financing
  capRate: number              // %
  cashflow: number             // $/month after financing, year 1
  cashOnCash: number | null    // %
  grossYield: number           // %
  grm: number | null           // price / annual rent
  dscr: number | null          // null when there is no loan
  onePct: boolean
  breakEvenRent: number | null // $/month for zero cash flow
  projection: { year: number; value: number; loan: number; equity: number; cashflow: number; cumCash: number }[] // annual $, years 1..N; cumCash excludes the initial cash
  irr: number | null           // %/yr, after selling costs at the end of the last year
}

/**
 * Vacancy is % of rent, management % of collected rent, maintenance % of price a year. HOA and Money.other count as operating costs.
 * Over time tax, insurance and maintenance follow home value; HOA and other follow rent growth.
 */
export function invest(x: InvestInput): InvestResult {
  const { m, zip, liveRate, vacancyPct = 6, maintenancePct = MAINTENANCE_PCT, mgmtPct = 8 } = x
  const price = pos(x.price), rent = pos(x.rent)
  const pay = payment(m, price, zip, liveRate)
  const keep = (1 - vacancyPct / 100) * (1 - mgmtPct / 100) // share of asking rent left after vacancy and management
  const byValue = (pay.tax + pay.insurance) * 12 + (price * maintenancePct) / 100
  const byInflation = (pay.hoa + pay.other) * 12
  const noi = rent * 12 * keep - byValue - byInflation
  const debt = (pay.pi + pay.pmi) * 12
  const annual = noi - debt

  const balances = amortize(pay.loan, pay.rate, m.term)
  const years = Math.max(1, Math.round(x.years))
  const g = 1 + x.appreciationPct / 100, rg = 1 + x.rentGrowthPct / 100
  const projection: InvestResult['projection'] = []
  let cumCash = 0
  for (let year = 1; year <= years; year++) {
    const opening = balances[year - 1]?.balance ?? 0
    const pmi = opening > price * 0.8 * (1 + EPS) ? (opening * PMI_RATE) / 100 : 0
    const v = Math.pow(g, year - 1), r = Math.pow(rg, year - 1)
    const cashflow = rent * 12 * keep * r - byValue * v - byInflation * r - (year <= m.term ? pay.pi * 12 : 0) - pmi
    cumCash += cashflow
    const value = price * Math.pow(g, year), loan = balances[year]?.balance ?? 0
    projection.push({ year, value, loan, equity: value - loan, cashflow, cumCash })
  }
  const last = projection[projection.length - 1]
  const flows = [-pay.cashToClose, ...projection.map(p => p.cashflow)]
  flows[flows.length - 1] += last.value * (1 - SELLING_PCT / 100) - last.loan

  return {
    noi,
    capRate: price ? (noi / price) * 100 : 0,
    cashflow: annual / 12,
    cashOnCash: pay.cashToClose > 0 ? (annual / pay.cashToClose) * 100 : null,
    grossYield: price ? ((rent * 12) / price) * 100 : 0,
    grm: rent ? price / (rent * 12) : null,
    dscr: debt > 0 ? noi / debt : null,
    onePct: price > 0 && rent >= price * 0.01 - EPS,
    breakEvenRent: keep > 0 ? (byValue + byInflation + debt) / 12 / keep : null,
    projection,
    irr: irr(flows),
  }
}

export interface RentVsBuyInput {
  price: number; rent: number; m: Money; zip: ZipTax; liveRate: LiveRate
  years: number; appreciationPct: number; rentGrowthPct: number; investReturnPct: number
}
/**
 * Cumulative net cost of each path if you stopped after that year (lower is better).
 * buy  = cash in + every ownership cost (incl. 1%/yr upkeep) - sale proceeds after 6% costs and loan payoff.
 * rent = rent paid - growth on the cash the renter did not put into a house.
 * Whichever path is cheaper in a month invests the difference, so both use the same cash.
 */
export function rentVsBuy(x: RentVsBuyInput): { breakEvenYear: number | null; series: { year: number; buy: number; rent: number }[] } {
  const { m, zip, liveRate } = x
  const price = pos(x.price)
  const pay = payment(m, price, zip, liveRate)
  const balances = amortize(pay.loan, pay.rate, m.term)
  const g = 1 + x.appreciationPct / 100, rg = 1 + x.rentGrowthPct / 100
  const mo = Math.pow(1 + x.investReturnPct / 100, 1 / 12)
  let renterFund = pay.cashToClose, renterIn = pay.cashToClose, buyerFund = 0, buyerIn = 0
  let paidRent = 0, paidBuy = pay.cashToClose
  let breakEvenYear: number | null = null
  const series: { year: number; buy: number; rent: number }[] = []
  for (let year = 1; year <= Math.max(1, Math.round(x.years)); year++) {
    const v = Math.pow(g, year - 1), r = Math.pow(rg, year - 1)
    const opening = balances[year - 1]?.balance ?? 0
    const pmi = opening > price * 0.8 * (1 + EPS) ? (opening * PMI_RATE) / 1200 : 0
    const own = (year <= m.term ? pay.pi : 0) + pmi + (pay.tax + pay.insurance + (price * MAINTENANCE_PCT) / 1200) * v + (pay.hoa + pay.other) * r
    const rent = pos(x.rent) * r
    for (let n = 0; n < 12; n++) {
      renterFund *= mo; buyerFund *= mo
      const diff = own - rent
      if (diff > 0) { renterFund += diff; renterIn += diff } else { buyerFund -= diff; buyerIn -= diff }
      paidRent += rent; paidBuy += own
    }
    const proceeds = price * Math.pow(g, year) * (1 - SELLING_PCT / 100) - (balances[year]?.balance ?? 0)
    const row = { year, buy: paidBuy - proceeds - (buyerFund - buyerIn), rent: paidRent - (renterFund - renterIn) }
    if (breakEvenYear === null && row.buy <= row.rent) breakEvenYear = year
    series.push(row)
  }
  return { breakEvenYear, series }
}

/** How buying power moves with mortgage rates. */
export function sensitivity(m: Money, zip: ZipTax, liveRate: LiveRate): { offset: number; rate: number; maxPrice: number }[] {
  const base = resolveRate(m, liveRate)
  return [-1, -0.5, 0, 0.5, 1].map(offset => {
    const rate = Math.max(0, base + offset)
    return { offset, rate, maxPrice: maxPrice({ ...m, rate }, zip, liveRate) }
  })
}
