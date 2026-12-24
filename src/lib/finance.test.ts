import { describe, expect, it } from 'vitest'
import type { Money } from './types'
import { amortize, downFor, dti, invest, irr, maxPrice, payment, rentVsBuy, resolveRate, sensitivity } from './finance'

const money = (o: Partial<Money> = {}): Money => ({
  downMode: 'pct', downCash: 0, downPct: 20, monthly: 3000, hoa: 0, insuranceRate: 0, other: [],
  rate: 6, taxRate: 0, term: 30, maxPrice: null, income: null, ...o,
})

describe('payment', () => {
  it('matches the textbook $200k at 6% for 30 years = $1,199.10', () => {
    const p = payment(money(), 250_000, null, null)
    expect(p.loan).toBe(200_000)
    expect(p.pi).toBeCloseTo(1199.1, 1)
    expect(p.pmi).toBe(0) // exactly 80% LTV
    expect(p.cashToClose).toBe(57_500)
  })
  it('adds tax, insurance, PMI, HOA and other', () => {
    const p = payment(money({ downPct: 10, rate: 0, taxRate: 1.2, insuranceRate: 0.6, hoa: 50, other: [{ label: 'x', amount: 25 }] }), 200_000, null, null)
    // loan 180k: 500 P&I, 200 tax, 100 insurance, 75 PMI, 50 HOA, 25 other
    expect([p.pi, p.tax, p.insurance, p.pmi, p.hoa, p.other].map(n => Math.round(n))).toEqual([500, 200, 100, 75, 50, 25])
    expect(p.total).toBeCloseTo(950)
  })
  it('resolves rate and tax in order and flags assumptions', () => {
    const m = money({ rate: null, taxRate: null })
    expect(resolveRate(m, 7)).toBe(7)
    expect(payment(m, 1e5, { taxRate: 2 }, 7)).toMatchObject({ rate: 7, taxRate: 2, taxAssumed: false, rateAssumed: false })
    expect(payment(m, 1e5, { taxRate: null }, null)).toMatchObject({ taxRate: 1, taxAssumed: true, rateAssumed: true })
  })
  it('never puts down more than the price', () => {
    expect(downFor(money({ downMode: 'cash', downCash: 300_000 }), 200_000)).toBe(200_000)
  })
})

describe('maxPrice', () => {
  it('inverts a hand-checkable case', () => {
    // 0% for 30y, 20% down: 0.8P/360 = 1000 -> 450,000
    expect(maxPrice(money({ rate: 0, monthly: 1000 }), null, null)).toBe(450_000)
  })
  it('returns 0 when fixed costs use the whole budget', () => {
    expect(maxPrice(money({ monthly: 300, hoa: 300 }), null, null)).toBe(0)
  })
  it('stops at the PMI edge when crossing it would break the budget', () => {
    // 100k cash, 0%: 400k loan costs 1111.11; just past 500k PMI adds ~166.67
    expect(maxPrice(money({ downMode: 'cash', downCash: 100_000, rate: 0, monthly: 1200 }), null, null)).toBe(500_000)
    expect(maxPrice(money({ downMode: 'cash', downCash: 100_000, rate: 0, monthly: 1400 }), null, null)).toBeGreaterThan(500_000)
  })
  it('allows an all-cash purchase, limited only by carrying costs', () => {
    const m = money({ downMode: 'cash', downCash: 400_000, taxRate: 1.2 })
    expect(maxPrice({ ...m, monthly: 400 }, null, null)).toBe(400_000) // tax alone = 400
    expect(maxPrice({ ...m, monthly: 100 }, null, null)).toBe(100_000)
  })
  it('honours the cap', () => expect(maxPrice(money({ rate: 0, monthly: 1000, maxPrice: 300_000 }), null, null)).toBe(300_000))
  it('is the tight upper bound over many cases', () => {
    for (const downMode of ['cash', 'pct'] as const) for (const down of [0, 5, 19, 20, 60])
      for (const monthly of [500, 1500, 3000, 9000]) for (const rate of [0, 3, 6.8]) {
        const m = money({ downMode, downPct: down, downCash: down * 5000, monthly, rate, taxRate: null, insuranceRate: 0.6, hoa: 120 })
        const p = maxPrice(m, { taxRate: 1.7 }, null)
        expect(payment(m, p, { taxRate: 1.7 }, null).total).toBeLessThanOrEqual(monthly + 0.01)
        expect(payment(m, p + 2, { taxRate: 1.7 }, null).total).toBeGreaterThan(monthly)
      }
  })
})

