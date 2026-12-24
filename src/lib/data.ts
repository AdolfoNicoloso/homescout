import { useEffect, useState } from 'react'
import type { CrimeFile, HistoryFile, Hood, HoodsFile, MetaFile, Zip, ZipField, ZipHistory, ZipsFile } from './types'

const base = import.meta.env.BASE_URL + 'data/'
/** Static hosting answers the odd 503, so retry anything but a real 404. */
async function getJson(path: string, tries = 3): Promise<unknown> {
  for (let i = 0; ; i++) {
    try { const r = await fetch(base + path, { cache: 'no-cache' }); if (r.ok) return await r.json(); if (r.status === 404) throw Object.assign(new Error(`${path}: 404`), { final: true }); throw new Error(`${path}: ${r.status}`) }
    catch (e) { if (i + 1 >= tries || (e as { final?: boolean }).final) throw e; await new Promise(r => setTimeout(r, 600 * 2 ** i)) }
  }
}
const cache = new Map<string, Promise<unknown>>()
function load<T>(path: string): Promise<T> {
  let p = cache.get(path)
  if (!p) { p = getJson(path); cache.set(path, p); p.catch(() => cache.delete(path)) }
  return p as Promise<T>
}
export interface Core { zips: Zip[]; byZip: Map<string, Zip>; meta: MetaFile; rate: number|null; rateDate: string|null; rank: (f: ZipField, v: number|null) => number|null }

let core: Promise<Core>|null = null
export function loadCore(): Promise<Core> {
  return core ??= Promise.all([load<ZipsFile>('zips.json'), load<MetaFile>('meta.json')]).then(([f, meta]) => {
    const zips = f.rows.map(r => { const o: Record<string, unknown> = {}; f.fields.forEach((k, i) => { o[k] = r[i] }); return o as unknown as Zip })
    const sorted = new Map<ZipField, number[]>()
    const rank = (k: ZipField, v: number|null) => {
      if (v == null) return null
      let a = sorted.get(k)
      if (!a) { a = (zips.map(z => z[k]).filter(x => typeof x === 'number') as number[]).sort((x, y) => x - y); sorted.set(k, a) }
      if (!a.length) return null
      let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m }
      let hi2 = a.length, l2 = lo; while (l2 < hi2) { const m = (l2 + hi2) >> 1; if (a[m] <= v) l2 = m + 1; else hi2 = m }
      return (lo + l2) / 2 / a.length * 100
    }
    const last = meta.mortgage30.at(-1)
    return { zips, byZip: new Map(zips.map(z => [z.zip, z])), meta, rate: last?.rate ?? null, rateDate: last?.date ?? null, rank }
  }).catch(e => { core = null; throw e })
}
export const loadHistory = (zip: string): Promise<ZipHistory|null> => load<HistoryFile>(`history/${zip.slice(0, 3)}.json`).then(h => h[zip] ?? null).catch(() => null)
export const loadHoods = (state: string, city: string): Promise<Hood[]> => load<HoodsFile>(`hoods/${state}.json`).then(h => h.filter(x => x.city === city).sort((a, b) => b.value - a.value)).catch(() => [])
export const loadCrime = (city: string, state: string) => load<CrimeFile>('crime.json').then(c => c[`${city}|${state}`] ?? null).catch(() => null)

/** undefined = loading */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): T|null|undefined {
  const [v, set] = useState<T|null|undefined>(undefined)
  useEffect(() => { let on = true; set(undefined); fn().then(x => on && set(x), () => on && set(null)); return () => { on = false } }, deps) // eslint-disable-line
  return v
}
