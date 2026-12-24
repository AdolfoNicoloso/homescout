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
