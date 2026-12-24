import type { Core } from './data'
import type { Brief, Priority, Scored, Zip } from './types'
import { invest, maxPrice } from './finance'
import { miles, pct, spct, usd, usdK, num } from './format'

export const PRIORITIES: Record<Priority, { label: string; hint: string }> = {
  safety: { label: 'Low crime', hint: 'FBI violent and property crime rates' },
  schools: { label: 'Strong schools', hint: 'Reading and math performance, by county' },
  walk: { label: 'Walkable', hint: 'EPA walkability index' },
  value: { label: 'Room in the budget', hint: 'Typical price against your ceiling' },
  growth: { label: 'Price growth', hint: 'Long-run growth plus Zillow forecast' },
  cashflow: { label: 'Rental income', hint: 'Rent against price, after costs' },
  climate: { label: 'Low disaster risk', hint: 'FEMA National Risk Index' },
  quiet: { label: 'Quiet and spacious', hint: 'Low density, detached living' },
  commute: { label: 'Short commute', hint: 'Mean travel time to work' },
  community: { label: 'Settled neighbors', hint: 'Owner-occupied, few vacancies' },
  taxes: { label: 'Low property tax', hint: 'Effective rate from Census' },
}
export const DEALBREAKERS = { flood: 'High flood risk', fire: 'High wildfire risk', hurricane: 'High hurricane risk', tornado: 'High tornado risk', quake: 'High earthquake risk', highcrime: 'High violent crime', falling: 'Falling prices', hightax: 'Property tax over 2%' } as const

/** Rent used for investor maths. ZORI when Zillow publishes it, else Census median gross rent. */
export const rentOf = (z: Zip) => z.rent != null ? { rent: z.rent, src: 'Zillow' } : z.medRent != null ? { rent: z.medRent, src: 'Census' } : null
export const growthOf = (z: Zip) => Math.max(-2, Math.min(6, z.cagr10 ?? z.cagr5 ?? 3))
export const investZip = (z: Zip, b: Brief, live: number|null, price = z.value, rent = rentOf(z)?.rent ?? null) =>
  price == null || rent == null ? null : invest({ price, rent, m: b.money, zip: z, liveRate: live, appreciationPct: growthOf(z), rentGrowthPct: 2.5, years: Math.max(b.horizon, 10) })

export function passesHard(z: Zip, b: Brief, cap: number): boolean {
  if (z.value == null) return false
  const w = b.where
  if (w.mode === 'states' && w.states.length && !w.states.includes(z.state)) return false
  if (w.mode === 'near' && w.place && miles(w.place, z) > w.radius) return false
  if (z.value > cap * 1.15) return false
  if (b.density !== 'any' && z.walk != null) { const u = z.walk >= 13, r = z.walk < 6.5; if (b.density === 'urban' ? !u : b.density === 'rural' ? !r : u || r) return false }
  for (const d of b.dealbreakers) {
    if (d === 'highcrime') { if ((z.violent ?? 0) > 600) return false }
    else if (d === 'falling') { if ((z.yoy ?? 0) < 0) return false }
    else if (d === 'hightax') { if ((z.taxRate ?? 0) > 2) return false }
    else if ((z[d] ?? 0) >= 90) return false
  }
  return true
}
const mean = (...a: (number|null)[]) => { const v = a.filter((x): x is number => x != null); return v.length ? v.reduce((p, c) => p + c, 0) / v.length : null }
const inv = (n: number|null) => n == null ? null : 100 - n

