/**
 * FBI crime rates from the annual "Crime in the United States" tables on the Crime Data Explorer downloads page:
 *   Table 8 city agencies, Table 10 sheriffs and county police, Table 5 state rates.
 * Tables 8 and 10 list only agencies that reported all 12 months. About six small files a run; a refusal is never retried.
 */
import { inflateRawSync } from 'node:zlib'
import { norm, normCounty, indexAgencies, matchAgency, bareName } from './cities.mjs'

const API = 'https://cde.ucr.cjis.gov/LATEST/s3/signedurl?key='
async function once(url) {
  for (let i = 0; ; i++) {
    let r
    try { r = await fetch(url, { signal: AbortSignal.timeout(90_000) }) } catch (e) { if (i) throw e; continue } // one retry for a dropped connection only
    if (!r.ok) throw new Error(`the FBI download service answered HTTP ${r.status}`)
    return r
  }
}
async function download(key) {
  const url = (await (await once(API + key)).json())[key]
  if (!url) throw new Error('the FBI download service has no file ' + key)
  return Buffer.from(await (await once(url)).arrayBuffer())
}

/** name -> Buffer for a zip held in memory */
function unzip(buf) {
  const out = {}, eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  let p = buf.readUInt32LE(eocd + 16)
  for (let n = buf.readUInt16LE(eocd + 10); n--;) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), at = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nl)
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
    Object.defineProperty(out, name, { enumerable: true, get() { const s = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), raw = buf.subarray(s, s + size); return method === 8 ? inflateRawSync(raw) : raw } })
  }
  return out
}
const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&')
/** First sheet as an array of {A: text, B: text, ...} */
function sheet(xlsx) {
  const f = unzip(xlsx), S = [...f['xl/sharedStrings.xml'].toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')))
  return [...f['xl/worksheets/sheet1.xml'].toString('utf8').matchAll(/<row [^>]*(?<!\/)>([\s\S]*?)<\/row>/g)].map(r => {
    const o = {}
    for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*)(?<!\/)>([\s\S]*?)<\/c>/g)) { const v = /<v>([\s\S]*?)<\/v>/.exec(c[3]); if (v) o[c[1]] = / t="s"/.test(c[2]) ? S[+v[1]] : unxml(v[1]) }
    return o
  })
}
const STATE = Object.fromEntries('Alabama AL|Alaska AK|Arizona AZ|Arkansas AR|California CA|Colorado CO|Connecticut CT|Delaware DE|District of Columbia DC|Florida FL|Georgia GA|Hawaii HI|Idaho ID|Illinois IL|Indiana IN|Iowa IA|Kansas KS|Kentucky KY|Louisiana LA|Maine ME|Maryland MD|Massachusetts MA|Michigan MI|Minnesota MN|Mississippi MS|Missouri MO|Montana MT|Nebraska NE|Nevada NV|New Hampshire NH|New Jersey NJ|New Mexico NM|New York NY|North Carolina NC|North Dakota ND|Ohio OH|Oklahoma OK|Oregon OR|Pennsylvania PA|Rhode Island RI|South Carolina SC|South Dakota SD|Tennessee TN|Texas TX|Utah UT|Vermont VT|Virginia VA|Washington WA|West Virginia WV|Wisconsin WI|Wyoming WY'.split('|').map(s => [s.slice(0, -3).toLowerCase(), s.slice(-2)]))
const stateOf = s => STATE[String(s ?? '').replace(/[\d,\s]+$/, '').trim().toLowerCase()]
const int = s => (/^\d+$/.test(s ?? '') ? +s : null)
const clean = s => String(s).replace(/\s*\d[\d,\s]*$/, '').replace(/\s+/g, ' ').trim() // footnote marks

/** Locate columns by header text, since the layout differs slightly between years. State names appear once per block in some years. */
function table(rows, nameHead) {
  const hi = rows.findIndex(r => Object.values(r).some(x => /^violent\s*crime/i.test(x)))
  if (hi < 0) throw new Error('unexpected FBI table layout')
  const col = re => Object.entries(rows[hi]).find(([, t]) => re.test(t.replace(/\s+/g, ' ')))?.[0]
  const C = { s: col(/^state/i), n: col(nameHead), pop: col(/^population/i), v: col(/^violent crime/i), p: col(/^property crime/i) }
  if (!C.s || !C.n || !C.v || !C.p) throw new Error('FBI table columns not found')
  const out = []; let st
  for (const r of rows.slice(hi + 1)) {
    if (r[C.s] && stateOf(r[C.s])) st = stateOf(r[C.s])
    const v = int(r[C.v]), p = int(r[C.p])
    if (st && r[C.n] && (v !== null || p !== null)) out.push({ state: st, name: clean(r[C.n]), pop: C.pop ? int(r[C.pop]) : null, v, p })
  }
  return out
}
const yearOf = rows => +(/(20\d\d)\s*$/.exec(rows.slice(0, 4).map(r => r.A ?? '').find(x => /20\d\d\s*$/.test(x)) ?? '')?.[1] ?? 0)
const cityKey = r => `${norm(r.name)}|${r.state}`