it('dti', () => {
  expect(dti(3000, 120_000)).toBeCloseTo(30)
  expect(dti(3000, null)).toBeNull()
})

it('amortize pays off and conserves principal', () => {
  const r = amortize(200_000, 6, 30)
  expect(r).toHaveLength(31)
  expect(r[30].balance).toBe(0)
  expect(r[1].balance).toBeCloseTo(197_544, -1)
  expect(r.reduce((s, x) => s + x.principal, 0)).toBeCloseTo(200_000, 0)
})

describe('invest', () => {
  const base = { price: 200_000, rent: 2000, zip: null, liveRate: null, appreciationPct: 0, rentGrowthPct: 0, years: 5 }
  it('all-cash, no vacancy or fees', () => {
    const r = invest({ ...base, m: money({ downPct: 100, taxRate: 1 }), vacancyPct: 0, mgmtPct: 0 })
    // 24,000 rent - 2,000 tax - 2,000 maintenance = 20,000
    expect(r.noi).toBeCloseTo(20_000)
    expect(r.capRate).toBeCloseTo(10)
    expect(r.grossYield).toBeCloseTo(12)
    expect(r.grm).toBeCloseTo(8.333, 2)
    expect(r.cashOnCash).toBeCloseTo((20_000 / 206_000) * 100)
    expect(r.dscr).toBeNull()
    expect(r.onePct).toBe(true)
    expect(r.breakEvenRent).toBeCloseTo(4000 / 12)
    expect(r.projection[4]).toMatchObject({ year: 5, value: 200_000, loan: 0 })
    expect(r.projection[4].cumCash).toBeCloseTo(100_000)
  })
  it('break-even rent really breaks even, with leverage', () => {
    const m = money({ downPct: 10, taxRate: 1.5, insuranceRate: 0.5, hoa: 80 })
    const r = invest({ ...base, m })
    expect(r.projection[0].cashflow).toBeCloseTo(r.cashflow * 12)
    expect(invest({ ...base, m, rent: r.breakEvenRent! }).cashflow).toBeCloseTo(0)
  })
  it('irr', () => {
    expect(irr([-100, 10, 110])).toBeCloseTo(10)
    expect(irr([-100, -10])).toBeNull()
  })
})

describe('rentVsBuy', () => {
  it('matches a hand calculation with no growth or returns', () => {
    const r = rentVsBuy({ price: 100_000, rent: 1000, m: money({ downPct: 100 }), zip: null, liveRate: null, years: 3, appreciationPct: 0, rentGrowthPct: 0, investReturnPct: 0 })
    // buy: 3% closing + 6% selling + 1%/yr upkeep = 10,000 after year 1; rent 12,000/yr
    expect(r.series[0].buy).toBeCloseTo(10_000)
    expect(r.series[0].rent).toBeCloseTo(12_000)
    expect(r.breakEvenYear).toBe(1)
  })
  it('credits the renter with investment growth', () => {
    const r = rentVsBuy({ price: 100_000, rent: 0, m: money({ downPct: 100, rate: 0 }), zip: null, liveRate: null, years: 1, appreciationPct: 0, rentGrowthPct: 0, investReturnPct: 10 })
    expect(r.series[0].rent).toBeLessThan(-10_300) // 10% on 103k plus growth on monthly savings
    expect(r.breakEvenYear).toBeNull()
  })
})

it('sensitivity falls as rates rise', () => {
  const s = sensitivity(money(), null, null)
  expect(s.map(x => x.rate)).toEqual([5, 5.5, 6, 6.5, 7])
  expect(s.every((x, i) => i === 0 || x.maxPrice < s[i - 1].maxPrice)).toBe(true)
})
