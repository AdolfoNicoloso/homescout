import type { Listing, PropertyType } from '../lib/types'
import { LiveError, cacheGet, cacheSet, fetchJson, stateCode } from './http'

export interface ListingQuery {
  zip?: string; lat?: number; lng?: number; radius?: number // miles
  priceMax?: number | null; beds?: number; baths?: number; types?: PropertyType[]; sqftMin?: number | null
}
/** `error` is ready to show to the user; `data` is [] or null when it is set. */
export interface LiveResult<T> { data: T; error: LiveError | null; cached: boolean }

const DAY = 86_400_000
type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function keyed(e: unknown, name: string): LiveError {
  if (!(e instanceof LiveError)) return new LiveError('server', `${name} sent an unexpected response.`)
  if (e.status === 401 || e.status === 403) return new LiveError('badkey', `${name} rejected the API key. Check it in Settings and that its plan is active.`, e.status)
  if (e.status === 429) return new LiveError('quota', `${name} says you have hit your request limit. Try again later.`, 429)
  return e
}

/** Client-side guard so results always respect the query, whatever the provider ignored. Unknown values pass. */
function fits(l: Listing, q: ListingQuery): boolean {
  const atLeast = (v: number | null, min?: number | null) => !min || v === null || v >= min
  return (!q.priceMax || l.price === null || l.price <= q.priceMax) && atLeast(l.beds, q.beds) && atLeast(l.baths, q.baths) && atLeast(l.sqft, q.sqftMin)
    && (!q.types?.length || !l.type || q.types.includes(l.type as PropertyType))
}

const signature = (q: ListingQuery, limit: number) => JSON.stringify([
  q.zip ?? null, q.zip ? null : [q.lat?.toFixed(3), q.lng?.toFixed(3), q.radius ?? 5],
  q.priceMax ?? null, q.beds ?? 0, q.baths ?? 0, [...(q.types ?? [])].sort(), q.sqftMin ?? null, limit,
])

/* ---------- RentCast ---------- */
export const RENTCAST_FREE_CALLS = 50
const CALLS = 'hs.rentcast.calls', LIMIT = 'hs.rentcast.limit'
let memCalls = { month: '', calls: 0 }

/** Successful calls this browser made this calendar month. RentCast's own billing period may start on another day. */
export function rentcastUsage(): { month: string; calls: number; limit: number; left: number } {
  const month = new Date().toISOString().slice(0, 7)
  let calls = memCalls.month === month ? memCalls.calls : 0, limit = RENTCAST_FREE_CALLS
  try {
    const c = obj(JSON.parse(localStorage.getItem(CALLS) ?? 'null'))
    if (c.month === month) calls = Math.max(calls, num(c.calls) ?? 0)
    limit = num(localStorage.getItem(LIMIT)) ?? limit
  } catch { /* storage blocked: memory only */ }
  return { month, calls, limit, left: Math.max(0, limit - calls) }
}
/** RentCast charges for calls past the plan's allowance, so we stop at this number. Raise it only for a paid plan. */
export function setRentcastLimit(n: number): void {
  try { localStorage.setItem(LIMIT, String(Math.max(0, Math.round(n)))) } catch { /* ignore */ }
}
function countCall() {
  const { month, calls } = rentcastUsage()
  memCalls = { month, calls: calls + 1 }
  try { localStorage.setItem(CALLS, JSON.stringify(memCalls)) } catch { /* ignore */ }
}

async function rentcast<T>(key: string, path: string, params: URLSearchParams, empty: T, read: (body: unknown) => T, signal?: AbortSignal): Promise<LiveResult<T>> {
  const fail = (error: LiveError): LiveResult<T> => ({ data: empty, error, cached: false })
  const cacheKey = `rc:${path}?${params}`
  const hit = cacheGet<T>(cacheKey, DAY, 'local')
  if (hit !== undefined) return { data: hit, error: null, cached: true }
  if (!key.trim()) return fail(new LiveError('nokey', 'Add your free RentCast key in Settings to see live listings and estimates.'))
  const use = rentcastUsage()
  if (use.left <= 0) return fail(new LiveError('quota', `You have used ${use.calls} of ${use.limit} RentCast calls this month. Stopped so you are not charged for extra calls.`))
  try {
    const body = await fetchJson(`https://api.rentcast.io/v1/${path}?${params}`, {
      signal, timeout: 20_000, name: 'RentCast', init: { headers: { 'X-Api-Key': key.trim(), Accept: 'application/json' } },
    })
    countCall()
    const data = read(body)
    cacheSet(cacheKey, data, 'local')
    return { data, error: null, cached: false }
  } catch (e) {
    if (e instanceof LiveError && e.status === 404) { cacheSet(cacheKey, empty, 'local'); return { data: empty, error: null, cached: false } } // no matches
    if (e instanceof LiveError && (e.kind === 'timeout' || e.kind === 'aborted')) countCall() // it may still have been billed
    return fail(keyed(e, 'RentCast'))
  }
}

