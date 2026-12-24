/** Turns a pasted listing link or copied listing text into facts. Nothing is fetched from the listing site: browsers and the sites both block that. */
import type { Listing, PropertyType } from '../lib/types'
import { addressKey, hash } from './listings'
import { stateCode } from './http'

export interface LinkInfo { url: string; site: string; address: string; city: string; state: string; zip: string }
export type Cities = (state: string) => Iterable<string>

const SITES: [RegExp, string][] = [[/(^|\.)zillow\.com$/, 'Zillow'], [/(^|\.)redfin\.com$|(^|\.)redf\.in$/, 'Redfin'], [/(^|\.)realtor\.com$/, 'Realtor.com'], [/(^|\.)homes\.com$/, 'Homes.com'], [/(^|\.)trulia\.com$/, 'Trulia'], [/(^|\.)compass\.com$/, 'Compass']]
const SUFFIX = /^(st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|ter|terrace|cir|circle|pkwy|parkway|hwy|highway|trl|trail|sq|square|cv|cove|loop|run|path|pass|xing|crossing|pt|point|row|aly|alley|plz|plaza|broadway)$/i
const UNIT = /^(apt|unit|ste|suite|#.*)$/i
const title = (s: string) => s.split(/\s+/).filter(Boolean).map(w => /^(ne|nw|se|sw|[nsew])$/i.test(w) ? w.toUpperCase() : /^\d/.test(w) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ')
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** "1100 Congress Ave Austin" -> street and city. Uses real city names first, then the last street word. */
function splitCity(line: string, state: string, cities: Cities): [string, string] {
  const w = line.split(/\s+/).filter(Boolean), names = new Set([...cities(state)].map(norm))
  for (let n = Math.min(5, w.length - 2); n >= 1; n--) if (names.has(norm(w.slice(-n).join(' ')))) return [w.slice(0, -n).join(' '), w.slice(-n).join(' ')]
  for (let i = w.length - 2; i >= 1; i--) if (SUFFIX.test(w[i])) {
    const end = UNIT.test(w[i + 1]) && w.length > i + 3 ? i + 3 : i + 1
    return [w.slice(0, end).join(' '), w.slice(end).join(' ')]
  }
  return [line, '']
}

/** Address from the words of a listing link. Address fields stay '' when the link does not contain them (short links, MLS numbers). null if not a web link. */
export function parseLink(input: string, cities: Cities = () => []): LinkInfo | null {
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`) } catch { return null }
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) || u.username || u.password || input.length > 1500) return null
  u.protocol = 'https:'
  const host = u.hostname.toLowerCase(), known = SITES.find(([re]) => re.test(host))?.[1]
  if (known) { u.search = ''; u.hash = '' } // tracking only
  const out: LinkInfo = { url: u.href, site: known ?? host.replace(/^www\./, ''), address: '', city: '', state: '', zip: '' }
  let path: string[]
  try { path = u.pathname.split('/').filter(Boolean).map(decodeURIComponent) } catch { return out }

  if (known === 'Redfin') { // /TX/Austin/1100-Congress-Ave-78701/unit-4/home/123
    const [st, city, street, next] = path, m = /^(\d.*?)-(\d{5})$/.exec(street ?? '')
    if (stateCode(st) && m) {
      const unit = /^unit-(.+)$/i.exec(next ?? '')?.[1]
      return { ...out, address: title(m[1].replace(/-/g, ' ')) + (unit ? ` Unit ${unit.replace(/-/g, ' ')}` : ''), city: title(city.replace(/-/g, ' ')), state: stateCode(st)!, zip: m[2] }
    }
  }
  for (const seg of path) {
    const r = /^(\d[^_]*)_([^_]+)_([A-Z]{2})_(\d{5})/i.exec(seg) // Realtor.com: street_city_ST_zip_id
    if (r && stateCode(r[3])) return { ...out, address: title(r[1].replace(/-/g, ' ')), city: title(r[2].replace(/-/g, ' ')), state: stateCode(r[3])!, zip: r[4] }
  }
  for (const seg of path) { // 1100-congress-ave-austin-tx-78701, with or without the ZIP
    const s = seg.replace(/_rb$/, '').replace(/[-_+\s]+/g, ' ').trim()
    const m = /^(\d+[a-z]?(?: \d\/\d)? .+) ([a-z]{2}) (\d{5})(?: .*)?$/i.exec(s) ?? /^(\d+[a-z]? .+) ([a-z]{2})$/i.exec(s)
    if (!m || !stateCode(m[2])) continue
    const [street, city] = splitCity(m[1], stateCode(m[2])!, cities)
    return { ...out, address: title(street), city: title(city), state: stateCode(m[2])!, zip: m[3] ?? '' }
  }
  return out
}

/** "1100 Congress Ave, Austin, TX 78701" typed by hand or found in copied text. */
export function parseAddress(t: string): Pick<LinkInfo, 'address' | 'city' | 'state' | 'zip'> | null {
  const m = /(\d+[A-Za-z]?[ \t]+[^,\n|$]{2,60}?)(?:,\s*((?:#|apt|unit|ste)[^,\n]{1,12}))?\s*[,\n]\s*([A-Za-z][A-Za-z .'-]{1,40}?),?\s+([A-Z]{2})\b\.?(?:\s+(\d{5}))?/i.exec(t)
  if (!m || !stateCode(m[4])) return null
  return { address: (m[1] + (m[2] ? ` ${m[2]}` : '')).replace(/\s+/g, ' ').trim(), city: m[3].trim(), state: stateCode(m[4])!, zip: m[5] ?? '' }
}

export type Details = Pick<Listing, 'price' | 'beds' | 'baths' | 'sqft' | 'lotSqft' | 'yearBuilt' | 'type' | 'hoa' | 'dom'>
const TYPES: [RegExp, PropertyType][] = [[/\btown\s?(?:house|home)\b/i, 'Townhouse'], [/\bcondo(?:minium)?\b|\bco-?op\b/i, 'Condo'], [/\bmulti-?\s?family\b|\bduplex\b|\btriplex\b|\bfourplex\b/i, 'Multi-Family'], [/\bmanufactured\b|\bmobile home\b/i, 'Manufactured'], [/\bsingle[-\s]?family\b/i, 'Single Family'], [/\bvacant land\b/i, 'Land']]
const n = (s: string | undefined, min: number, max: number) => { const v = s ? parseFloat(s.replace(/,/g, '')) : NaN; return v >= min && v <= max ? v : null }

/** Drops the "similar homes" part of a copied page, so another home's facts are never read as this one's. */
export const ownText = (t: string) => t.slice(0, 60_000).split(/\n[^\n]{0,20}\b(?:similar homes|nearby homes|homes for you|similar listings|comparable homes|nearby similar|new listings near)\b/i)[0]

/** Facts stated in copied listing text. Anything not stated is null. */
export function parseDetails(raw: string): Details {
  const t = ownText(raw), g = (re: RegExp) => re.exec(t)
  let price: number | null = null
  for (const m of t.matchAll(/(.{0,28})\$\s?(\d{1,3}(?:,\d{3})+|\d{5,9})(?!\s*(?:\/|per)\s*(?:mo|month|yr|year|sq))/gis))
    if (!/(zestimate|estimate[ds]?|est\.?|was|cut|reduced by|tax(?:es)?|assess\w*|sold(?: for)?|down payment)[^$\d]{0,14}$/i.test(m[1]) && (price = n(m[2], 10_000, 1e9)) !== null) break
  const per = (v: number | null, unit?: string) => v === null ? null : Math.round(/^(y|a)/i.test(unit ?? '') ? v / 12 : /^q/i.test(unit ?? '') ? v / 3 : v)
  const UNIT_RE = '(?:\\s*(?:\\/|per|a|,)?\\s*(mo|yr|year|annual|quarter))?'
  const h1 = g(new RegExp(`\\bHOA(?:\\s+(?:fees?|dues))?\\s*(?:is|of|:)?\\s*\\$\\s?([\\d,]+)${UNIT_RE}`, 'i')), h2 = g(new RegExp(`\\$\\s?([\\d,]+)${UNIT_RE}[a-z]*\\s+HOA\\b`, 'i')), h = h1 ?? h2
  const hoa = h ? per(n(h[1], 0, 20_000), h[2]) : g(/\bno HOA\b|\bHOA(?: fees?| dues)?\s*:?\s*(?:none|no\b|\$?0\b|n\/a)|\bhas HOA:?\s*no\b/i) ? 0 : null
  const acres = n(g(/(\d*\.?\d+)[\s-]*acres?\b/i)?.[1], .01, 10_000)
  return {
    price, hoa,
    beds: n(g(/(\d{1,2})\s*(?:beds?|bds?|br|bedrooms?)\b/i)?.[1] ?? g(/\b(?:beds|bedrooms):?\s*(\d{1,2})\b/i)?.[1], 0, 50),
    baths: n(g(/(\d{1,2}(?:\.\d{1,2})?)\s*(?:baths?|ba|bathrooms?)\b/i)?.[1] ?? g(/\b(?:baths|bathrooms):?\s*(\d{1,2}(?:\.\d)?)\b/i)?.[1], 0, 50),
    sqft: n(g(/(\d{1,3}(?:,\d{3})+|\d{3,5})\s*(?:sq\.?\s*ft\.?|sqft|square feet)(?!\s*(?:\w+\s+)?lot)/i)?.[1], 100, 100_000),
    lotSqft: acres !== null ? Math.round(acres * 43_560) : n(g(/(\d{1,3}(?:,\d{3})+|\d{3,6})\s*(?:sq\.?\s*ft\.?|sqft|square feet)\s*(?:\w+\s+)?lot/i)?.[1] ?? g(/\blot(?: size)?:?\s*(\d{1,3}(?:,\d{3})+|\d{3,6})\s*sq/i)?.[1], 100, 1e8),
    yearBuilt: n(g(/\b(?:built in|year built:?|built:?)\s*(\d{4})\b/i)?.[1] ?? g(/\b(\d{4})\s+year built\b/i)?.[1], 1600, 2100),
    dom: n(g(/(\d{1,4})\s*days?\s+(?:on|listed)\b/i)?.[1] ?? g(/\bdays on (?:market|zillow|redfin|site):?\s*(\d{1,4})/i)?.[1], 0, 5000),
    type: TYPES.find(([re]) => re.test(t))?.[1] ?? null,
  }
}

const EMPTY: Details = { price: null, beds: null, baths: null, sqft: null, lotSqft: null, yearBuilt: null, type: null, hoa: null, dom: null }
/** Same id as the clipper gives this address, so a home pasted now and clipped later is one entry. */
export function toListing(a: Pick<LinkInfo, 'address' | 'city' | 'state' | 'zip'>, url: string | null, text = '', at?: { lat: number; lng: number } | null): Listing {
  return { ...EMPTY, ...(text ? parseDetails(text) : {}), id: `clip-${hash(addressKey(a))}`, source: 'clip', address: a.address, city: a.city, state: a.state, zip: a.zip, lat: at?.lat ?? null, lng: at?.lng ?? null,
    listedDate: null, status: null, photos: [], url, ...(text ? { text: ownText(text).slice(0, 8000) } : {}), addedAt: Date.now() }
}
/** The same home seen again: newly stated facts win, and nothing already known is lost. */
export const refresh = (old: Listing | null | undefined, l: Listing): Listing => old ? { ...old, ...Object.fromEntries(Object.entries(l).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length))) } : l
/** Pulls the first link out of whatever was pasted; the rest is listing text. */
export function splitPaste(s: string): { link: string | null; text: string } {
  const m = /https?:\/\/[^\s<>"')]+|\b(?:www\.)?(?:zillow|redfin|realtor|homes|trulia)\.com\/[^\s<>"')]+/i.exec(s)
  return { link: m?.[0].replace(/[.,;]+$/, '') ?? null, text: (m ? s.replace(m[0], ' ') : s).trim() }
}
