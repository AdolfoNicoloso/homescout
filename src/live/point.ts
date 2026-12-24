import type { Amenity, PointFacts, School } from '../lib/types'
import { cacheGet, cacheSet, cached, fetchJson, fetchJsonRetry, limiter, milesBetween, orNull, stateName } from './http'

interface Opts { signal?: AbortSignal }
type Attrs = Record<string, string | number | null>
interface ArcGis { features?: { attributes: Attrs; geometry?: { x: number; y: number } }[] }

const DAY = 86_400_000
const round = (n: number, d = 4) => Number(n.toFixed(d))
const at = (lat: number, lng: number) => `${round(lat)},${round(lng)}`
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function arcgis(layer: string, lat: number, lng: number, fields: string, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({
    geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    outFields: fields, returnGeometry: 'false', f: 'json', ...extra,
  })
  return `${layer}/query?${q}`
}

const FLOOD = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28'
const WALK = 'https://geodata.epa.gov/arcgis/rest/services/OA/WalkabilityIndex/MapServer/0'
const NRI = 'https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Census_Tracts/FeatureServer/0'
const SCHOOLS = 'https://nces.ed.gov/opengis/rest/services/K12_School_Locations/EDGE_ADMINDATA_PUBLICSCH_2425/MapServer/1'

/** FEMA zone -> plain English. */
export function floodLabel(zone: string, subtype: string | null): string {
  const sub = (subtype ?? '').toUpperCase()
  if (/^V/.test(zone)) return 'High risk: coastal flooding with waves (1% yearly chance)'
  if (/^A/.test(zone) && zone !== 'AREA NOT INCLUDED') return sub.includes('FLOODWAY') ? 'High risk: inside a river floodway' : 'High risk: 1% yearly chance of flooding'
  if (zone === 'X' && sub.includes('0.2 PCT')) return 'Moderate risk: 0.2% yearly chance of flooding'
  if (zone === 'X' && sub.includes('LEVEE')) return 'Reduced risk: protected by a levee'
  if (zone === 'X' && sub.includes('1 PCT')) return 'Moderate risk: shallow or minor flooding possible'
  if (zone === 'X') return 'Minimal flood risk'
  if (zone === 'D') return 'Undetermined: FEMA has not studied this area'
  if (zone === 'OPEN WATER') return 'Open water'
  return 'Not mapped by FEMA'
}

const HAZARDS: Record<string, string> = {
  AVLN: 'Avalanche', CFLD: 'Coastal flooding', CWAV: 'Cold wave', DRGT: 'Drought', ERQK: 'Earthquake', HAIL: 'Hail', HWAV: 'Heat wave',
  HRCN: 'Hurricane', ISTM: 'Ice storm', LNDS: 'Landslide', LTNG: 'Lightning', IFLD: 'Inland flooding', SWND: 'Strong wind',
  TRND: 'Tornado', TSUN: 'Tsunami', VLCN: 'Volcanic activity', WFIR: 'Wildfire', WNTW: 'Winter weather',
}

/**
 * walk = EPA National Walkability Index, 1-20. transit = EPA rank for closeness to a transit stop, 1-20 (1 = none nearby, 20 = closest).
 * tract scores are FEMA National Risk Index national percentiles, 0-100, highest hazard first. Each source fails independently to null.
 */
export async function getPointFacts(lat: number, lng: number, { signal }: Opts = {}): Promise<PointFacts> {
  const k = at(lat, lng)
  const one = (id: string, url: string, name: string, timeout: number) =>
    orNull(cached<Attrs | null>(`${id}:${k}`, DAY, async () =>
      (await fetchJsonRetry<ArcGis>(url, { signal, timeout, name })).features?.[0]?.attributes ?? null))
  const [flood, walk, tract] = await Promise.all([
    one('flood', arcgis(FLOOD, lat, lng, 'FLD_ZONE,ZONE_SUBTY'), 'FEMA flood maps', 20_000),
    one('walk', arcgis(WALK, lat, lng, 'NatWalkInd,D4A_Ranked'), 'EPA walkability', 15_000),
    one('nri', arcgis(NRI, lat, lng, ['RISK_SCORE', ...Object.keys(HAZARDS).map(h => `${h}_RISKS`)].join(',')), 'FEMA risk index', 15_000),
  ])
  const zone = typeof flood?.FLD_ZONE === 'string' && flood.FLD_ZONE.trim() ? flood.FLD_ZONE.trim() : null
  const walkInd = num(walk?.NatWalkInd)
  return {
    floodZone: zone,
    floodLabel: zone ? floodLabel(zone, typeof flood?.ZONE_SUBTY === 'string' ? flood.ZONE_SUBTY : null) : null,
    walk: walkInd === null ? null : round(walkInd, 1),
    transit: num(walk?.D4A_Ranked),
    tract: tract ? {
      risk: num(tract.RISK_SCORE) === null ? null : round(num(tract.RISK_SCORE)!, 1),
      hazards: Object.entries(HAZARDS)
        .map(([c, name]) => ({ name, score: num(tract[`${c}_RISKS`]) }))
        .filter((h): h is { name: string; score: number } => h.score !== null && h.score > 0)
        .map(h => ({ ...h, score: round(h.score, 1) }))
        .sort((a, b) => b.score - a.score),
    } : null,
  }
}

