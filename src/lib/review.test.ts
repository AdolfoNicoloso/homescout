import { describe, expect, it } from 'vitest'
import { parseAddress, parseDetails, parseLink, refresh, splitPaste, toListing } from '../live/link'
import { parseClip } from '../live/listings'
import { hasFeature, review, type ReviewInput } from './review'
import { payment } from './finance'
import { defaultBrief } from './store'
import type { Zip } from './types'

const cities = (s: string) => ({ TX: ['Austin', 'Fort Worth', 'Worth'], WI: ['Waukesha'], MN: ['Saint Paul'], NY: ['New York'] })[s] ?? []
const at = (u: string) => { const r = parseLink(u, cities)!; return [r.site, r.address, r.city, r.state, r.zip] }
describe('parseLink', () => {
  it('reads each site’s link format', () => {
    expect(at('https://www.zillow.com/homedetails/1100-Congress-Ave-Austin-TX-78701/29384756_zpid/?utm_source=x')).toEqual(['Zillow', '1100 Congress Ave', 'Austin', 'TX', '78701'])
    expect(at('https://www.zillow.com/homedetails/200-W-7th-St-APT-4-Fort-Worth-TX-76102/1_zpid/')).toEqual(['Zillow', '200 W 7th St Apt 4', 'Fort Worth', 'TX', '76102'])
    expect(at('https://www.redfin.com/TX/Austin/1100-Congress-Ave-78701/home/31100000')).toEqual(['Redfin', '1100 Congress Ave', 'Austin', 'TX', '78701'])
    expect(at('https://www.redfin.com/NY/New-York/350-5th-Ave-10118/unit-12B/home/1')).toEqual(['Redfin', '350 5th Ave Unit 12B', 'New York', 'NY', '10118'])
    expect(at('https://www.realtor.com/realestateandhomes-detail/1100-Congress-Ave_Austin_TX_78701_M71234-56789')).toEqual(['Realtor.com', '1100 Congress Ave', 'Austin', 'TX', '78701'])
    expect(at('https://www.homes.com/property/1100-congress-ave-austin-tx/abc123xyz/')).toEqual(['Homes.com', '1100 Congress Ave', 'Austin', 'TX', ''])
    expect(at('https://www.trulia.com/home/1100-congress-ave-austin-tx-78701-29384756')).toEqual(['Trulia', '1100 Congress Ave', 'Austin', 'TX', '78701'])
  })
  it('reads the reported Ventura link', () => {
    expect(at('https://www.zillow.com/homedetails/87-W-Shoshone-St-Ventura-CA-93001/61287897_zpid/')).toEqual(['Zillow', '87 W Shoshone St', 'Ventura', 'CA', '93001'])
  })
  it('falls back to the street word when the city is unknown, and strips tracking', () => {
    expect(at('zillow.com/homedetails/12-Oak-Ln-Smallville-KS-67524/1_zpid/')).toEqual(['Zillow', '12 Oak Ln', 'Smallville', 'KS', '67524'])
    expect(parseLink('https://www.redfin.com/TX/Austin/1-A-St-78701/home/3?utm=1#x')!.url).toBe('https://www.redfin.com/TX/Austin/1-A-St-78701/home/3')
  })
  it('admits when a link has no address, and refuses non-links', () => {
    expect(at('https://redf.in/abC123').slice(1)).toEqual(['', '', '', ''])
    expect(at('https://www.zillow.com/austin-tx/').slice(1)).toEqual(['', '', '', ''])
    for (const bad of ['javascript:alert(1)', 'hello there', 'https://user:pw@zillow.com/x', 'http://localhost/1-a-st-austin-tx-78701']) expect(parseLink(bad)).toBeNull()
  })
})
const TEXT = `Check out this home https://www.zillow.com/homedetails/12-Oak-St-Waukesha-WI-53186/1_zpid/
$362,000
3
beds
2.5
baths
1,850
sqft
12 Oak St, Waukesha, WI 53186
Est.: $2,480/mo
Zestimate®: $371,400
Single Family Residence
Built in 1994
7,405 sqft lot
$196/sqft
$45/mo HOA
What's special: FENCED BACKYARD, attached garage, finished basement. No pool.
9 days on Zillow
Similar homes
$999,000 5 beds with pool, waterfront`
describe('copied listing text', () => {
  it('reads the stated facts and ignores estimates and other homes', () => {
    expect(parseDetails(TEXT)).toEqual({ price: 362000, beds: 3, baths: 2.5, sqft: 1850, lotSqft: 7405, yearBuilt: 1994, type: 'Single Family', hoa: 45, dom: 9 })
  })
  it('never invents', () => { expect(Object.values(parseDetails('Lovely place near the park')).every(v => v === null)).toBe(true) })
  it('handles yearly and absent HOA fees', () => {
    expect(parseDetails('HOA dues: $600 annually').hoa).toBe(50); expect(parseDetails('Great house, no HOA').hoa).toBe(0); expect(parseDetails('HOA fee $210 monthly').hoa).toBe(210)
  })
  it('skips price cuts and estimates that come first', () => { expect(parseDetails('Est. $410,000\nWas $450,000\nNow $425,000').price).toBe(425000) })
  it('finds the link and a typed address', () => {
    expect(splitPaste(TEXT).link).toBe('https://www.zillow.com/homedetails/12-Oak-St-Waukesha-WI-53186/1_zpid/')
    expect(parseAddress('12 Oak St, Waukesha, WI 53186')).toEqual({ address: '12 Oak St', city: 'Waukesha', state: 'WI', zip: '53186' })
    expect(parseAddress('12 Oak St Apt 4, Waukesha, WI')).toEqual({ address: '12 Oak St Apt 4', city: 'Waukesha', state: 'WI', zip: '' })
  })
  it('adds clipped facts to a home saved from a bare link', () => {
    const old = toListing({ address: '12 Oak St', city: 'Waukesha', state: 'WI', zip: '53186' }, 'https://www.zillow.com/x'), n = { ...old, url: null, price: 362000, photos: ['https://a.com/1.jpg'] }
    expect(refresh(old, n)).toMatchObject({ url: 'https://www.zillow.com/x', price: 362000, photos: ['https://a.com/1.jpg'] }); expect(refresh(n, old)).toMatchObject({ price: 362000, photos: ['https://a.com/1.jpg'] })
  })
  it('gives the clipper and a pasted link the same id', () => {
    const a = toListing(parseLink('https://www.zillow.com/homedetails/12-Oak-St-Waukesha-WI-53186/1_zpid/', cities)!, null)
    expect(parseClip(JSON.stringify({ a: '12 Oak Street', c: 'Waukesha', s: 'WI', z: '53186', p: '362000' }))!.id).toBe(a.id)
  })
})
const l = toListing({ address: '12 Oak St', city: 'Waukesha', state: 'WI', zip: '53186' }, null, TEXT)
it('detects features with negation', () => {
  expect(['garage', 'yard', 'basement', 'pool', 'water', 'solar', 'fenced'].map(k => hasFeature(k, l))).toEqual([true, true, true, false, null, null, true])
})
const z = { zip: '53186', city: 'Waukesha', state: 'WI', taxRate: 1.3, ppsf: 210, dom: 20, yoy: 5, violent: 115, crimeLevel: 'city', saleToList: 101, medRent: 1500, cagr10: 6, tornado: 50, lat: 43, lng: -88 } as unknown as Zip
const safe = { floodZone: 'X', floodLabel: 'Minimal flood risk', walk: null, transit: null, tract: null }
const run = (o: Partial<ReviewInput> = {}) => review({ l, price: l.price, b: defaultBrief, wants: {}, answers: {}, z, live: 7.15, rent: 1500, facts: safe, ...o })
describe('review', () => {
  it('passes a home that fits', () => { expect(run({ price: 330000, wants: { garage: 'must' } })).toMatchObject({ tone: 'up', title: 'Strong match' }) })
  it('uses this home’s own HOA in the payment', () => {
    const d = run().checks.find(x => x.label === 'Monthly payment')!.detail
    expect(d).toContain(Math.round(payment({ ...defaultBrief.money, hoa: 45 }, 362000, z, 7.15).total).toLocaleString('en-US'))
  })
  it('names the price that would work, and that price does work', () => {
    const r = run({ price: 440000 }); expect(['mid', 'down']).toContain(r.tone); expect(r.why + r.title).toContain(r.cap.toLocaleString('en-US'))
    expect(payment({ ...defaultBrief.money, hoa: 45 }, r.cap, z, 7.15).total).toBeLessThanOrEqual(defaultBrief.money.monthly)
    expect(run({ price: 900000 })).toMatchObject({ tone: 'down', title: 'Over your budget' })
  })
  it('never calls a home over the monthly target a strong match', () => {
    for (let price = 300000; price <= 700000; price += 5000) {
      const r = run({ price }), over = payment({ ...defaultBrief.money, hoa: 45 }, price, z, 7.15).total > defaultBrief.money.monthly + 1
      expect(r.tone === 'up').toBe(!over); if (over) expect(r.cap).toBeLessThan(price)
    }
    expect(run({ price: 900000, wants: { pool: 'must' } }).why).toContain('also over your budget')
  })
  it('rules out missing must-haves and dealbreakers, not nice-to-haves', () => {
    expect(run({ price: 330000, wants: { pool: 'must' } })).toMatchObject({ title: 'Not a match' }); expect(run({ price: 330000, wants: { pool: 'nice' } }).tone).toBe('up')
    const ae = { ...safe, floodZone: 'AE' }
    expect(run({ price: 330000, facts: ae, b: { ...defaultBrief, dealbreakers: ['flood'] } }).tone).toBe('down'); expect(run({ price: 330000, facts: ae }).tone).toBe('up')
  })
  it('says what is unknown rather than guessing, and takes your answer', () => {
    const r = run({ price: 330000, wants: { solar: 'must' } }); expect(r.title).toBe('Promising, but confirm first'); expect(r.asks.join()).toContain('solar')
    expect(run({ price: 330000, wants: { solar: 'must' }, answers: { solar: true } }).tone).toBe('up')
    expect(run({ price: null }).title).toBe('Add the asking price')
    const dear = run({ price: null, z: { ...z, value: 963423 } as Zip }); expect(dear.title).toBe('Probably over your budget'); expect(dear.why).toContain('$963,423')
    expect(run({ price: 330000, facts: null, b: { ...defaultBrief, dealbreakers: ['flood'] } }).tone).toBe('mid')
  })
  it('judges investments on cash flow', () => {
    expect(run({ price: 330000, b: { ...defaultBrief, purpose: 'invest', strategy: 'cashflow' } }).title).toBe('Does not earn enough')
    expect(run().checks.some(c => c.group === 'As an investment')).toBe(false)
  })
})
