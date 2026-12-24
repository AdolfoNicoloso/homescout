import { LiveError, cached, fetchJson, stateCode } from './http'

export type PlaceKind = 'address' | 'street' | 'zip' | 'city' | 'neighborhood' | 'county' | 'state' | 'place'
export interface PlaceResult { label: string; kind: PlaceKind; lat: number; lng: number; zip: string | null; city: string | null; state: string | null }

interface Props {
  osm_key?: string; osm_value?: string; type?: string; name?: string; housenumber?: string; street?: string
  locality?: string; district?: string; city?: string; county?: string; state?: string; postcode?: string; countrycode?: string
}
interface Feature { properties: Props; geometry: { coordinates: [number, number] } }

function kindOf(p: Props): PlaceKind {
  if (p.osm_value === 'postcode') return 'zip'
  if (p.type === 'city' || (p.osm_key === 'place' && /^(city|town|village|hamlet)$/.test(p.osm_value ?? ''))) return 'city'
  if (p.type === 'county' || p.type === 'state' || p.type === 'street') return p.type
  if (p.type === 'district' || p.type === 'locality') return 'neighborhood'
  return p.housenumber && p.street && !p.name ? 'address' : 'place'
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
const FILLER = new Set(['street', 'st', 'avenue', 'ave', 'drive', 'dr', 'road', 'rd', 'lane', 'ln', 'boulevard', 'blvd', 'court', 'ct', 'way', 'place', 'pl', 'north', 'south', 'east', 'west', 'n', 's', 'e', 'w'])

/** Exported for tests. When the query has a house number, any house with another number or street is dropped so we never point at the wrong home. */
export function toResults(features: Feature[], q: string): PlaceResult[] {
  const house = /^\s*(\d+[a-z]?)\s+\S*[a-z]/i.exec(q)?.[1]?.toLowerCase()
  const asked = new Set(words(q))
  const seen = new Set<string>()
  return features.flatMap((f): PlaceResult[] => {
    const p = f.properties, raw = kindOf(p), kind = house && raw === 'place' && p.street ? 'address' : raw, [lng, lat] = f.geometry.coordinates
    if (p.countrycode !== 'US') return []
    if (house && (kind === 'address' || kind === 'place')) {
      const street = words(p.street ?? '').filter(w => !FILLER.has(w))
      if (p.housenumber?.toLowerCase() !== house || !street.every(w => asked.has(w))) return []
    }
    const state = stateCode(p.state), city = kind === 'city' ? p.name ?? null : p.city ?? null
    const zip = (kind === 'zip' ? p.name : p.postcode)?.match(/^\d{5}/)?.[0] ?? null
    const name = p.name?.split(';')[0]
    const line = kind === 'address' ? `${p.housenumber} ${p.street}` : kind === 'county' && name && !/county|parish/i.test(name) ? `${name} County` : name
    if (!line) return []
    const tail = kind === 'state' ? [] : [kind === 'city' ? null : city, [state, kind === 'zip' ? null : zip].filter(Boolean).join(' ')]
    const label = [line, ...tail].filter(Boolean).join(', ')
    if (seen.has(label)) return []
    seen.add(label)
    return [{ label, kind, lat, lng, zip, city, state }]
  })
}

/**
 * US suggestions while typing. Debounce by 300ms or more: the free service blocks bursts. [] on failure, with onError told why.
 * OpenStreetMap lacks many US house numbers: such a query yields the street (kind 'street'), not a guess at the house.
 */
export async function searchPlace(q: string, { signal, limit = 6, onError }: { signal?: AbortSignal; limit?: number; onError?: (message: string) => void } = {}): Promise<PlaceResult[]> {
  const text = q.trim().slice(0, 200)
  if (text.length < 2) return []
  try {
    return await cached(`geo:${text.toLowerCase()}`, 86_400_000, async () => {
      const p = new URLSearchParams({ q: text, limit: '15', lang: 'en', bbox: '-179.9,17.6,-64.5,71.5' })
      if (/^\d{5}$/.test(text)) p.set('osm_tag', 'place:postcode')
      const d = await fetchJson<{ features: Feature[] }>(`https://photon.komoot.io/api/?${p}`, { signal, timeout: 8000, name: 'place search' })
      return toResults(d.features, text)
    }).then(r => r.slice(0, limit))
  } catch (e) {
    if (!(e instanceof LiveError && e.kind === 'aborted')) onError?.('Place search is unavailable right now. Try again in a minute.')
    return []
  }
}

export interface Geocoded { lat: number; lng: number; zip: string | null; city: string | null; state: string | null }
/**
 * US Census address lookup. It offers script (JSONP) access only, so it runs in a sandboxed frame that cannot see this page or its stored keys.
 * null = the Census has no such address. Throws LiveError when the service does not answer.
 */
export async function geocodeAddress(address: string, { timeout = 15_000 }: { timeout?: number } = {}): Promise<Geocoded | null> {
  const line = address.replace(/\s(?:#|apt\b|unit\b|ste\b|suite\b)\s*[\w-]+/i, '').trim().slice(0, 200)
  return cached(`census:${line.toLowerCase()}`, 7 * 86_400_000, () => new Promise<Geocoded | null>((resolve, reject) => {
    const f = document.createElement('iframe'), id = crypto.randomUUID()
    const q = new URLSearchParams({ address: line, benchmark: 'Public_AR_Current', format: 'jsonp', callback: 'cb' })
    const end = (fn: () => void) => { clearTimeout(timer); removeEventListener('message', on); f.remove(); fn() }
    const on = (e: MessageEvent) => {
      if (e.source !== f.contentWindow || e.data?.id !== id) return
      if (e.data.failed) return end(() => reject(new LiveError('network', 'The Census address service did not answer.')))
      const m = e.data.body?.result?.addressMatches?.[0], lat = Number(m?.coordinates?.y), lng = Number(m?.coordinates?.x), a = m?.addressComponents ?? {}
      end(() => resolve(m && lat > 17 && lat < 72 && lng < -64 ? { lat, lng, zip: /^\d{5}$/.test(a.zip) ? a.zip : null, city: typeof a.city === 'string' ? a.city.slice(0, 60) : null, state: stateCode(a.state) } : null))
    }
    const timer = setTimeout(() => end(() => reject(new LiveError('timeout', 'The Census address service took too long.'))), timeout)
    addEventListener('message', on)
    f.setAttribute('sandbox', 'allow-scripts'); f.style.display = 'none'; f.title = 'Address lookup'
    const url = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${q}`.replace(/&/g, '&amp;')
    f.srcdoc = `<meta name="referrer" content="no-referrer"><script>function cb(b){parent.postMessage({id:"${id}",body:b},"*")}</script><script src="${url}" onerror='parent.postMessage({id:"${id}",failed:1},"*")'></script>`
    document.body.append(f)
  }))
}
