import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Listing } from '../lib/types'
import { buildBookmarklet, mergeListings, parseClip, portalLinks, rentcastUsage, searchRentcast } from './listings'
import { toResults } from './geocode'
import { aerialUrl } from './imagery'
import { floodLabel } from './point'

const clip = (o: object) => encodeURIComponent(JSON.stringify({ v: 1, ...o }))
const listing = (o: Partial<Listing>): Listing => ({
  id: 'x', source: 'manual', address: '1 A St', city: 'Austin', state: 'TX', zip: '78704', lat: null, lng: null, price: null, beds: null, baths: null, sqft: null,
  lotSqft: null, yearBuilt: null, type: null, hoa: null, dom: null, listedDate: null, status: null, photos: [], url: null, addedAt: 0, ...o,
})

describe('parseClip', () => {
  it('reads structured fields, encoded or already decoded', () => {
    const p = { u: 'https://www.example.com/home/1', a: '12 Oak St', c: 'Austin', s: 'Texas', z: '78704-1234', la: '30.25', lo: '-97.75', p: '$450,000', b: '3', ba: '2.5', q: '1,850', y: 1998, k: 'SingleFamilyResidence', i: ['https://img.example.com/a.jpg'] }
    const want = { source: 'clip', address: '12 Oak St', city: 'Austin', state: 'TX', zip: '78704', lat: 30.25, lng: -97.75, price: 450000, beds: 3, baths: 2.5, sqft: 1850, yearBuilt: 1998, type: 'Single Family', photos: ['https://img.example.com/a.jpg'] }
    expect(parseClip(clip(p))).toMatchObject(want)
    expect(parseClip(JSON.stringify(p))).toMatchObject(want)
  })
  it('falls back to the title and description', () => {
    expect(parseClip(clip({ u: 'https://www.example.com/1', t: '12 Oak St, Unit 4, Austin, TX 78704 | Portal', x: 'For sale: $399,000, 2 beds, 1.5 baths, 1,020 sq ft condo built in 1984' })))
      .toMatchObject({ address: '12 Oak St, Unit 4', city: 'Austin', state: 'TX', zip: '78704', price: 399000, beds: 2, baths: 1.5, sqft: 1020, yearBuilt: 1984, type: 'Condo' })
  })
  it('drops unsafe URLs and markup', () => {
    const l = parseClip(clip({ a: '1 <img src=x onerror=alert(1)> St', u: 'javascript:alert(1)', i: ['http://a.com/x.jpg', 'data:image/png;base64,AA', 'https://localhost/x', 'https://10.0.0.1/x', 'https://u:p@a.com/x', 5, null, 'https://ok.com/x.jpg', 'https://ok.com/x.jpg'] }))!
    expect(l.url).toBeNull()
    expect(l.photos).toEqual(['https://ok.com/x.jpg'])
    expect(l.address).not.toMatch(/[<>]/)
  })
  it('bounds sizes and rejects out-of-range numbers', () => {
    const l = parseClip(clip({ a: 'x'.repeat(5000), x: 'y'.repeat(9000), p: -5, b: 1e9, la: 999, lo: -97, y: 3, i: Array.from({ length: 500 }, (_, n) => `https://a.com/${n}.jpg`) }))!
    expect(l.address).toHaveLength(150)
    expect(l.description!.length).toBeLessThanOrEqual(1200)
    expect(l.photos).toHaveLength(30)
    expect(l).toMatchObject({ price: null, beds: null, lat: null, lng: null, yearBuilt: null })
  })
  it('returns null for junk', () => {
    for (const d of ['', 'nope', '%E0%A4%A', '[]', 'null', '5', clip({}), clip({ t: 'hello' }), 'a'.repeat(200_000)]) expect(parseClip(d)).toBeNull()
  })
})

describe('bookmarklet', () => {
  const run = (scripts: unknown[], meta: Record<string, string>, imgs: object[] = []) => {
    const src = decodeURIComponent(buildBookmarklet('https://me.github.io/app/#/x').slice('javascript:'.length))
    const open = vi.fn((_url: string) => ({}))
    const document = {
      title: 'fallback',
      querySelector: (s: string) => { const k = /property="([^"]+)"/.exec(s)?.[1]; return k && meta[k] ? { getAttribute: () => meta[k] } : null },
      querySelectorAll: (s: string) => (s === 'img' ? imgs : scripts.map(x => ({ textContent: typeof x === 'string' ? x : JSON.stringify(x) }))),
    }
    new Function('document', 'location', 'window', src)(document, { href: 'https://portal.com/12-oak-st', pathname: '/12-oak-st' }, { open })
    const url = open.mock.calls[0][0]
    expect(url.startsWith('https://me.github.io/app/#/clip?d=')).toBe(true)
    return parseClip(url.split('?d=')[1])
  }
  const home = { '@type': 'SingleFamilyResidence', address: { streetAddress: '12 Oak St', addressLocality: 'Austin', addressRegion: 'TX', postalCode: '78704' }, numberOfBedrooms: 3, floorSize: { value: 1500 } }
  const other = { '@type': 'House', address: { streetAddress: '99 Elm Ave', addressLocality: 'Austin', addressRegion: 'TX' }, offers: { price: 1 }, numberOfBedrooms: 9 }
  it('round-trips the page the user is on, not a neighbouring listing', () => {
    const l = run(['{bad json', { '@graph': [other, { '@type': 'RealEstateListing', offers: { price: 450000 }, mainEntity: home }] }],
      { 'og:title': '12 Oak St, Austin, TX 78704', 'og:image': 'https://img.portal.com/1.jpg' },
      [{ naturalWidth: 900, naturalHeight: 600, currentSrc: 'https://img.portal.com/2.jpg', getBoundingClientRect: () => ({ width: 400 }), closest: () => null },
        { naturalWidth: 40, naturalHeight: 40, currentSrc: 'https://img.portal.com/icon.jpg', getBoundingClientRect: () => ({ width: 40 }), closest: () => null }])
    expect(l).toMatchObject({ address: '12 Oak St', beds: 3, sqft: 1500, url: 'https://portal.com/12-oak-st', photos: ['https://img.portal.com/1.jpg', 'https://img.portal.com/2.jpg'], price: 450000 })
  })
})

