import 'maplibre-gl/dist/maplibre-gl.css'
import './zipmap.css'
import { AttributionControl, Map as GLMap, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Amenity, Listing, School, Zip } from '../lib/types'
import { ok, reducedMotion, textW, useTheme } from './util'

// Without this the bundled build looks for the worker beside the hashed chunk and never starts.
setWorkerUrl(workerUrl)

export interface ZipMetric { label: string; get: (z: Zip) => number | null; format: (n: number) => string; goodHigh: boolean }
export interface ZipMapProps {
  points: { zip: Zip; score: number | null }[]
  /** Colours the map by this instead of the match score. */
  metric?: ZipMetric
  selected?: string | null
  onSelect?: (zip: string) => void
  onHover?: (zip: string | null) => void
  /** [longitude, latitude], MapLibre order. */
  center?: [number, number]
  zoom?: number
  listings?: Listing[]
  onSelectListing?: (id: string) => void
  amenities?: Amenity[]
  schools?: School[]
  /** ZIP whose real boundary is drawn at any zoom. */
  outline?: string | null
  className?: string
  interactive?: boolean
}

// One green hue, monotonic in lightness. Index 4 is always the best end; the ramp runs away from the basemap.
const RAMP = { dark: ['#12491c', '#13701f', '#0f9a1e', '#1fca2c', '#8df58f'], light: ['#b9e2ba', '#83c987', '#46a94e', '#178328', '#00500b'] }
const NONE = { dark: '#5a6167', light: '#aab1b6' }
const SCORE: ZipMetric = { label: 'Match score', get: () => null, format: n => String(Math.round(n)), goodHigh: true }
const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/1/query'
const CENSUS = 'ZIP boundaries: <a href="https://www.census.gov/" target="_blank" rel="noopener">U.S. Census Bureau</a>'
const ESRI = 'Imagery: Powered by <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> | Esri, Maxar, Earthstar Geographics, and the GIS User Community'
const KIND: Record<Amenity['kind'], string> = { grocery: 'Grocery', cafe: 'Cafe', restaurant: 'Restaurant', park: 'Park', transit: 'Transit', school: 'School', health: 'Health care', gym: 'Gym' }
const POLY_ZOOM = 9
const styleUrl = (t: 'dark' | 'light') => `https://tiles.openfreemap.org/styles/${t === 'dark' ? 'dark' : 'positron'}`
const blank = (): StyleSpecification => ({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': cssVar('--surface') } }] })
const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888'
const fc = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features })
const short = (n: number) => '$' + new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: n >= 1e6 ? 2 : 0 }).format(n)
const hasGL = () => { try { const c = document.createElement('canvas'), g = c.getContext('webgl2') ?? c.getContext('webgl'); g?.getExtension('WEBGL_lose_context')?.loseContext(); return !!g } catch { return false } }

type Row = { zip: Zip; v: number | null; q: number }
type Box = [number, number, number, number]
const inside = (a: Box, b: Box) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3]
// Real polygons survive remounts for the session. A finer tier replaces a coarser one.
const shapes = new Map<string, { tier: number; geometry: Geometry }>()
const boxes: { box: Box; tier: number }[] = []
const OFFSET = [0.002, 0.0006, 0.00015]
const tierOf = (z: number) => (z < 10.5 ? 0 : z < 12.5 ? 1 : 2)

async function fetchShapes(params: Record<string, string>, tier: number, signal: AbortSignal) {
  const q = new URLSearchParams({ where: '1=1', outFields: 'ZCTA5', outSR: '4326', f: 'geojson', geometryPrecision: '5', maxAllowableOffset: String(OFFSET[tier]), ...params })
  const r = await fetch(`${TIGER}?${q}`, { signal })
  if (!r.ok) throw new Error(String(r.status))
  const j = await r.json() as FeatureCollection
  if (!Array.isArray(j.features)) throw new Error('bad response')
  if (shapes.size > 4000) { shapes.clear(); boxes.length = 0 }
  for (const f of j.features) {
    const z = f.properties?.ZCTA5
    if (typeof z === 'string' && f.geometry && (shapes.get(z)?.tier ?? -1) <= tier) shapes.set(z, { tier, geometry: f.geometry })
  }
}