/** Bring the store up to date. Archives are only downloaded for years it does not hold. */
export async function updateCrime(store, { today, log }) {
  const t8 = sheet(await download('_all/Table8.xlsx')), year = yearOf(t8)
  if (!(year >= 2025)) throw new Error('could not read the year of FBI Table 8')
  const shift = y => { while (store.years.at(-1) < y) { store.years.push(store.years.at(-1) + 1); for (const a of Object.values(store.cities)) { a.v.push(null); a.p.push(null) } } while (store.years.length > 10) { store.years.shift(); for (const a of Object.values(store.cities)) { a.v.shift(); a.p.shift() } } }
  store.years = store.years?.length ? store.years : [year]; store.cities ??= {}; store.loaded ??= []
  shift(year)
  const put = (rows, y) => {
    const i = store.years.indexOf(y), list = table(rows, /^city/i)
    if (list.length < 3000) throw new Error(`FBI Table 8 for ${y} has only ${list.length} cities`)
    for (const r of list) {
      if (!r.pop) continue
      const c = (store.cities[cityKey(r)] ??= { n: r.name, pop: null, v: store.years.map(() => null), p: store.years.map(() => null) })
      if (y === year || c.p.at(-1) === null) c.pop = r.pop // archives run oldest first, so a city that stopped reporting keeps its newest population
      const real = r.p > 0 && r.p < r.pop / 2 // a year without one theft, or with one per two residents, is not a usable rate
      if (real) { c.p[i] = Math.round(r.p / r.pop * 1e5); c.v[i] = r.v === null ? null : Math.round(r.v / r.pop * 1e5) }
    }
    log(`  crime ${y}: ${list.length} city agencies`)
  }
  put(t8, year)
  for (const y of store.years.filter(y => y >= 2020 && y < year && !store.loaded.includes(y))) {
    const f = unzip(await download(`cius/${y}/offenses-known-to-le-${y}.zip`)), k = Object.keys(f).find(n => /Table_8_.*_by_State_by_City_\d{4}\.xlsx$/.test(n))
    put(sheet(f[k]), y); store.loaded.push(y)
  }
  store.sheriffs = {}
  for (const r of table(sheet(await download('_all/Table10.xlsx')), /^county/i)) {
    const police = / police department$/i.test(r.name), k = `${normCounty(r.name.replace(/ (county )?police department$/i, ''))}|${r.state}`
    const e = (store.sheriffs[k] ??= { v: 0, p: 0, police: false }); e.v += r.v ?? 0; e.p += r.p ?? 0; e.police ||= police
  }
  const est = unzip(await download(`cius/${year}/cius-estimations-${year}.zip`)), k5 = Object.keys(est).find(n => /Table_5_/.test(n))
  const states = {}; let st, total = false
  for (const r of sheet(est[k5])) {
    if (stateOf(r.A)) { st = stateOf(r.A); total = false }
    if (/^(state )?total/i.test(r.B ?? '')) total = true
    if (total && st && /^rate per 100,000/i.test(r.C ?? '') && !states[st]) states[st] = { v: Math.round(+r.E), p: Math.round(+r.J) }
  }
  if (Object.keys(states).length < 50) throw new Error('FBI Table 5 has too few states')
  Object.assign(store, { states, year, at: today })
  if (!store.loaded.includes(year)) store.loaded = store.loaded.filter(y => y < year)
}

// Rural policing there is done by state police, whose figures are not in Table 10, so a sheriff's row would not complete the county.
const STATE_POLICED = new Set(['AK', 'CT', 'DE', 'KY', 'MA', 'ME', 'NH', 'NJ', 'NY', 'PA', 'RI', 'VT', 'WV'])
// A combined county figure under a quarter of its state's rate means someone else is taking the reports, not that the county is that safe.
const FLOOR = 0.25

/**
 * City rate if the ZIP's city has its own agency; else the county's agencies added together, when they account for at least 90% of residents
 * (a sheriff alone never counts); else the state rate.
 */