function fromRentcast(v: unknown): Listing | null {
  const r = obj(v), address = str(r.addressLine1) ?? str(r.formattedAddress)
  if (!address) return null
  const unit = str(r.addressLine2)
  const history = Object.entries(obj(r.history)).flatMap(([date, h]) => {
    const price = num(obj(h).price)
    return price === null ? [] : [{ date: date.slice(0, 10), price, event: str(obj(h).event) ?? 'Listed' }]
  }).sort((a, b) => a.date.localeCompare(b.date))
  return {
    id: `rentcast-${str(r.id) ?? addressKey({ address, city: str(r.city) ?? '', zip: str(r.zipCode) ?? '' })}`, source: 'rentcast',
    address: unit && !address.includes(unit) ? `${address}, ${unit}` : address, city: str(r.city) ?? '', state: str(r.state) ?? '', zip: str(r.zipCode) ?? '',
    lat: num(r.latitude), lng: num(r.longitude), price: num(r.price), beds: num(r.bedrooms), baths: num(r.bathrooms), sqft: num(r.squareFootage),
    lotSqft: num(r.lotSize), yearBuilt: num(r.yearBuilt), type: str(r.propertyType), hoa: num(obj(r.hoa).fee), dom: num(r.daysOnMarket),
    listedDate: str(r.listedDate), status: str(r.status), photos: [], url: null, // RentCast supplies neither photos nor a page
    ...(history.length ? { priceHistory: history } : {}), addedAt: Date.now(),
  }
}

/** Active for-sale listings. One billable call per new query; repeats within 24h are free. */
export async function searchRentcast(key: string, q: ListingQuery, limit = 50, { signal }: { signal?: AbortSignal } = {}): Promise<LiveResult<Listing[]>> {
  const p = new URLSearchParams({ status: 'Active', limit: String(Math.max(1, Math.min(500, limit))) })
  if (q.zip) p.set('zipCode', q.zip)
  else if (q.lat !== undefined && q.lng !== undefined) {
    p.set('latitude', q.lat.toFixed(4)); p.set('longitude', q.lng.toFixed(4)); p.set('radius', String(Math.min(100, q.radius ?? 5)))
  } else return { data: [], error: new LiveError('input', 'Choose a ZIP code or a place to search.'), cached: false }
  if (q.types?.length) p.set('propertyType', [...q.types].sort().join('|'))
  if (q.beds) p.set('bedrooms', `${q.beds}:*`)
  if (q.baths) p.set('bathrooms', `${q.baths}:*`)
  if (q.priceMax) p.set('price', `*:${Math.round(q.priceMax)}`)
  if (q.sqftMin) p.set('squareFootage', `${Math.round(q.sqftMin)}:*`)
  return rentcast(key, 'listings/sale', p, [], b => arr(b).flatMap(x => fromRentcast(x) ?? []).filter(l => fits(l, q)), signal)
}

/** The active listing at one address. One billable call; repeats within 24h are free. */
export async function rentcastByAddress(key: string, address: string, { signal }: { signal?: AbortSignal } = {}): Promise<LiveResult<Listing | null>> {
  return rentcast<Listing | null>(key, 'listings/sale', new URLSearchParams({ address, limit: '1' }), null, b => fromRentcast(arr(b)[0]), signal)
}

export interface Comparable { address: string; price: number | null; beds: number | null; baths: number | null; sqft: number | null; miles: number | null; daysOld: number | null; lat: number | null; lng: number | null }
export interface Estimate { value: number; low: number | null; high: number | null; comparables: Comparable[] }