const schoolName = (s: string) => (s === s.toUpperCase()
  ? s.toLowerCase().replace(/(^|[\s\-/(.])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()) : s)
  .replace(/ (El|Elem)$/, ' Elementary').replace(/ H S$/, ' High School').replace(/ M S$/, ' Middle School')

/** Open regular, magnet, charter and career public schools (NCES 2024-25), nearest first. Alternative, special-education, online and private schools are left out. */
export async function getSchools(lat: number, lng: number, miles = 3, { signal }: Opts = {}): Promise<School[]> {
  const url = arcgis(SCHOOLS, lat, lng, 'SCH_NAME,SCHOOL_LEVEL,TOTAL,STUTERATIO,SY_STATUS_TEXT,SCHOOL_TYPE_TEXT,VIRTUAL,LATCOD,LONCOD',
    { distance: String(miles), units: 'esriSRUnit_StatuteMile' })
  const rows = await orNull(cached(`schools:${at(lat, lng)}:${miles}`, DAY, async () => {
    const d = await fetchJsonRetry<ArcGis>(url, { signal, timeout: 20_000, name: 'the school directory' })
    return (d.features ?? []).map(f => f.attributes)
      .filter(a => !/closed|inactive|future/i.test(String(a.SY_STATUS_TEXT ?? '')) && !/^full/i.test(String(a.VIRTUAL ?? ''))
        && !/alternative|special/i.test(String(a.SCHOOL_TYPE_TEXT ?? '')))
      .flatMap((a): School[] => {
        const la = num(a.LATCOD), ln = num(a.LONCOD)
        if (la === null || ln === null || !a.SCH_NAME) return []
        const students = num(a.TOTAL), ratio = num(a.STUTERATIO)
        return [{
          name: schoolName(String(a.SCH_NAME)), level: String(a.SCHOOL_LEVEL || 'Other'), lat: la, lng: ln,
          miles: round(milesBetween(lat, lng, la, ln), 2),
          students: students !== null && students >= 0 ? students : null, // NCES uses negatives for "not reported"
          ratio: ratio !== null && ratio > 0 ? round(ratio, 1) : null,
        }]
      })
      .sort((a, b) => a.miles - b.miles)
  }))
  return rows ?? []
}

type Kind = Amenity['kind']
/** OSM tags per kind and search radius in metres. */
const KINDS: Record<Kind, { r: number; tags: [string, string][] }> = {
  grocery: { r: 3200, tags: [['shop', 'supermarket'], ['shop', 'greengrocer']] },
  cafe: { r: 2000, tags: [['amenity', 'cafe']] },
  restaurant: { r: 1500, tags: [['amenity', 'restaurant']] },
  park: { r: 2500, tags: [['leisure', 'park']] },
  transit: { r: 2000, tags: [['highway', 'bus_stop'], ['railway', 'station'], ['railway', 'tram_stop']] },
  school: { r: 3000, tags: [['amenity', 'school']] },
  health: { r: 3200, tags: [['amenity', 'hospital'], ['amenity', 'clinic'], ['amenity', 'pharmacy']] },
  gym: { r: 3000, tags: [['leisure', 'fitness_centre']] },
}
const PER_KIND = 12

function nearest(all: Amenity[]): Amenity[] {
  all = all.filter(a => a.miles * 1609.34 <= KINDS[a.kind].r)
  const seen = new Set<string>(), count: Partial<Record<Kind, number>> = {}
  return all.sort((a, b) => a.miles - b.miles).filter(a => {
    const id = `${a.kind}|${a.name}|${a.lat.toFixed(3)}|${a.lng.toFixed(3)}` // the same place mapped twice
    if (seen.has(id) || (count[a.kind] ?? 0) >= PER_KIND) return false
    seen.add(id)
    count[a.kind] = (count[a.kind] ?? 0) + 1
    return true
  })
}

async function overpass(host: string, lat: number, lng: number, signal: AbortSignal): Promise<Amenity[]> {
  // One shared box and one regex per key: far cheaper for the server than a radius search per tag. Radii are applied below.
  const dLat = 3300 / 111_320, dLng = dLat / Math.cos((lat * Math.PI) / 180)
  const box = [lat - dLat, lng - dLng, lat + dLat, lng + dLng].map(n => n.toFixed(4)).join(',')
  const byKey: Record<string, string[]> = {}
  for (const { tags } of Object.values(KINDS)) for (const [k, v] of tags) (byKey[k] ??= []).push(v)
  const parts = Object.entries(byKey).map(([k, vs]) => `nwr["${k}"~"^(${vs.join('|')})$"]["name"];`)
  const body = new URLSearchParams({ data: `[out:json][timeout:15][bbox:${box}];(${parts.join('')});out tags center 4000;` })
  const d = await fetchJsonRetry<{ remark?: string; elements?: { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[] }>(
    `https://${host}/api/interpreter`, { signal, timeout: 18_000, init: { method: 'POST', body } })
  if (!d.elements || /error/i.test(d.remark ?? '')) throw new Error('incomplete') // Overpass reports timeouts inside a 200
  return d.elements.flatMap((e): Amenity[] => {
    const la = e.lat ?? e.center?.lat, ln = e.lon ?? e.center?.lon, name = e.tags?.name
    const kind = (Object.keys(KINDS) as Kind[]).find(k => KINDS[k].tags.some(([a, b]) => e.tags?.[a] === b))
    return la === undefined || ln === undefined || !name || !kind ? [] : [{ kind, name, lat: la, lng: ln, miles: round(milesBetween(lat, lng, la, ln), 2) }]
  })
}

/** Last resort. Few, sequential requests: Photon blocks bursts, and place search depends on it too. */
const PHOTON_GROUPS: Kind[][] = [['grocery', 'gym', 'health'], ['cafe', 'restaurant'], ['park', 'school', 'transit']]
async function photon(lat: number, lng: number, signal: AbortSignal): Promise<Amenity[]> {
  const out: Amenity[] = []
  for (const kinds of PHOTON_GROUPS) {
    const q = new URLSearchParams({ lat: String(lat), lon: String(lng), radius: String(Math.max(...kinds.map(k => KINDS[k].r)) / 1000), limit: '50', lang: 'en' })
    kinds.forEach(k => KINDS[k].tags.forEach(([a, b]) => q.append('osm_tag', `${a}:${b}`)))
    const d = await fetchJson<{ features: { properties: { name?: string; osm_key?: string; osm_value?: string }; geometry: { coordinates: [number, number] } }[] }>(
      `https://photon.komoot.io/reverse?${q}`, { signal, timeout: 12_000 })
    for (const { properties: p, geometry } of d.features) {
      const [ln, la] = geometry.coordinates
      const kind = kinds.find(k => KINDS[k].tags.some(([a, b]) => p.osm_key === a && p.osm_value === b))
      if (kind && p.name) out.push({ kind, name: p.name, lat: la, lng: ln, miles: round(milesBetween(lat, lng, la, ln), 2) })
    }
  }
  return out
}

/** Starts the next source when the previous one fails or is slow; the first success wins and the rest are cancelled. */
function hedge<T>(tasks: ((s: AbortSignal) => Promise<T>)[], stepMs: number, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = new AbortController()
    const merged = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal
    let next = 0, failed = 0, done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (act: () => void) => { if (!done) { done = true; clearTimeout(timer); act(); stop.abort() } }
    const start = () => {
      clearTimeout(timer)
      if (done || next >= tasks.length) return
      tasks[next++](merged).then(v => finish(() => resolve(v)), e => {
        if (++failed === tasks.length || signal?.aborted) finish(() => reject(e))
        else start()
      })
      timer = setTimeout(start, stepMs)
    }
    start()
  })
}

