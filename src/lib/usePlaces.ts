import { useEffect, useMemo, useState } from 'react'
import type { Core } from './data'
import { searchPlace, type PlaceResult } from '../live/geocode'

let index: { key: string; label: string; state: string; lat: number; lng: number; zip: string; pop: number }[]|null = null
/** One entry per city, located at its most populous ZIP. */
const cities = (core: Core) => index ??= [...core.zips.reduce((m, z) => { const k = `${z.city}, ${z.state}`, p = z.pop ?? 0, o = m.get(k); if (!o) m.set(k, { key: k.toLowerCase(), label: k, state: z.state, lat: z.lat, lng: z.lng, zip: z.zip, pop: p, top: p }); else { o.pop += p; if (p > o.top) { o.top = p; o.lat = z.lat; o.lng = z.lng; o.zip = z.zip } } return m }, new Map<string, { key: string; label: string; state: string; lat: number; lng: number; zip: string; pop: number; top: number }>()).values()].sort((a, b) => b.pop - a.pop)
export function localPlaces(core: Core, q: string): PlaceResult[] {
  const s = q.trim().toLowerCase().replace(/\s+/g, ' ')
  if (/^\d{3,5}$/.test(s)) return core.zips.filter(z => z.zip.startsWith(s)).slice(0, 5).map(z => ({ label: `${z.zip}, ${z.city}, ${z.state}`, kind: 'zip' as const, lat: z.lat, lng: z.lng, zip: z.zip, city: z.city, state: z.state }))
  if (s.length < 2 || /^\d/.test(s)) return []
  const flat = s.replace(/,/g, '')
  return cities(core).filter(c => c.key.replace(',', '').startsWith(flat)).slice(0, 5).map(c => ({ label: c.label, kind: 'city' as const, lat: c.lat, lng: c.lng, zip: c.zip, city: c.label.split(', ')[0], state: c.state }))
}
/** Instant results from our own data, then addresses and neighborhoods from the live geocoder. */
export function usePlaces(core: Core, q: string) {
  const local = useMemo(() => localPlaces(core, q), [core, q]), [live, setLive] = useState<PlaceResult[]>([]), [err, setErr] = useState<string|null>(null)
  useEffect(() => { setLive([]); setErr(null); if (q.trim().length < 4 || /^\d{1,5}$/.test(q.trim()) || local.length >= 4) return; const c = new AbortController(), t = setTimeout(() => searchPlace(q, { signal: c.signal, onError: m => { if (!c.signal.aborted) setErr(m) } }).then(x => { if (!c.signal.aborted) setLive(x) }).catch(() => {}), 400); return () => { clearTimeout(t); c.abort() } }, [q, local.length])
  return { hits: [...local, ...live.filter(h => !(h.kind === 'city' && local.some(l => l.label === `${h.city}, ${h.state}`)))].slice(0, 7), err: local.length ? null : err }
}