export function makeScorer(core: Core, b: Brief) {
  const { rank } = core, live = core.rate
  const caps = new Map<string, number>()
  const cap = (z: Zip) => { const k = String(b.money.taxRate ?? z.taxRate); let c = caps.get(k); if (c == null) { c = maxPrice(b.money, z, live); caps.set(k, c) } return c }
  const investor = b.purpose === 'invest', mixed = b.purpose === 'both' || b.purpose === 'househack', kids = b.household === 'kids' || b.household === 'planning' || b.household === 'multigen'
  const w: Record<Priority, number> = investor
    ? { safety: 1, schools: .6, walk: .5, value: 1, growth: 2, cashflow: 2.5, climate: 1, quiet: 0, commute: 0, community: .3, taxes: .5 }
    : { safety: 2, schools: kids ? 2 : .7, walk: .8, value: 1.5, growth: mixed ? 1.5 : 1, cashflow: mixed ? 1.5 : 0, climate: 1, quiet: 0, commute: .7, community: .7, taxes: .5 }
  if (b.purpose !== 'home') { if (b.strategy === 'cashflow') { w.cashflow += 2; w.growth *= .5 } if (b.strategy === 'appreciation') { w.growth += 2; w.cashflow *= .5 } }
  b.priorities.forEach((p, i) => { w[p] += 4 - i * .6 })
  const total = Object.values(w).reduce((a, c) => a + c, 0)

  const score = (z: Zip): Scored => {
    const c = cap(z), r = rentOf(z), gy = r && z.value ? r.rent * 1200 / z.value : null
    const net = gy == null ? null : gy * .6 - (z.taxRate ?? 1)       // quick net-yield proxy used only for ranking
    const vals: Record<Priority, { s: number|null; d: string }> = {
      safety: { s: inv(mean(rank('violent', z.violent), rank('property', z.property))), d: z.violent == null ? 'No FBI data' : `${num(z.violent)} violent crimes per 100k (${z.crimeLevel} rate)` },
      schools: { s: mean(rank('math', z.math), rank('reading', z.reading)), d: z.math == null ? 'No data' : `County math ${num(z.math, 1)}, reading ${num(z.reading, 1)} (3.0 = at grade)` },
      walk: { s: rank('walk', z.walk), d: z.walk == null ? 'No data' : `EPA walkability ${num(z.walk, 1)} of 20` },
      value: { s: z.value == null || !c ? null : Math.max(0, Math.min(100, 115 - 65 * (z.value / c) ** 2)), d: `Typical home ${usdK(z.value)}, your ceiling here ${usdK(c)}` },
      growth: { s: mean(rank('cagr10', z.cagr10), rank('cagr5', z.cagr5), rank('forecast', z.forecast), inv(rank('vol', z.vol))), d: `${spct(z.cagr10 ?? z.cagr5)} a year, forecast ${spct(z.forecast)}` },
      cashflow: { s: net == null ? null : Math.max(0, Math.min(100, (net + 1) * 16)), d: r ? `${usd(r.rent)} rent, ${pct(gy)} gross yield (${r.src})` : 'No rent data' },
      climate: { s: z.risk == null ? null : 100 - Math.max(z.risk * .5, ...[z.flood, z.fire, z.hurricane, z.tornado, z.quake].map(x => (x ?? 0) * .9)), d: z.risk == null ? 'No data' : `FEMA county risk percentile ${num(z.risk)}` },
      quiet: { s: mean(inv(rank('walk', z.walk)), inv(rank('pop', z.pop))), d: z.pop == null ? 'No data' : `${num(z.pop)} residents` },
      commute: { s: inv(rank('commute', z.commute)), d: z.commute == null ? 'No data' : `${num(z.commute)} minute average commute` },
      community: { s: mean(rank('ownerOcc', z.ownerOcc), inv(rank('vacancy', z.vacancy))), d: z.ownerOcc == null ? 'No data' : `${num(z.ownerOcc)}% owner-occupied, ${num(z.vacancy)}% vacant` },
      taxes: { s: inv(rank('taxRate', z.taxRate)), d: z.taxRate == null ? 'No data' : `${pct(z.taxRate, 2)} effective property tax` },
    }
    let sum = 0, have = 0
    const parts = (Object.keys(w) as Priority[]).filter(k => w[k] > 0).map(k => { const s = vals[k].s; if (s != null) { sum += s * w[k]; have += w[k] } return { key: k as string, label: PRIORITIES[k].label, score: s ?? -1, weight: w[k] / total, detail: vals[k].d } }).sort((a, b) => b.weight - a.weight)
    const missing = 1 - have / total
    const s = have ? sum / have : 0
    const good = parts.filter(p => p.score >= 65).sort((a, b) => b.score * b.weight - a.score * a.weight), bad = parts.filter(p => p.score >= 0 && p.score < 35).sort((a, b) => (100 - b.score) * b.weight - (100 - a.score) * a.weight)
    const cautions = bad.slice(0, 2).map(p => p.detail)
    if ((z.flood ?? 0) >= 90) cautions.push('High county flood risk: check the flood zone for each address')
    if (z.vol != null && (rank('vol', z.vol) ?? 0) > 90) cautions.push('Prices here swing more than most')
    return { zip: z, score: Math.round(s * (1 - missing * .35)), parts, reasons: good.slice(0, 3).map(p => p.detail), cautions: [...new Set(cautions)].slice(0, 3), missing }
  }
  return { cap, score, weights: w }
}
export function rankAll(core: Core, b: Brief): Scored[] {
  const s = makeScorer(core, b)
  return core.zips.filter(z => (z.pop == null || z.pop >= 500) && passesHard(z, b, s.cap(z))).map(s.score).sort((a, b) => b.score - a.score || (b.zip.pop ?? 0) - (a.zip.pop ?? 0))
}
export function countMatches(core: Core, b: Brief) { const s = makeScorer(core, b); let n = 0; for (const z of core.zips) if (passesHard(z, b, s.cap(z))) n++; return n }

export type Scope = 'zip'|'city'|'county'|'metro'
export interface Group { key: string; name: string; sub: string; score: number; best: Scored; members: Scored[]; value: number|null; yoy: number|null }
export function groupBy(list: Scored[], scope: Exclude<Scope,'zip'>): Group[] {
  const m = new Map<string, Scored[]>()
  for (const s of list) { const z = s.zip, k = scope === 'city' ? `${z.city}, ${z.state}` : scope === 'county' ? (z.county ? `${z.county}, ${z.state}` : null) : z.metro; if (!k) continue; const a = m.get(k); a ? a.push(s) : m.set(k, [s]) }
  return [...m].map(([key, members]) => {
    const wt = (f: (s: Scored) => number|null) => { let a = 0, n = 0; for (const s of members) { const v = f(s), p = s.zip.pop ?? 1; if (v != null) { a += v * p; n += p } } return n ? a / n : null }
    return { key, name: key, sub: `${members.length} matching ZIP${members.length > 1 ? 's' : ''}`, score: Math.round(wt(s => s.score) ?? 0), best: members[0], members, value: wt(s => s.zip.value), yoy: wt(s => s.zip.yoy) }
  }).sort((a, b) => b.score - a.score || b.members.length - a.members.length)
}