it('mergeListings joins the same home and keeps separate units apart', () => {
  const out = mergeListings(
    [listing({ id: 'r1', address: '12 North Oak Street, Unit 4', price: 5, yearBuilt: 1990 })],
    [listing({ id: 'z1', address: '12 N Oak St #4', price: 6, beds: 3, photos: ['p'] }), listing({ id: 'z2', address: '12 N Oak St #5' })],
  )
  expect(out).toHaveLength(2)
  expect(out[0]).toMatchObject({ id: 'r1', price: 5, beds: 3, yearBuilt: 1990, photos: ['p'] })
})

it('portalLinks builds filtered URLs', () => {
  const l = Object.fromEntries(portalLinks({ city: 'San Antonio', state: 'TX', zip: '78204', priceMax: 455_500, beds: 3 }).map(p => [p.id, p.url]))
  expect(l.redfin).toBe('https://www.redfin.com/zipcode/78204/filter/max-price=455k,min-beds=3')
  expect(l.realtor).toBe('https://www.realtor.com/realestateandhomes-search/78204/beds-3/price-na-455500')
  expect(l.trulia).toBe('https://www.trulia.com/for_sale/78204_zip/3p_beds/0-455500_price/')
  expect(JSON.parse(new URL(l.zillow).searchParams.get('searchQueryState')!).filterState).toEqual({ price: { max: 455500 }, beds: { min: 3 } })
  expect(portalLinks({}).every(p => p.url.startsWith('https://'))).toBe(true)
})

describe('searchRentcast', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('sends the documented query, maps results, counts and caches', async () => {
    const fetch = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify([{
      id: 'a', addressLine1: '1 Main St', city: 'Austin', state: 'TX', zipCode: '78704', price: 300000, bedrooms: 3, propertyType: 'Condo', hoa: { fee: 90 },
      history: { '2026-02-01': { event: 'Sale Listing', price: 300000 }, '2026-01-01': { event: 'Sale Listing', price: 320000 } },
    }])))
    vi.stubGlobal('fetch', fetch)
    const before = rentcastUsage().calls, q = { zip: '78704', priceMax: 400000, beds: 2, types: ['Condo' as const] }
    const r = await searchRentcast('k', q)
    expect(r.error).toBeNull()
    expect(r.data[0]).toMatchObject({ hoa: 90, photos: [], priceHistory: [{ price: 320000 }, { price: 300000 }] })
    const p = new URL(fetch.mock.calls[0][0]).searchParams
    expect([p.get('price'), p.get('bedrooms'), p.get('propertyType'), p.get('status')]).toEqual(['*:400000', '2:*', 'Condo', 'Active'])
    expect((await searchRentcast('k', q)).cached).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(rentcastUsage().calls).toBe(before + 1)
  })
  it('explains missing and rejected keys', async () => {
    expect((await searchRentcast('', { zip: '10001' })).error?.kind).toBe('nokey')
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }))
    expect((await searchRentcast('bad', { zip: '10001' })).error?.kind).toBe('badkey')
  })
})

it('geocoder never returns a different house than the one asked for', () => {
  const f = (housenumber: string, street: string, type = 'house') => ({ properties: { type, housenumber, street, name: type === 'street' ? street : undefined, city: 'Nashua', state: 'New Hampshire', postcode: '03060', countrycode: 'US' }, geometry: { coordinates: [-71, 42] as [number, number] } })
  const r = toResults([f('221', 'Main Street'), f('31', 'Elm Street'), f('221', 'Elm Street'), f('', 'Elm Street', 'street')], '221 Elm St, Nashua, NH')
  expect(r.map(x => [x.kind, x.label])).toEqual([['address', '221 Elm Street, Nashua, NH 03060'], ['street', 'Elm Street, Nashua, NH 03060']])
})

it('aerial box covers the requested ground width with square pixels', () => {
  const [x0, y0, x1, y1] = new URL(aerialUrl(60, -150, 200, 800, 400)).searchParams.get('bbox')!.split(',').map(Number)
  expect(x1 - x0).toBeCloseTo(400, 0) // cos 60 = 0.5
  expect((x1 - x0) / (y1 - y0)).toBeCloseTo(2, 2)
})

it('floodLabel', () => {
  expect(floodLabel('AE', null)).toMatch(/High/)
  expect(floodLabel('X', '0.2 PCT ANNUAL CHANCE FLOOD HAZARD')).toMatch(/Moderate/)
  expect(floodLabel('AREA NOT INCLUDED', null)).toMatch(/Not mapped/)
})