export default function ZipMap(props: ZipMapProps) {
  const { points, metric, selected = null, center, zoom, listings, amenities, schools, outline = null, className = '', interactive = true } = props
  const theme = useTheme()
  const m = metric ?? SCORE
  const host = useRef<HTMLDivElement>(null), tip = useRef<HTMLDivElement>(null), map = useRef<GLMap | null>(null)
  const [broken, setBroken] = useState(false)
  const [sat, setSat] = useState(false)
  const [far, setFar] = useState(true)
  const [ready, setReady] = useState(0) // bumps on every style install

  const { rows, edges, min, max, gaps } = useMemo(() => {
    const vals = points.map(p => { const v = metric ? metric.get(p.zip) : p.score; return ok(v) ? v : null })
    const s = vals.filter(v => v != null).sort((a, b) => a - b)
    const e = s.length ? [...new Set([0.2, 0.4, 0.6, 0.8].map(p => s[Math.min(s.length - 1, Math.floor(p * s.length))]))].filter(v => v > s[0]) : []
    const rows = new Map<string, Row>()
    points.forEach((p, i) => { const v = vals[i]; rows.set(p.zip.zip, { zip: p.zip, v, q: v == null ? -1 : e.filter(b => v >= b).length }) })
    return { rows, edges: e, min: s[0], max: s[s.length - 1], gaps: s.length < vals.length }
  }, [points, metric])

  // Classes spread over the ramp even when ties leave fewer than five; reversed when low is good.
  const classes = edges.length + 1
  const swatch = (q: number) => { const r = classes === 1 ? 4 : Math.round((q / (classes - 1)) * 4); return RAMP[theme][m.goodHigh ? r : 4 - r] }
  const rank = (q: number) => (q < 0 ? -1 : m.goodHigh ? q : classes - 1 - q)

  const pointData = useMemo(() => fc([...rows.values()].filter(r => ok(r.zip.lat) && ok(r.zip.lng)).map(r => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [r.zip.lng, r.zip.lat] }, properties: { zip: r.zip.zip, q: r.q, k: rank(r.q) },
  }))), [rows, m.goodHigh]) // eslint-disable-line react-hooks/exhaustive-deps

  // Everything map callbacks need, always current.
  const now = useRef({ props, rows, m, pointData, theme, sat, swatch, classes })
  now.current = { props, rows, m, pointData, theme, sat, swatch, classes }

  const api = useRef<{ install: () => void; polys: () => void; paint: () => void; load: () => void } | null>(null)

  /* ---------- create once ---------- */
  useEffect(() => {
    const el = host.current
    if (!el) return
    if (!hasGL()) { setBroken(true); return }
    let g: GLMap
    const { props: p0, theme: t0 } = now.current
    try {
      g = new GLMap({
        container: el, style: styleUrl(t0), interactive: p0.interactive !== false, attributionControl: false, maxZoom: 18, dragRotate: false, pitchWithRotate: false,
        ...(p0.center ? { center: p0.center, zoom: p0.zoom ?? 10 } : { bounds: [[-125, 24.3], [-66.5, 49.6]] as [[number, number], [number, number]], fitBoundsOptions: { padding: 12 } }),
      })
    } catch { setBroken(true); return }
    map.current = g
    g.touchZoomRotate.disableRotation()
    g.addControl(new AttributionControl({ compact: true }), 'bottom-right')
    if (p0.interactive !== false) g.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    g.getCanvas().setAttribute('aria-label', 'Map of ZIP codes. Arrow keys pan, plus and minus zoom, Enter selects the ZIP nearest the center.')

    const src = (id: string) => g.getSource(id) as GeoJSONSource | undefined
    const color = (): any => {
      const { classes: n, swatch: s, theme: t } = now.current
      const out: unknown[] = ['match', ['get', 'q']]
      for (let i = 0; i < n; i++) out.push(i, s(i))
      return [...out, NONE[t]]
    }
    const paint = () => {
      const { props: p, sat: on, theme: t } = now.current
      if (!g.getLayer('hs-pts')) return
      for (const id of ['hs-pts', 'hs-pts-near']) g.setPaintProperty(id, 'circle-color', color())
      g.setPaintProperty('hs-zcta', 'fill-color', color())
      g.setPaintProperty('hs-zcta', 'fill-opacity', ['case', ['<', ['get', 'q'], 0], 0.12, on ? 0.35 : t === 'dark' ? 0.62 : 0.7])
      g.setFilter('hs-sel-pt', ['==', ['get', 'zip'], p.selected ?? ''])
      g.setFilter('hs-sel-line', ['==', ['get', 'zip'], p.selected ?? ''])
      const mine = new Set(['hs-sat', 'hs-zcta', 'hs-zcta-line', 'hs-sel-line', 'hs-outline', 'hs-pts', 'hs-pts-near', 'hs-sel-pt', 'hs-poi'])
      for (const l of g.getStyle().layers) {
        if (mine.has(l.id) || l.type === 'symbol' || l.type === 'background' || l.id.startsWith('boundary')) continue
        g.setLayoutProperty(l.id, 'visibility', on ? 'none' : 'visible')
      }
      g.setLayoutProperty('hs-sat', 'visibility', on ? 'visible' : 'none')
    }
    const polys = () => {
      if (!src('hs-zcta')) return
      const { rows: r, props: p } = now.current, feats: Feature[] = []
      for (const [zip, s] of shapes) feats.push({ type: 'Feature', geometry: s.geometry, properties: { zip, q: r.get(zip)?.q ?? -2 } })
      src('hs-zcta')!.setData(fc(feats))
      // A circle only yields to its own polygon, so a failed or partial load never leaves a hole.
      g.setFilter('hs-pts-near', shapes.size ? ['!', ['in', ['get', 'zip'], ['literal', [...shapes.keys()]]]] : null)
      const o = p.outline ? shapes.get(p.outline) : null
      src('hs-outline')!.setData(fc(o ? [{ type: 'Feature', geometry: o.geometry, properties: {} }] : []))
    }
    const install = () => {
      if (g.getSource('hs-pts')) return
      const layers = g.getStyle().layers
      const label = layers[layers.findLastIndex(l => l.type !== 'symbol') + 1]?.id // place names, above every road
      const road = layers.find(l => /^(tunnel|aeroway|road|highway)/.test(l.id))?.id ?? label
      const ink = cssVar('--ink'), bg = cssVar('--bg')
      g.addSource('hs-sat', { type: 'raster', tiles: ['https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: ESRI })
      g.addSource('hs-zcta', { type: 'geojson', data: fc([]), attribution: CENSUS })
      g.addSource('hs-outline', { type: 'geojson', data: fc([]) })
      g.addSource('hs-pts', { type: 'geojson', data: now.current.pointData })
      g.addSource('hs-poi', { type: 'geojson', data: fc([]) })
      g.addLayer({ id: 'hs-sat', type: 'raster', source: 'hs-sat', layout: { visibility: 'none' } }, road)
      g.addLayer({ id: 'hs-zcta', type: 'fill', source: 'hs-zcta', minzoom: POLY_ZOOM, paint: { 'fill-color': NONE.dark } }, road)
      g.addLayer({ id: 'hs-zcta-line', type: 'line', source: 'hs-zcta', minzoom: POLY_ZOOM, paint: { 'line-color': bg, 'line-width': 1.5 } }, label)
      g.addLayer({ id: 'hs-sel-line', type: 'line', source: 'hs-zcta', minzoom: POLY_ZOOM, layout: { 'line-join': 'round' }, paint: { 'line-color': ink, 'line-width': 2.5 } }, label)
      g.addLayer({ id: 'hs-outline', type: 'line', source: 'hs-outline', layout: { 'line-join': 'round' }, paint: { 'line-color': ink, 'line-width': 2.5 } }, label)
      const sort = { 'circle-sort-key': ['get', 'k'] as any }
      g.addLayer({ id: 'hs-pts', type: 'circle', source: 'hs-pts', maxzoom: POLY_ZOOM, layout: sort, paint: { 'circle-radius': ['interpolate', ['exponential', 1.6], ['zoom'], 3, 1.3, 6, 3, 9, 8], 'circle-opacity': 0.9 } }, label)
      g.addLayer({ id: 'hs-pts-near', type: 'circle', source: 'hs-pts', minzoom: POLY_ZOOM, layout: sort, paint: { 'circle-radius': 8, 'circle-opacity': 0.9, 'circle-stroke-width': 2, 'circle-stroke-color': bg } }, label)
      g.addLayer({ id: 'hs-sel-pt', type: 'circle', source: 'hs-pts', maxzoom: POLY_ZOOM, paint: { 'circle-radius': 8, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 2.5, 'circle-stroke-color': ink } })
      g.addLayer({ id: 'hs-poi', type: 'circle', source: 'hs-poi', paint: { 'circle-radius': 5.5, 'circle-color': ['match', ['get', 'school'], 1, cssVar('--s2'), cssVar('--s3')] as any, 'circle-stroke-width': 2, 'circle-stroke-color': bg } })
      // The dark basemap's place names are too faint to orient by.
      if (now.current.theme === 'dark') for (const l of layers) if (l.type === 'symbol' && l.id.startsWith('place_')) { g.setPaintProperty(l.id, 'text-color', '#c3cace'); g.setPaintProperty(l.id, 'text-halo-color', '#000'); g.setPaintProperty(l.id, 'text-halo-width', 1.2) }
      paint(); polys(); setReady(n => n + 1)
    }

    // On small screens the credits would sit on the legend, so they fold into their (i) button after being shown.
    let fold = 0
    g.once('idle', () => { fold = window.setTimeout(() => { if (el.clientWidth < 640) el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show') }, 4000) })
    let timer = 0, ctl: AbortController | null = null, outCtl: AbortController | null = null, outZip = ''
    const load = () => {
      setFar(g.getZoom() < 10)
      const want = now.current.props.outline
      if (want && !shapes.has(want) && outZip !== want && /^\d{5}$/.test(want)) {
        outZip = want; outCtl?.abort(); outCtl = new AbortController()
        fetchShapes({ where: `ZCTA5='${want}'` }, 2, outCtl.signal).then(polys).catch(() => { if (outZip === want) outZip = '' })
      }
      clearTimeout(timer)
      if (g.getZoom() < POLY_ZOOM) { ctl?.abort(); return }
      timer = window.setTimeout(() => {
        const b = g.getBounds(), view: Box = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], tier = tierOf(g.getZoom())
        if (boxes.some(k => k.tier >= tier && inside(view, k.box))) return
        ctl?.abort(); ctl = new AbortController()
        const dx = (view[2] - view[0]) * 0.2, dy = (view[3] - view[1]) * 0.2, box: Box = [view[0] - dx, view[1] - dy, view[2] + dx, view[3] + dy]
        fetchShapes({ geometry: box.map(n => n.toFixed(5)).join(), geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects' }, tier, ctl.signal)
          .then(() => { boxes.push({ box, tier }); polys() }).catch(() => { /* circles stay */ })
      }, 280)
    }
    api.current = { install, polys, paint, load }

    /* tooltip + selection */
    const hide = () => { if (tip.current) tip.current.style.visibility = 'hidden' }
    let hovered: string | null = null
    const hover = (zip: string | null) => { if (zip !== hovered) { hovered = zip; now.current.props.onHover?.(zip) } }
    const place = (x: number, y: number, head: string, lines: string[]) => {
      const t = tip.current
      if (!t) return
      const b = document.createElement('b'); b.textContent = head
      t.replaceChildren(b, ...lines.map(s => { const d = document.createElement('div'); d.textContent = s; return d }))
      const W = el.clientWidth, H = el.clientHeight, w = t.offsetWidth, h = t.offsetHeight
      t.style.transform = `translate(${Math.max(4, x + 14 + w > W ? x - w - 14 : x + 14)}px,${Math.max(4, Math.min(H - h - 4, y + 14))}px)`
      t.style.visibility = 'visible'
    }
    const zipTip = (zip: string, x: number, y: number) => {
      const { rows: r, m: k } = now.current, row = r.get(zip)
      if (row) place(x, y, row.v == null ? 'No data' : k.format(row.v), [k.label, `${row.zip.city}, ${row.zip.state} ${zip}`])
      else place(x, y, `ZIP ${zip}`, ['No data'])
    }
    const pick = (x: number, y: number, slop: number) => {
      if (!g.getLayer('hs-pts')) return null
      const area: [[number, number], [number, number]] = [[x - slop, y - slop], [x + slop, y + slop]]
      const poi = g.queryRenderedFeatures(area, { layers: ['hs-poi'] })[0]
      if (poi) return { poi: poi.properties }
      const near = g.queryRenderedFeatures(area, { layers: ['hs-pts', 'hs-pts-near'] })
      let zip: string | null = null, d = Infinity
      for (const f of near) { const q = g.project((f.geometry as any).coordinates), e = (q.x - x) ** 2 + (q.y - y) ** 2; if (e < d) { d = e; zip = f.properties.zip } }
      zip ??= g.queryRenderedFeatures([x, y], { layers: ['hs-zcta'] })[0]?.properties.zip ?? null
      return zip ? { zip } : null
    }
    if (p0.interactive !== false) {
      g.on('mousemove', e => {
        const h = pick(e.point.x, e.point.y, 6)
        g.getCanvas().style.cursor = h && 'zip' in h && now.current.props.onSelect ? 'pointer' : ''
        if (!h) { hide(); hover(null) }
        else if (h.poi) { hover(null); place(e.point.x, e.point.y, h.poi.name, [h.poi.sub]) }
        else { hover(h.zip!); zipTip(h.zip!, e.point.x, e.point.y) }
      })
      g.on('mouseout', () => { hide(); hover(null) })
      g.on('movestart', hide)
      g.on('click', e => {
        const h = pick(e.point.x, e.point.y, 10)
        if (h?.poi) place(e.point.x, e.point.y, h.poi.name, [h.poi.sub])
        else if (h?.zip && now.current.rows.has(h.zip)) now.current.props.onSelect?.(h.zip)
      })
      const canvas = g.getCanvas()
      const mid = () => ({ x: el.clientWidth / 2, y: el.clientHeight / 2 })
      const nearest = () => { const c = mid(); for (const s of [4, 30, 90, 200]) { const h = pick(c.x, c.y, s); if (h && 'zip' in h) return h.zip! } return null }
      g.on('moveend', () => { if (canvas.matches(':focus-visible')) { const z = nearest(), c = mid(); if (z) { zipTip(z, c.x, c.y); hover(z) } } })
      canvas.addEventListener('keydown', e => { if (e.key === 'Enter') { const z = nearest(); if (z && now.current.rows.has(z)) now.current.props.onSelect?.(z) } })
      canvas.addEventListener('blur', hide)
    }

    let fellBack = false
    g.on('style.load', () => { fellBack = false; install(); load() })
    g.on('error', () => { // basemap unreachable: keep the data on a plain ground
      if (!fellBack && !g.getSource('hs-pts') && !g.isStyleLoaded()) { fellBack = true; g.setStyle(blank(), { diff: false }) }
    })
    g.on('moveend', load)
    return () => { clearTimeout(timer); clearTimeout(fold); ctl?.abort(); outCtl?.abort(); api.current = null; map.current = null; g.remove() }
  }, [])

  /* ---------- react to props ---------- */
  const firstTheme = useRef(theme)
  useEffect(() => { if (firstTheme.current !== theme) { firstTheme.current = theme; map.current?.setStyle(styleUrl(theme), { diff: false }) } }, [theme])
  useEffect(() => {
    if (!ready) return
    ;(map.current?.getSource('hs-pts') as GeoJSONSource | undefined)?.setData(pointData)
    api.current?.polys(); api.current?.paint()
  }, [pointData, ready])
  useEffect(() => { if (ready && map.current?.getLayer('hs-pts')) api.current?.paint() }, [selected, sat, ready])
  useEffect(() => { if (ready) { api.current?.polys(); api.current?.load() } }, [outline, ready])

  const lng = center?.[0], lat = center?.[1], moved = useRef(false)
  useEffect(() => {
    if (!moved.current) { moved.current = true; return }
    const g = map.current
    if (!g || !ok(lng) || !ok(lat)) return
    const to = { center: [lng, lat] as [number, number], zoom: zoom ?? Math.max(g.getZoom(), 10) }
    if (reducedMotion()) g.jumpTo(to); else g.flyTo({ ...to, duration: 1200 })
  }, [lng, lat, zoom])

  useEffect(() => {
    const s = ready ? map.current?.getSource('hs-poi') as GeoJSONSource | undefined : undefined
    s?.setData(fc([
      ...(amenities ?? []).map(a => ({ a, school: 0, sub: `${KIND[a.kind] ?? a.kind}, ${a.miles.toFixed(1)} mi` })),
      ...(schools ?? []).map(a => ({ a, school: 1, sub: `${a.level} school, ${a.miles.toFixed(1)} mi` })),
    ].filter(x => ok(x.a.lat) && ok(x.a.lng)).map(x => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [x.a.lng, x.a.lat] }, properties: { name: x.a.name, sub: x.sub, school: x.school } }))))
  }, [amenities, schools, ready])

  useEffect(() => {
    const g = map.current
    if (!g || !listings?.length) return
    const made = listings.filter(l => ok(l.lat) && ok(l.lng)).map(l => {
      const wrap = document.createElement('div'), b = document.createElement('button')
      wrap.className = 'hs-marker'; b.className = 'hs-pill'; b.type = 'button'
      b.textContent = ok(l.price) ? short(l.price) : 'Ask'
      b.setAttribute('aria-label', `${l.address}, ${ok(l.price) ? short(l.price) : 'price not listed'}`)
      b.addEventListener('click', e => { e.stopPropagation(); now.current.props.onSelectListing?.(l.id) })
      wrap.append(b)
      const k = new Marker({ element: wrap }).setLngLat([l.lng!, l.lat!]).addTo(g)
      for (const a of ['role', 'aria-label', 'tabindex']) wrap.removeAttribute(a)
      return k
    })
    return () => made.forEach(k => k.remove())
  }, [listings, broken])

  const labels = edges.map(m.format)
  const cell = Math.max(34, ...labels.map(t => textW(t, 10) + 8))
  const keys = [schools?.length ? { c: 'var(--s2)', t: 'Schools' } : null, amenities?.length ? { c: 'var(--s3)', t: 'Amenities' } : null].filter(k => k != null)
  return (
    <div className={`hs-map ${className}`} data-far={far} role="region" aria-label={`Map colored by ${m.label}`}>
      {broken
        ? <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-6 text-center"><p className="m-0 font-semibold text-ink">This browser can't draw the map</p><p className="m-0 text-[13px] text-ink2">Turn on hardware acceleration (WebGL) and reload. Every ZIP is still available in the list.</p></div>
        : <div ref={host} style={{ position: 'absolute', inset: 0 }} />}
      {!broken && <>
        <div ref={tip} className="hs-tip" aria-hidden />
        {interactive && <button type="button" aria-pressed={sat} onClick={() => setSat(s => !s)} className="absolute left-3 top-3 z-[3] min-h-9 rounded-full px-3.5 text-[13px] font-semibold" style={{ background: sat ? 'var(--ink)' : 'var(--surface)', color: sat ? 'var(--bg)' : 'var(--ink)', border: '1px solid var(--line)' }}>Satellite</button>}
        {interactive && points.length > 0 && (
          <div className="pointer-events-none absolute bottom-3 left-3 z-[3] rounded-xl px-3 py-2" style={{ background: 'color-mix(in srgb, var(--surface) 92%, transparent)', border: '1px solid var(--line)', maxWidth: 'calc(100% - 64px)' }}>
            <div className="text-[12px] font-semibold text-ink">{m.label}{edges.length > 0 && <span className="font-normal text-ink2"> · {theme === 'dark' ? 'brighter' : 'darker'} is better</span>}</div>
            {ok(min) && ok(max) ? (
              <div role="img" aria-label={edges.length ? `${classes} groups from ${m.format(min)} to ${m.format(max)}, split at ${labels.join(', ')}` : `All ${m.format(min)}`} className="mt-1.5">
                <div className="flex gap-0.5">{Array.from({ length: classes }, (_, q) => <span key={q} style={{ width: cell - 2, height: 8, borderRadius: 2, background: swatch(q) }} />)}</div>
                <div className="num relative h-4 text-[10px] text-ink2" style={{ width: cell * classes }}>{labels.map((t, i) => <span key={i} className="absolute top-0.5 -translate-x-1/2 whitespace-nowrap" style={{ left: cell * (i + 1) - 1 }}>{t}</span>)}</div>
              </div>
            ) : <div className="text-[12px] text-ink3">No data</div>}
            {(gaps && ok(min) || keys.length > 0) && <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-ink2">
              {gaps && ok(min) && <span className="flex items-center gap-1.5"><i style={{ width: 8, height: 8, borderRadius: 4, background: NONE[theme] }} />No data</span>}
              {keys.map(k => <span key={k.t} className="flex items-center gap-1.5"><i style={{ width: 8, height: 8, borderRadius: 4, background: k.c }} />{k.t}</span>)}
            </div>}
          </div>
        )}
      </>}
    </div>
  )
}