function avm(path: string, fields: [string, string, string]) {
  return async (key: string, l: Listing, { signal }: { signal?: AbortSignal } = {}): Promise<LiveResult<Estimate | null>> => {
    if (!l.address || !(l.zip || (l.city && l.state))) return { data: null, error: new LiveError('input', 'An estimate needs the full street address.'), cached: false }
    const p = new URLSearchParams({ address: [l.address, l.city, l.state, l.zip].filter(Boolean).join(', ') })
    if (l.type) p.set('propertyType', l.type)
    if (l.beds !== null) p.set('bedrooms', String(l.beds))
    if (l.baths !== null) p.set('bathrooms', String(l.baths))
    if (l.sqft) p.set('squareFootage', String(l.sqft))
    return rentcast<Estimate | null>(key, path, p, null, b => {
      const r = obj(b), value = num(r[fields[0]])
      return value === null ? null : {
        value, low: num(r[fields[1]]), high: num(r[fields[2]]),
        comparables: arr(r.comparables).slice(0, 15).map(obj).map(c => ({
          address: str(c.formattedAddress) ?? '', price: num(c.price), beds: num(c.bedrooms), baths: num(c.bathrooms), sqft: num(c.squareFootage),
          miles: num(c.distance), daysOld: num(c.daysOld), lat: num(c.latitude), lng: num(c.longitude),
        })),
      }
    }, signal)
  }
}
/** Estimated sale value. One billable call. */
export const rentcastValue = avm('avm/value', ['price', 'priceRangeLow', 'priceRangeHigh'])
/** Estimated monthly rent. One billable call. */
export const rentcastRent = avm('avm/rent/long-term', ['rent', 'rentRangeLow', 'rentRangeHigh'])

/* ---------- Realty in US (RapidAPI) ----------
 * UNVERIFIED: only the CORS preflight was tested; no key was available. Request filters and response fields follow the commonly
 * documented v3 shape, so everything is read defensively and filters are re-applied client-side. */
const R_TYPES: Record<string, PropertyType> = {
  single_family: 'Single Family', condos: 'Condo', condo: 'Condo', coop: 'Condo', townhomes: 'Townhouse', townhouse: 'Townhouse', duplex_triplex: 'Multi-Family',
  multi_family: 'Multi-Family', mobile: 'Manufactured', manufactured: 'Manufactured', land: 'Land', apartment: 'Apartment',
}
const R_BODY: Record<PropertyType, string[]> = {
  'Single Family': ['single_family'], Condo: ['condos', 'coop'], Townhouse: ['townhomes'], 'Multi-Family': ['multi_family', 'duplex_triplex'], Manufactured: ['mobile'], Land: ['land'], Apartment: ['apartment'],
}

/** rdcpix thumbnails end in "s.jpg"; this asks for a larger rendition. Unverified: use as <img src> with onError falling back to the original. */
export const largerPhoto = (url: string): string =>
  /^https:\/\/([a-z0-9-]+\.)*rdcpix\.com\/.+s\.jpg$/i.test(url) ? url.replace(/s\.jpg$/i, 'od-w1024_h768.jpg') : url

function fromRealtor(v: unknown): Listing | null {
  const r = obj(v), d = obj(r.description), loc = obj(r.location), a = obj(loc.address), c = obj(a.coordinate)
  const address = str(a.line), id = str(r.property_id) ?? (num(r.property_id)?.toString() ?? null)
  if (!address || !id) return null
  const photos = [obj(r.primary_photo), ...arr(r.photos).map(obj)].flatMap(p => cleanUrl(str(p.href)?.replace(/^http:/, 'https:')) ?? [])
  const permalink = str(r.permalink), listed = str(r.list_date), t = listed ? Date.parse(listed) : NaN, type = str(d.type)
  return {
    id: `realtor-${id}`, source: 'realtor', address, city: str(a.city) ?? '', state: str(a.state_code) ?? '', zip: str(a.postal_code) ?? '',
    lat: num(c.lat), lng: num(c.lon), price: num(r.list_price), beds: num(d.beds), baths: num(d.baths_consolidated) ?? num(d.baths), sqft: num(d.sqft),
    lotSqft: num(d.lot_sqft), yearBuilt: num(d.year_built), type: type ? R_TYPES[type] ?? null : null, hoa: num(obj(r.hoa).fee),
    dom: Number.isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / DAY)), listedDate: listed, status: str(r.status),
    photos: [...new Set(photos)].slice(0, 40),
    url: cleanUrl(str(r.href)) ?? (permalink ? cleanUrl(`https://www.realtor.com/realestateandhomes-detail/${encodeURIComponent(permalink)}`) : null),
    addedAt: Date.now(),
  }
}

