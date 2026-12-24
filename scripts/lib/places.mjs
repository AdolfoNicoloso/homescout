import { get, lines, csv, num, round, cached } from './util.mjs'

/** EPA walkability: block group -> 2010 tract (population weighted) -> 2010 ZCTA (population weighted). */
export const walk = () => cached('walk', 80, async () => {
  // counties renamed between the 2010 Census crosswalk and the EPA file
  const RENAMED = { 46102: '46113', '02158': '02270' }
  const tract = {}; let H
  for await (const l of lines('https://edg.epa.gov/EPADataCommons/public/OA/EPA_SmartLocationDatabase_V3_Jan_2021_Final.csv')) {
    const c = csv(l.replace(/^\uFEFF/, ''))
    if (!H) { H = ['STATEFP', 'COUNTYFP', 'TRACTCE', 'TotPop', 'NatWalkInd'].map(k => { const i = c.indexOf(k); if (i < 0) throw new Error('EPA column missing ' + k); return i }); continue }
    const [s, co, t, p, w] = H.map(i => num(c[i]))
    if (s === null || co === null || t === null || !(p > 0) || !(w >= 1 && w <= 20)) continue
    const cty = String(s).padStart(2, '0') + String(co).padStart(3, '0')
    const e = (tract[(RENAMED[cty] ?? cty) + String(t).padStart(6, '0')] ??= [0, 0])
    e[0] += p * w; e[1] += p
  }
  if (Object.keys(tract).length < 60000) throw new Error('EPA file has too few tracts')
  const z = {}; H = null
  for await (const l of lines('https://www2.census.gov/geo/docs/maps-data/data/rel/zcta_tract_rel_10.txt')) {
    const c = l.split(',')
    if (!H) { H = c.map(x => x.trim()); continue }
    const zip = c[0], p = num(c[H.indexOf('POPPT')]), t = tract[c[H.indexOf('GEOID')]]
    const e = (z[zip] ??= [0, 0, 0])
    e[2] += p
    if (t) { e[0] += p * t[0] / t[1]; e[1] += p }
  }
  const zips = {}
  for (const [k, [a, b, all]] of Object.entries(z)) if (b > 0 && b / all >= 0.8) zips[k] = round(a / b, 1)
  return { zips, tracts: Object.keys(tract).length }
})

const NRI = 'https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Counties/FeatureServer/0/query'
/** FEMA scores. "Not Applicable" (FEMA: no exposure to the hazard) becomes 0; "Insufficient Data" stays null. */
export const nri = () => cached('nri', 25, async () => {
  const HZ = { fire: 'WFIR', hurricane: 'HRCN', tornado: 'TRND', quake: 'ERQK', heat: 'HWAV', inland: 'IFLD', coastal: 'CFLD' }
  const fields = ['STCOFIPS', 'RISK_SCORE', 'NRI_VER', ...Object.values(HZ).flatMap(h => [h + '_RISKS', h + '_RISKR'])]
  const counties = {}; let ver
  for (let off = 0; ; off += 1000) {
    const q = new URLSearchParams({ where: '1=1', outFields: fields.join(), returnGeometry: 'false', orderByFields: 'STCOFIPS', resultOffset: off, resultRecordCount: 1000, f: 'json' })
    const j = await (await get(`${NRI}?${q}`)).json()
    if (!j.features) throw new Error('FEMA: ' + JSON.stringify(j.error))
    for (const { attributes: a } of j.features) {
      ver = a.NRI_VER
      const s = h => (a[h + '_RISKR'] === 'Not Applicable' ? 0 : a[h + '_RISKS'])
      const o = Object.fromEntries(Object.entries(HZ).map(([k, h]) => [k, s(h)]))
      const fl = [o.inland, o.coastal].filter(x => x !== null)
      counties[a.STCOFIPS] = { risk: round(a.RISK_SCORE), flood: o.inland === null ? null : round(Math.max(...fl)), ...Object.fromEntries(['fire', 'hurricane', 'tornado', 'quake', 'heat'].map(k => [k, round(o[k])])) }
    }
    if (j.features.length < 1000) break
  }
  if (Object.keys(counties).length < 3000) throw new Error('FEMA returned too few counties')
  return { ver, counties }
})

/** County Health Rankings: newest full analytic file that exists. */
export const chr = () => cached('chr', 25, async () => {
  const base = 'https://www.countyhealthrankings.org/sites/default/files/media/document/analytic_data', y = new Date().getFullYear()
  let it, url
  search: for (const yy of [y + 1, y, y - 1, y - 2]) for (const v of ['_v3', '_v2', '']) {
    try { url = `${base}${yy}${v}.csv`; const g = lines(url, { tries: 2 }); const first = await g.next(); it = [first.value, g]; break search } catch (e) { if (!e.fatal) throw e }
  }
  if (!it) throw new Error('no County Health Rankings file found')
  const h = csv(it[0].replace(/^\uFEFF/, '')), at = k => { const i = h.indexOf(k); if (i < 0) throw new Error('CHR column missing: ' + k); return i }
  const f = at('5-digit FIPS Code'), m = at('Math Scores raw value'), r = at('Reading Scores raw value'), p = at('Air Pollution: Particulate Matter raw value'), yr = at('Release Year')
  const counties = {}; let year
  for await (const l of it[1]) {
    const c = csv(l)
    if (!/^\d{5}$/.test(c[f]) || c[f].endsWith('000')) continue // second header row, national and state rows
    year = c[yr]
    counties[c[f]] = { math: round(num(c[m]), 2), reading: round(num(c[r]), 2), pm25: round(num(c[p]), 1) }
  }
  if (Object.keys(counties).length < 3000) throw new Error('CHR has too few counties')
  return { year, url, counties }
})

export const mortgage = () => cached('fred', 1, async () => {
  const t = (await (await get('https://fred.stlouisfed.org/graph/fredgraph.csv?id=MORTGAGE30US')).text()).trim().split('\n').slice(1).map(l => l.split(','))
  const all = t.map(([date, r]) => ({ date, rate: num(r?.trim()) })).filter(x => /^\d{4}-\d\d-\d\d$/.test(x.date) && x.rate !== null)
  if (all.length < 500) throw new Error('FRED returned too few rows')
  const from = `${+all.at(-1).date.slice(0, 4) - 5}${all.at(-1).date.slice(4)}`
  return all.filter(x => x.date >= from)
})