/** Named OpenStreetMap places, nearest first, at most 12 per kind. [] when every source is down. */
export async function getAmenities(lat: number, lng: number, { signal }: Opts = {}): Promise<Amenity[]> {
  const key = `amen:${at(lat, lng)}`
  const hit = cacheGet<Amenity[]>(key, DAY)
  if (hit) return hit
  const found = await orNull(hedge([
    s => overpass('overpass-api.de', lat, lng, s),
    s => overpass('overpass.private.coffee', lat, lng, s),
    s => photon(lat, lng, s),
  ], 4000, signal))
  if (!found) return []
  const out = nearest(found)
  cacheSet(key, out)
  return out
}

export interface AreaPhoto { url: string; credit: string; page: string; extract: string }
interface WikiImage { url?: string; thumburl?: string; width?: number; height?: number; extmetadata?: Record<string, { value?: string }> }
interface WikiPage { title: string; missing?: boolean; pageimage?: string; extract?: string; fullurl?: string; pageprops?: Record<string, string>; imageinfo?: WikiImage[] }
const NOT_A_PHOTO = /\b(maps?|locator|location|seal|flags?|logo|coat|arms|emblem|insignia|icon|census|highlight(ed|ing)?|incorporated|unincorporated|montage of maps|diagram|chart|signature|wordmark|symbol)\b/i
const isPhotoFile = (f: string) => /\.(jpe?g|png|webp)$/i.test(f) && !NOT_A_PHOTO.test(f.replace(/[_\-.,()]/g, ' '))
const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim()