/** Listings with photos. Needs a ZIP. Cached 24h. */
export async function searchRealtor(rapidKey: string, q: ListingQuery, limit = 50, { signal }: { signal?: AbortSignal } = {}): Promise<LiveResult<Listing[]>> {
  const fail = (error: LiveError): LiveResult<Listing[]> => ({ data: [], error, cached: false })
  if (!q.zip) return fail(new LiveError('input', 'This source searches by ZIP code. Choose a ZIP.'))
  const cacheKey = `rr:${signature(q, limit)}`
  const hit = cacheGet<Listing[]>(cacheKey, DAY, 'local')
  if (hit) return { data: hit, error: null, cached: true }
  if (!rapidKey.trim()) return fail(new LiveError('nokey', 'Add a RapidAPI key in Settings to see listings with photos.'))
  const body = {
    limit: Math.max(1, Math.min(200, limit)), offset: 0, postal_code: q.zip, status: ['for_sale'], sort: { direction: 'desc', field: 'list_date' },
    ...(q.priceMax ? { list_price: { max: Math.round(q.priceMax) } } : {}),
    ...(q.beds ? { beds: { min: q.beds } } : {}), ...(q.baths ? { baths: { min: q.baths } } : {}),
    ...(q.sqftMin ? { sqft: { min: Math.round(q.sqftMin) } } : {}),
    ...(q.types?.length ? { type: q.types.flatMap(t => R_BODY[t]) } : {}),
  }
  try {
    const res = obj(await fetchJson('https://realty-in-us.p.rapidapi.com/properties/v3/list', {
      signal, timeout: 20_000, name: 'Realty in US',
      init: { method: 'POST', headers: { 'content-type': 'application/json', 'x-rapidapi-key': rapidKey.trim(), 'x-rapidapi-host': 'realty-in-us.p.rapidapi.com' }, body: JSON.stringify(body) },
    }))
    const results = obj(obj(res.data).home_search).results
    if (!Array.isArray(results)) return fail(new LiveError('server', 'Realty in US sent an unexpected response.'))
    const data = results.flatMap(x => fromRealtor(x) ?? []).filter(l => fits(l, q))
    cacheSet(cacheKey, data, 'local')
    return { data, error: null, cached: false }
  } catch (e) { return fail(keyed(e, 'Realty in US')) }
}