export function assignCrime(rows, store, countyPop) {
  const last = store.years.length - 1, rate = (n, pop) => Math.round(n / pop * 1e5)
  const list = Object.entries(store.cities).map(([k, c]) => ({ ...c, key: k, name: c.a ?? `${c.n} Police Department`, state: k.slice(-2), type: 'City', counties: c.c ?? ['notspecified'] }))
  const idx = indexAgencies(list), cities = new Map(), nameCounty = new Map()
  for (const z of rows) {
    const k = `${z.city}|${z.state}`, e = cities.get(k) ?? cities.set(k, { pop: 0, counties: new Set() }).get(k)
    e.pop += z.pop ?? 0
    for (const c of [z.county, z.zCounty]) if (c) e.counties.add(normCounty(c))
    if (z.county) { const m = nameCounty.get(`${norm(z.city)}|${z.state}`) ?? nameCounty.set(`${norm(z.city)}|${z.state}`, {}).get(`${norm(z.city)}|${z.state}`), c = normCounty(z.county); m[c] = (m[c] ?? 0) + (z.pop ?? 0) }
  }
  // County totals. A city is counted once, in the county holding most of its ZIP population.
  const totals = new Map(), fipsOf = new Map(rows.filter(z => z.county && z.fips).map(z => [`${normCounty(z.county)}|${z.state}`, z.fips]))
  const at = k => totals.get(k) ?? totals.set(k, { v: 0, p: 0, pop: 0, missing: 0 }).get(k)
  const homeCounty = (name, state, counties) => { const m = nameCounty.get(`${norm(name)}|${state}`) ?? {}; return [...counties].sort((a, b) => (m[b] ?? 0) - (m[a] ?? 0))[0] }
  for (const a of list) {
    const c = a.pop && homeCounty(bareName(a.name), a.state, a.c ?? Object.keys(nameCounty.get(`${bareName(a.name)}|${a.state}`) ?? {}))
    if (!c) continue
    const e = at(`${c}|${a.state}`)
    if (a.p[last] === null || a.v[last] === null) e.missing += a.pop
    else { e.v += a.v[last] * a.pop / 1e5; e.p += a.p[last] * a.pop / 1e5; e.pop += a.pop }
  }
  // City agencies absent from Table 8: assume they serve everyone in the ZIPs bearing their name (an upper bound).
  for (const [name, counties] of store.absent ?? []) { const st = name.slice(-2), n = name.slice(0, -3), c = homeCounty(n, st, counties); at(`${c}|${st}`).missing += nameCounty.get(name)?.[c] ?? 0 }
  const countyRate = new Map()
  for (const [k, e] of totals) {
    const pop = countyPop[fipsOf.get(k)], st = k.slice(-2), s = store.sheriffs[k]
    if (!pop || e.pop > pop * 1.15) continue
    if (e.pop >= pop * 0.9) countyRate.set(k, { violent: rate(e.v + (s?.v ?? 0), Math.max(pop, e.pop)), property: rate(e.p + (s?.p ?? 0), Math.max(pop, e.pop)) })
    else if (s && !STATE_POLICED.has(st) && !(store.countyPolice?.includes(k) && !s.police) && e.missing <= pop * 0.1 && s.p > 0) countyRate.set(k, { violent: rate(e.v + s.v, pop - e.missing), property: rate(e.p + s.p, pop - e.missing) })
  }
  for (const [k, s] of Object.entries(store.sheriffs)) if (!totals.has(k) && fipsOf.has(k) && !STATE_POLICED.has(k.slice(-2)) && s.p > 0) { const pop = countyPop[fipsOf.get(k)]; if (pop) countyRate.set(k, { violent: rate(s.v, pop), property: rate(s.p, pop) }) } // counties with no city police at all
  for (const [k, r] of countyRate) if (r.property < (store.states[k.slice(-2)]?.p ?? 0) * FLOOR) countyRate.delete(k)
  const trends = {}, city = new Map(), n = { city: 0, county: 0, state: 0, none: 0 }
  for (const [k, e] of cities) {
    const a = matchAgency(...k.split('|'), e.counties, idx, list)
    if (!a) continue
    const ok = a.pop >= 1000 && a.v[last] !== null && a.p[last] !== null
    city.set(k, { rate: ok ? { violent: a.v[last], property: a.p[last] } : null, share: e.pop ? (a.pop ?? 0) / e.pop : 1 })
    if (!(a.pop < 1000) && a.p.filter(x => x !== null).length >= 3) // enclaves with a few hundred residents give meaningless rates
       trends[k] = { agency: a.name, ori: a.o ?? '', pop: a.pop, years: store.years, violent: a.v, property: a.p }
  }
  const zips = new Map(rows.map(z => {
    const m = city.get(`${z.city}|${z.state}`), c = countyRate.get(`${normCounty(z.county ?? '')}|${z.state}`), s = store.states[z.state]
    // A small town's rate should not stand for sprawling unincorporated ZIPs that merely share its postal name.
    const [level, r] = m?.rate && (m.share >= 0.5 || !c) ? ['city', m.rate] : c ? ['county', c] : s ? ['state', { violent: s.v, property: s.p }] : [null, { violent: null, property: null }]
    n[level ?? 'none']++
    return [z.zip, { ...r, crimeLevel: level }]
  }))
  return { zips, trends, n, counties: countyRate.size }
}
