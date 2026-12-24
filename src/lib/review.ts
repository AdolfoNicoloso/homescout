/** The verdict on one home. Pure: same inputs, same answer. Unknown facts stay 'unknown' and are never assumed. */
import type { Brief, Listing, PointFacts, Zip } from './types'
import { dti, invest, maxPrice, payment } from './finance'
import { growthOf, rentOf } from './score'
import { miles, num, pct, usd } from './format'

export type Want = 'must' | 'nice'
/** Features a buyer can ask for, with the listing words that show them. */
export const FEATURES: Record<string, { label: string; re: RegExp }> = {
  garage: { label: 'Garage', re: /garages?|(?:attached|detached) parking/ }, yard: { label: 'Yard', re: /(?:back|front|side|fenced|private|large|big)\s?-?yard|yard|fenced lot/ },
  pool: { label: 'Pool', re: /(?:swimming |heated |private |in-?ground )?pool(?! table)/ }, basement: { label: 'Basement', re: /basement/ },
  ac: { label: 'Central air', re: /central (?:air|a\/?c|cooling)|central heat(?:ing)? (?:and|&) air/ }, fireplace: { label: 'Fireplace', re: /fireplaces?|wood stove/ },
  office: { label: 'Home office', re: /(?:home |private )?office|\bstudy\b|\bden\b/ }, laundry: { label: 'Laundry inside', re: /laundry (?:room|in unit|inside)|in-?unit laundry|washer(?: and| &|\/| ?,)? ?dryer/ },
  onestory: { label: 'Single story', re: /single[- ](?:story|level)|one[- ](?:story|level)|1[- ]story|\branch(?:-style)?\b|stories:? 1\b/ },
  kitchen: { label: 'Updated kitchen', re: /(?:updated|remodeled|renovated|new|gourmet|chef'?s) kitchen/ }, adu: { label: 'Guest unit or ADU', re: /\badu\b|guest (?:house|suite|quarters)|in-?law|accessory dwelling|casita/ },
  outdoor: { label: 'Deck or patio', re: /\bdeck\b|patio|porch|balcony/ }, water: { label: 'Waterfront', re: /water-?front|lake-?front|beach-?front|ocean-?front|river-?front/ },
  solar: { label: 'Solar', re: /solar/ }, nohoa: { label: 'No HOA', re: /no hoa/ },
}
export const featureLabel = (k: string) => FEATURES[k]?.label ?? k
const esc = (s: string) => s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** true = the listing says so, false = it says not, null = not mentioned. */
export function hasFeature(k: string, l: Listing): boolean | null {
  if (k === 'nohoa' && l.hoa != null) return l.hoa === 0
  const t = `${l.text ?? ''}\n${l.description ?? ''}`.toLowerCase(), w = FEATURES[k]?.re.source ?? `\\b${esc(k)}`
  if (k !== 'nohoa' && new RegExp(`\\b(?:no|without|lacks|lacking)(?: a| an| any)? (?:${w})|(?:${w})\\s*(?:spaces|features|description)?:\\s*(?:no|none|0)\\b`).test(t)) return false
  return new RegExp(w).test(t) ? true : null
}

export type Status = 'pass' | 'warn' | 'fail' | 'unknown' | 'info'
export interface Check { group: 'Money' | 'Your wants' | 'Price' | 'Area and risk' | 'As an investment'; label: string; status: Status; detail: string; hard?: boolean; feature?: string; ask?: string }
export interface Review { tone: 'up' | 'mid' | 'down' | 'none'; title: string; why: string; checks: Check[]; cap: number; asks: string[] }
export interface ReviewInput { l: Listing; price: number | null; b: Brief; wants: Record<string, Want>; answers: Record<string, boolean>; z: Zip | null; live: number | null; rent: number | null; facts?: PointFacts | null; vacancyPct?: number; maintenancePct?: number; mgmtPct?: number }

export function review({ l, price, b, wants, answers, z, live, rent, facts, vacancyPct = 6, maintenancePct = 1, mgmtPct = 8 }: ReviewInput): Review {
  const c: Check[] = [], m = l.hoa != null ? { ...b.money, hoa: l.hoa } : b.money, cap = Math.floor(maxPrice(m, z, live) / 1000) * 1000, p = price ? payment(m, price, z, live) : null
  const over = p ? p.total - m.monthly : 0
  /* Money */
  if (p) {
    c.push({ group: 'Money', label: 'Monthly payment', status: over <= 1 ? 'pass' : over <= m.monthly * .1 ? 'warn' : 'fail', detail: `${usd(p.total)} all in, ${usd(Math.abs(over))} ${over <= 0 ? 'under' : 'over'} your ${usd(m.monthly)} target` })
    if (m.maxPrice && price! > m.maxPrice) c.push({ group: 'Money', label: 'Your price limit', status: 'fail', detail: `${usd(price! - m.maxPrice)} above the ${usd(m.maxPrice)} you set` })
    c.push({ group: 'Money', label: 'Cash at closing', status: 'info', detail: `About ${usd(p.cashToClose)}: ${usd(p.down)} down plus roughly ${usd(p.cashToClose - p.down)} in closing costs` })
    if (p.pmi > 0) c.push({ group: 'Money', label: 'Mortgage insurance', status: 'info', detail: `${usd(p.pmi)} a month, because you put down ${pct(100 - p.ltv, 0)}. It goes away at 20%` })
    const d = dti(p.total, m.income); if (d != null) c.push({ group: 'Money', label: 'Share of income', status: d <= 31 ? 'pass' : d <= 43 ? 'warn' : 'fail', detail: `${pct(d, 0)} of gross income goes to housing, before other debts` })
  }
  if (l.hoa == null) c.push({ group: 'Money', label: 'HOA fee', status: 'unknown', detail: b.money.hoa ? `Not known. Using the ${usd(b.money.hoa)} a month in your numbers` : 'Not known. Counted as $0 for now', ask: 'Is there an HOA, and what does it cost each month?' })
  /* Wants */
  const G = 'Your wants' as const
  const need = (label: string, v: number | null, min: number | null, f: (n: number) => string, ask: string) => { if (min) c.push({ group: G, label, hard: true, status: v == null ? 'unknown' : v >= min ? 'pass' : 'fail', detail: v == null ? `You want ${f(min)} or more. Not known yet` : `${f(v)}, you want ${f(min)} or more`, ask }) }
  need('Bedrooms', l.beds, b.beds, n => num(n), 'How many bedrooms are there?'); need('Bathrooms', l.baths, b.baths, n => num(n, 1), 'How many bathrooms are there?')
  need('Size', l.sqft, b.minSqft, n => `${num(n)} sq ft`, 'What is the living area?'); need('Year built', l.yearBuilt, b.newerThan, n => String(n), 'When was it built?')
  if (b.types.length) c.push({ group: G, label: 'Property type', hard: true, status: !l.type ? 'unknown' : (b.types as string[]).includes(l.type) ? 'pass' : 'fail', detail: l.type ? (b.types as string[]).includes(l.type) ? l.type : `${l.type}, you want ${b.types.join(' or ')}` : `You want ${b.types.join(' or ')}. Not known yet`, ask: 'What type of property is it?' })
  for (const [k, w] of Object.entries(wants)) {
    const said = hasFeature(k, l), v = answers[k] ?? said, label = featureLabel(k)
    c.push({ group: G, label, feature: k, hard: w === 'must', status: v == null ? 'unknown' : v ? 'pass' : w === 'must' ? 'fail' : 'warn', ask: k === 'nohoa' ? 'Is there an HOA?' : `Does it have this: ${label.toLowerCase()}?`,
      detail: `${w === 'must' ? 'Must have' : 'Nice to have'}. ${v == null ? 'The listing does not say' : answers[k] != null ? `You marked this ${v ? 'yes' : 'no'}` : v ? 'Mentioned in the listing' : 'The listing says no'}` })
  }
  /* Price */
  const sf = price && l.sqft ? price / l.sqft : null
  if (sf && z?.ppsf) { const g = (sf / z.ppsf - 1) * 100; c.push({ group: 'Price', label: 'Price per square foot', status: g <= 10 ? 'pass' : 'warn', detail: `${usd(sf)}, ${pct(Math.abs(g), 0)} ${g <= 0 ? 'below' : 'above'} the ${usd(z.ppsf)} median for sales in ${z.zip}${g < -30 ? '. A gap this big often means condition problems' : ''}` }) }
  if (l.dom != null && z?.dom) c.push({ group: 'Price', label: 'Time on market', status: 'info', detail: `${num(l.dom)} days, against a local median of ${num(z.dom)}. ${l.dom > z.dom * 1.5 ? 'You may have room to negotiate' : l.dom < z.dom * .5 ? 'Still fresh, so expect less room' : 'About normal'}` })
  if (z?.saleToList) c.push({ group: 'Price', label: 'Typical discount', status: 'info', detail: `Homes in ${z.zip} sell for ${pct(z.saleToList)} of asking on average` })
  /* Area */
  const A = 'Area and risk' as const, zone = facts?.floodZone ?? null, highFlood = !!zone && /^(A|V)/.test(zone) && zone !== 'AREA NOT INCLUDED', breaks = new Set(b.dealbreakers)
  c.push({ group: A, label: 'Flood zone', hard: breaks.has('flood'), status: !zone ? 'unknown' : highFlood ? breaks.has('flood') ? 'fail' : 'warn' : 'pass', detail: zone ? `Zone ${zone}. ${facts?.floodLabel ?? ''}${highFlood ? '. Lenders usually require flood insurance' : ''}` : facts === undefined ? 'Checking FEMA’s map' : 'No FEMA answer for this address. Check msc.fema.gov', ask: 'Is the home in a FEMA flood zone, and has it ever flooded?' })
  if (z) {
    const w = b.where
    if (w.mode === 'states' && w.states.length && !w.states.includes(z.state)) c.push({ group: A, label: 'Location', status: 'warn', detail: `${z.state} is not one of the states you picked` })
    if (w.mode === 'near' && w.place) { const d = miles(w.place, l.lat != null && l.lng != null ? { lat: l.lat, lng: l.lng } : z); c.push({ group: A, label: 'Distance', status: d <= w.radius ? 'pass' : 'warn', detail: `${num(d)} miles from ${w.place.label}, you chose ${w.radius}` }) }
    if (z.violent != null) { const local = z.crimeLevel !== 'state', bad = local && z.violent > 600; c.push({ group: A, label: 'Violent crime', hard: breaks.has('highcrime'), status: !local ? 'info' : bad ? breaks.has('highcrime') ? 'fail' : 'warn' : 'pass', detail: `${num(z.violent)} per 100,000 people a year, ${local ? `${z.crimeLevel}-wide` : 'state average only, no local figure'}` }) }
    if (z.taxRate != null) c.push({ group: A, label: 'Property tax', hard: breaks.has('hightax'), status: z.taxRate > 2 ? breaks.has('hightax') ? 'fail' : 'warn' : 'pass', detail: `${pct(z.taxRate, 2)} of value a year in ${z.zip}. A new owner’s bill can be higher` })
    if (z.yoy != null) c.push({ group: A, label: 'Local prices', hard: breaks.has('falling'), status: z.yoy < 0 ? breaks.has('falling') ? 'fail' : 'warn' : 'pass', detail: `${z.yoy < 0 ? 'Down' : 'Up'} ${pct(Math.abs(z.yoy))} over the past year` })
    for (const [k, n] of [['fire', 'Wildfire'], ['hurricane', 'Hurricane'], ['tornado', 'Tornado'], ['quake', 'Earthquake']] as const) if ((z[k] ?? 0) >= 90) c.push({ group: A, label: n, hard: breaks.has(k), status: breaks.has(k) ? 'fail' : 'warn', detail: `County risk is higher than ${num(Math.min(99, z[k]!))}% of the US. Get an insurance quote before you offer` })
  }
  /* Investment */
  if (b.purpose !== 'home' && price) {
    const I = 'As an investment' as const
    if (rent) {
      const r = invest({ price, rent, m, zip: z, liveRate: live, vacancyPct, maintenancePct, mgmtPct, appreciationPct: z ? growthOf(z) : 3, rentGrowthPct: 2.5, years: Math.max(b.horizon, 10) })
      const src = z && rent === rentOf(z)?.rent ? ` at ${usd(rent)} rent, the typical figure for ${z.zip}` : ` at ${usd(rent)} rent`
      c.push({ group: I, label: 'Monthly cash flow', status: r.cashflow >= 0 ? 'pass' : b.strategy === 'cashflow' ? 'fail' : 'warn', detail: `${usd(r.cashflow)}${src}, after vacancy, upkeep and management` })
      c.push({ group: I, label: 'Cap rate', status: 'info', detail: `${pct(r.capRate)}. Rent would need to be ${usd(r.breakEvenRent)} to break even` })
    } else c.push({ group: I, label: 'Monthly cash flow', status: 'unknown', detail: 'No rent figure for this ZIP. Enter one under Try an offer', ask: 'What rent do similar homes nearby get?' })
  }

  /* Verdict */
  const deal = c.filter(x => x.status === 'fail' && x.hard), money = c.filter(x => x.group === 'Money' && (x.status === 'fail' || (x.status === 'warn' && x.label === 'Monthly payment'))), other = c.filter(x => x.status === 'fail' && !x.hard && x.group !== 'Money'), open = c.filter(x => x.status === 'unknown' && x.hard), warns = c.filter(x => x.status === 'warn')
  const names = (a: Check[]) => a.slice(0, 3).map(x => x.label.toLowerCase()).join(', '), gap = price ? (1 - cap / price) * 100 : 0
  const out = (tone: Review['tone'], title: string, why: string): Review => ({ tone, title, why, checks: c, cap, asks: [...new Set(c.filter(x => x.status === 'unknown' && x.ask).map(x => x.ask!))] })
  if (deal.length) return out('down', 'Not a match', `It misses ${deal.length === 1 ? 'something you ruled out or must have' : `${deal.length} things you ruled out or must have`}: ${names(deal)}.${price && cap < price ? ` It is also over your budget: ${usd(cap)} is the most that stays on target.` : ''}`)
  if (!price) {
    const typical = z?.value ?? null, far = typical != null && typical > cap * 1.15
    return out(far ? 'mid' : 'none', far ? 'Probably over your budget' : 'Add the asking price', `${typical != null ? `A typical home in ${z!.zip} is worth ${usd(typical)}, and` : 'Nothing rules it out so far, and'} the most you could pay here and stay on target is ${usd(cap)}. Add the asking price for a real verdict.`)
  }
  if (money.length) return cap >= price * .9 && cap < price ? out('mid', `Worth it at ${usd(cap)} or less`, `At ${usd(price)} the payment is over your target. You would need about ${pct(gap, gap < 1 ? 1 : 0)} off.${open.length ? ` Also confirm: ${names(open)}.` : ''}`)
    : cap < price ? out('down', 'Over your budget', `The most you could pay and stay on target is ${usd(cap)}, ${pct(gap, 0)} below this price.`) : out('down', 'Too much of your income', `The payment meets your target, but it takes a large share of the income you entered.`)
  if (other.length) return out('down', 'Does not earn enough', `You asked for monthly income, and this loses money at the rent shown.`)
  if (open.length) return out('mid', 'Promising, but confirm first', `It fits your money. Still unknown: ${names(open)}${open.length > 3 ? ` and ${open.length - 3} more` : ''}.`)
  if (warns.length >= 3) return out('mid', 'Worth a look, with trade-offs', `It fits your money and must-haves. Weigh these: ${names(warns)}.`)
  return out('up', 'Strong match', `It fits your money and everything you must have${warns.length ? `. Just weigh: ${names(warns)}` : ''}.`)
}