/* ---------- Merge ---------- */
const ABBR: Record<string, string> = {
  street: 'st', avenue: 'ave', av: 'ave', drive: 'dr', road: 'rd', lane: 'ln', boulevard: 'blvd', court: 'ct', place: 'pl', terrace: 'ter', circle: 'cir', parkway: 'pkwy',
  highway: 'hwy', trail: 'trl', square: 'sq', cove: 'cv', north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
}
/** '12 North Oak Street, Unit 4' + ZIP -> '12 n oak st #4|78704' */
export function addressKey({ address, city, zip }: Pick<Listing, 'address' | 'city' | 'zip'>): string {
  const line = address.toLowerCase().replace(/\b(apartment|apt|unit|suite|ste)\b\.?\s*#?\s*|#\s*/g, ' #').replace(/[^a-z0-9# ]/g, ' ')
    .split(/\s+/).filter(Boolean).map(w => ABBR[w] ?? w).join(' ')
  return `${line}|${zip.slice(0, 5) || city.toLowerCase().trim()}`
}

/** One entry per home. Facts come from the first occurrence with gaps filled from later ones; photos from whichever has more. */
export function mergeListings(a: Listing[], b: Listing[]): Listing[] {
  const out = new Map<string, Listing>()
  for (const l of [...a, ...b]) {
    const key = /\d/.test(l.address) ? addressKey(l) : `id:${l.id}` // without a house number an address is not unique
    const base = out.get(key)
    if (!base) { out.set(key, l); continue }
    const merged = { ...base } as Record<string, unknown>
    for (const [k, v] of Object.entries(l)) if (merged[k] === null || merged[k] === undefined || merged[k] === '') merged[k] = v
    if (l.photos.length > base.photos.length) merged.photos = l.photos
    out.set(key, merged as unknown as Listing)
  }
  return [...out.values()]
}

/* ---------- Portal links ---------- */
export interface PortalLink { id: string; name: string; url: string; filtered: boolean; note: string } // filtered = opens with location applied
export function portalLinks(x: { city?: string | null; state?: string | null; zip?: string | null; priceMax?: number | null; beds?: number | null; address?: string | null }): PortalLink[] {
  const zip = /^\d{5}$/.test(x.zip ?? '') ? x.zip! : null, st = stateCode(x.state), city = x.city?.trim() || null
  const max = x.priceMax && x.priceMax > 0 ? Math.round(x.priceMax) : null, beds = x.beds && x.beds > 0 ? Math.floor(x.beds) : null
  const enc = encodeURIComponent, dash = (s: string) => enc(s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, ''))
  const full = x.address ? [x.address, city, [st, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : null
  const cityState = city && st ? `${city}, ${st}` : null
  const where = !!(zip || cityState)
  const link = (id: string, name: string, url: string, filtered: boolean, note = ''): PortalLink => ({ id, name, url, filtered, note })

  const zState = enc(JSON.stringify({
    pagination: {}, usersSearchTerm: zip ?? cityState ?? '', isMapVisible: true, isListVisible: true,
    filterState: { ...(max ? { price: { max } } : {}), ...(beds ? { beds: { min: beds } } : {}) },
  }))
  const redfin = [max ? `max-price=${max >= 1000 ? `${Math.floor(max / 1000)}k` : max}` : null, beds ? `min-beds=${beds}` : null].filter(Boolean).join(',')
  const slash = (parts: (string | null)[]) => parts.filter(Boolean).map(p => `/${p}`).join('')
  return [
    full ? link('zillow', 'Zillow', `https://www.zillow.com/homes/${dash(full)}_rb/`, true)
      : link('zillow', 'Zillow', where ? `https://www.zillow.com/homes/for_sale/${zip ?? dash(cityState!)}_rb/?searchQueryState=${zState}` : 'https://www.zillow.com/homes/for_sale/', where),
    zip ? link('redfin', 'Redfin', `https://www.redfin.com/zipcode/${zip}${redfin ? `/filter/${redfin}` : ''}`, true, full ? 'Opens the ZIP; search the address there' : '')
      : link('redfin', 'Redfin', 'https://www.redfin.com/', false, 'Type the place on Redfin'),
    link('realtor', 'Realtor.com', where
      ? `https://www.realtor.com/realestateandhomes-search/${zip ?? `${enc(city!.replace(/\s+/g, '-'))}_${st}`}${slash([beds ? `beds-${beds}` : null, max ? `price-na-${max}` : null])}`
      : 'https://www.realtor.com/', where),
    link('homes', 'Homes.com', city && st ? `https://www.homes.com/${dash(cityState!).toLowerCase()}/${zip ? `${zip}/` : ''}${max ? `?price-max=${max}` : ''}` : 'https://www.homes.com/', !!cityState, beds ? 'Set bedrooms on the site' : ''),
    link('trulia', 'Trulia', where
      ? `https://www.trulia.com/for_sale/${zip ? `${zip}_zip` : `${enc(city!.replace(/\s+/g, '_'))},${st}`}${slash([beds ? `${beds}p_beds` : null, max ? `0-${max}_price` : null])}/`
      : 'https://www.trulia.com/', where),
    link('hud', 'HUD Homestore', 'https://www.hudhomestore.gov/', false, 'Government-owned foreclosures; choose your state there'),
    link('homepath', 'Fannie Mae HomePath', 'https://homepath.fanniemae.com/', false, 'Fannie Mae-owned homes; search your area there'),
    link('auction', 'Auction.com', st ? `https://www.auction.com/residential/${st.toLowerCase()}/` : 'https://www.auction.com/', !!st, st ? 'Opens the whole state' : ''),
  ]
}

/* ---------- Clipper ---------- */
/** Runs on a page the user has open. Reads only what is already loaded there, then opens HomeScout with it. */
const CLIPPER = `(function(){
var A=__APP__,D=document,T=function(s,n){return s==null?null:String(s).replace(/\\s+/g,' ').trim().slice(0,n)},
M=function(k){var e=D.querySelector('meta[property="'+k+'"],meta[name="'+k+'"]');return e?e.getAttribute('content'):null},
F=function(v){return Array.isArray(v)?v[0]:v},V=function(v){v=F(v);return v&&typeof v==='object'?(v.value!=null?v.value:v.minValue):v},N=[],P=[];
function walk(o,d){if(!o||typeof o!=='object'||d>8||N.length>400)return;if(Array.isArray(o)){o.forEach(function(x){walk(x,d+1)});return}N.push(o);Object.keys(o).forEach(function(k){walk(o[k],d+1)})}
D.querySelectorAll('script[type="application/ld+json"]').forEach(function(s){try{walk(JSON.parse(s.textContent),0)}catch(e){}});
var h=D.querySelector('h1'),title=T(M('og:title')||D.title,300),hay=((title||'')+' '+(h?h.textContent:'')+' '+location.pathname.replace(/[-_\\/]/g,' ')).toLowerCase().replace(/[^a-z0-9]+/g,' '),
S=function(o){var a=F(o.address);return a&&typeof a==='object'&&a.streetAddress?String(a.streetAddress):null},
C=N.filter(S),K=C.filter(function(o){var w=S(o).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().split(' ');return hay.indexOf(w.slice(0,2).join(' '))>=0}),
U=[];C.forEach(function(o){if(U.indexOf(S(o))<0)U.push(S(o))});
if(!K.length&&U.length===1)K=C;
var G=function(f){for(var i=0;i<K.length;i++){var v=f(K[i]);if(v!=null&&v!=='')return v}return null},
a=G(function(o){return F(o.address)})||{},st=K.length?S(K[0]):null,
R=N.filter(function(o){return o.offers&&K.length&&(K.indexOf(o)>=0||K.indexOf(F(o.itemOffered))>=0||K.indexOf(F(o.mainEntity))>=0||K.indexOf(F(o.about))>=0)}),
pr=null;R.concat(K).forEach(function(o){var f=F(o.offers);if(pr==null&&f)pr=f.price!=null?f.price:(f.priceSpecification&&F(f.priceSpecification).price);if(pr==null&&o.price!=null)pr=o.price});
function add(u){u=F(u);if(u&&typeof u==='object')u=u.url||u.contentUrl;if(typeof u!=='string')return;try{u=new URL(u,location.href).href}catch(e){return}if(/^https:/.test(u)&&u.length<800&&P.indexOf(u)<0&&P.length<30)P.push(u)}
add(M('og:image'));K.concat(R).forEach(function(o){[].concat(o.image||[],o.photo||[]).forEach(add)});
D.querySelectorAll('img').forEach(function(i){if(i.naturalWidth>=400&&i.naturalHeight>=250&&i.getBoundingClientRect().width>60&&!i.closest('header,footer,nav'))add(i.currentSrc||i.src)});
var c=D.querySelector('link[rel="canonical"]'),g=function(k){return T(V(G(function(o){return o[k]})),60)},geo=G(function(o){return F(o.geo)})||{},
d={v:1,u:T((c&&c.href)||M('og:url')||location.href,800),t:title,x:T(M('og:description')||M('description'),1200),
a:T(st,150),c:T(a.addressLocality,80),s:T(a.addressRegion,40),z:T(a.postalCode,10),la:T(geo.latitude,30),lo:T(geo.longitude,30),
p:T(pr,30),b:g('numberOfBedrooms')||g('numberOfRooms'),ba:g('numberOfBathroomsTotal')||g('numberOfFullBathrooms'),q:g('floorSize'),y:g('yearBuilt'),k:T(F(G(function(o){return o['@type']})),60),i:P};
var w=A+'#/clip?d='+encodeURIComponent(JSON.stringify(d));if(!window.open(w,'_blank'))location.href=w;
})();`

/** A `javascript:` URL to drag to the bookmarks bar. React 19 blocks these in href props: set it with ref.setAttribute('href', ...). */
export function buildBookmarklet(appUrl: string): string {
  const app = JSON.stringify(appUrl.split('#')[0]).replace(/</g, '\\u003c')
  return `javascript:${encodeURIComponent(CLIPPER.replace('__APP__', () => app).replace(/\n/g, ''))}`
}

/** https only, public-looking host, no credentials, bounded length; null otherwise. */
function cleanUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 1000) return null
  try {
    const u = new URL(v)
    const okHost = /^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(u.hostname) && !/\.(local|localhost|internal|test)$/i.test(u.hostname)
    return u.protocol === 'https:' && okHost && !u.username && !u.password && !u.port ? u.href : null
  } catch { return null }
}
// eslint-disable-next-line no-control-regex
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() : '')
function amount(v: unknown, min: number, max: number): number | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.replace(/[$,\s]/g, '') : ''
  const n = /^-?\d+(\.\d+)?/.exec(s)
  const x = n ? Number(n[0]) : NaN
  return x >= min && x <= max ? x : null
}
export function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}
const TYPE_WORDS: [RegExp, PropertyType][] = [
  [/town\s?(house|home)/i, 'Townhouse'], [/condo|co-?op/i, 'Condo'], [/multi-?\s?family|duplex|triplex|fourplex/i, 'Multi-Family'], [/manufactured|mobile home/i, 'Manufactured'],
  [/single[-\s]?family|SingleFamilyResidence/i, 'Single Family'], [/vacant land|\bacre lot\b/i, 'Land'], [/^Apartment$/i, 'Apartment'],
]