const wikiSlot = limiter(2)
async function wiki(params: Record<string, string>, signal?: AbortSignal): Promise<WikiPage[]> {
  const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', redirects: '1', ...params })
  const d = await wikiSlot(() => fetchJson<{ query?: { pages?: WikiPage[] } }>(`https://en.wikipedia.org/w/api.php?${q}`, { signal, name: 'Wikipedia' }))
  return d.query?.pages ?? []
}
const IMG = { prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '1280', iiextmetadatafilter: 'Artist|LicenseShortName' }

/** Drops the leftovers of stripped pronunciation guides: 'Austin (  AW-stin) is' -> 'Austin is'. */
const tidy = (s: string) => s.replace(/ ?\((?=[\s,;])[^)]*\)/g, '').replace(/\s+/g, ' ').trim()

function toPhoto(img: WikiImage | undefined, page: WikiPage): AreaPhoto | null {
  const url = img?.thumburl ?? img?.url
  if (!url || !page.fullurl) return null
  const artist = plain(img?.extmetadata?.Artist?.value ?? '').slice(0, 80), license = plain(img?.extmetadata?.LicenseShortName?.value ?? '')
  return { url, credit: [artist, license, 'Wikimedia Commons'].filter(Boolean).join(' · '), page: page.fullurl, extract: tidy(page.extract ?? '') }
}

/** A photo of the city from its Wikipedia article. Maps, seals and flags are skipped; null when nothing suitable exists. */
export async function getAreaPhoto(city: string, state: string, { signal }: Opts = {}): Promise<AreaPhoto | null> {
  return orNull(cached(`photo:${city}|${state}`.toLowerCase(), 7 * DAY, async () => {
    const [page] = await wiki({
      titles: `${city}, ${stateName(state)}`, prop: 'pageimages|extracts|info|pageprops', piprop: 'name', inprop: 'url',
      exintro: '1', explaintext: '1', exsentences: '3', ppprop: 'disambiguation',
    }, signal)
    if (!page || page.missing || page.pageprops?.disambiguation !== undefined) return null
    if (page.pageimage && isPhotoFile(page.pageimage)) {
      const [file] = await wiki({ ...IMG, titles: `File:${page.pageimage}` }, signal)
      const photo = toPhoto(file?.imageinfo?.[0], page)
      if (photo) return photo
    }
    const files = await wiki({ ...IMG, generator: 'images', gimlimit: '50', titles: page.title }, signal)
    const best = files
      .filter(f => isPhotoFile(f.title.replace(/^File:/, '')) && (f.imageinfo?.[0]?.width ?? 0) >= 800)
      .find(f => { const i = f.imageinfo![0]; return (i.width ?? 0) >= (i.height ?? Infinity) }) // landscape reads best as a header
    return toPhoto(best?.imageinfo?.[0], page)
  }))
}