/** Decodes the clip payload. It arrives in a URL, so it is untrusted: everything is bounded, coerced or dropped. null if unusable. */
export function parseClip(d: string): Listing | null {
  if (typeof d !== 'string' || !d || d.length > 100_000) return null
  let raw: unknown
  try { raw = JSON.parse(d) } catch { try { raw = JSON.parse(decodeURIComponent(d)) } catch { return null } }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Obj, url = cleanUrl(r.u), title = text(r.t, 300), description = text(r.x, 1200), all = `${title} ${description}`
  const find = (re: RegExp) => re.exec(all)?.[1]

  let address = text(r.a, 150), city = text(r.c, 80), state = stateCode(text(r.s, 40)) ?? '', zip = text(r.z, 10).match(/^\d{5}/)?.[0] ?? ''
  if (!address) { // e.g. "123 Oak St, Austin, TX 78704 | Zillow"
    const m = /(\d+[A-Za-z]?\s[^,|]{2,80}),\s*(?:((?:#|apt|unit)[^,|]{1,15}),\s*)?([A-Za-z .'-]{2,60}),\s*([A-Z]{2})\b(?:\s+(\d{5}))?/i.exec(title)
    if (m && stateCode(m[4])) {
      address = m[2] ? `${m[1]}, ${m[2]}` : m[1]
      city ||= m[3].trim(); state ||= stateCode(m[4])!; zip ||= m[5] ?? ''
    }
  }
  const price = amount(r.p, 1000, 1e9) ?? amount(find(/\$\s?(\d{1,3}(?:,\d{3})+|\d{5,9})\b/), 1000, 1e9)
  const photos = [...new Set(arr(r.i).slice(0, 60).flatMap(p => cleanUrl(p) ?? []))].slice(0, 30)
  if (!address && !(url && (price !== null || photos.length))) return null
  const lat = amount(r.la, 17, 72), lng = amount(r.lo, -180, -64), whole = (n: number | null) => (n === null ? null : Math.round(n))
  const kind = text(r.k, 60)
  return {
    id: `clip-${hash(address ? addressKey({ address, city, zip }) : url!)}`, source: 'clip',
    address: address || title.slice(0, 150) || 'Saved listing', city, state, zip,
    lat: lng === null ? null : lat, lng: lat === null ? null : lng, price,
    beds: amount(r.b, 0, 50) ?? amount(find(/(\d{1,2})\s*(?:beds?\b|bd\b|br\b|bedrooms?)/i), 0, 50),
    baths: amount(r.ba, 0, 50) ?? amount(find(/(\d{1,2}(?:\.\d{1,2})?)\s*(?:baths?\b|ba\b|bathrooms?)/i), 0, 50),
    sqft: whole(amount(r.q, 100, 100_000) ?? amount(find(/([\d,]{3,7})\s*(?:sq\.?\s?ft|sqft|square feet)/i), 100, 100_000)),
    lotSqft: null, yearBuilt: whole(amount(r.y, 1600, 2100) ?? amount(find(/built in (\d{4})/i), 1600, 2100)),
    type: (TYPE_WORDS.find(([re]) => re.test(kind)) ?? TYPE_WORDS.find(([re]) => re.test(all)))?.[1] ?? null,
    hoa: null, dom: null, listedDate: null, status: null, photos, url, description: description || null, addedAt: Date.now(),
  }
}
