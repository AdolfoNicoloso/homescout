import { get, lines, csv, num, round, unzipFirst, cached, pool } from './util.mjs'
const ACS = 'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-'
const GEO = 'https://www2.census.gov/geo/docs/maps-data/data/'
export const ACS_URL = 'https://www.census.gov/programs-surveys/acs/data/summary-file.html'

const T = { b19013: [1], b01003: [1], b01002: [1], b15003: [1, 22, 23, 24, 25], b25003: [1, 2], b25002: [1, 3], b17001: [1, 2], b23025: [3, 5], b25064: [1], b25103: [1], b25077: [1], b25090: [1], b25082: [1], b25035: [1], b11005: [1, 2], b08013: [1], b08303: [1] }

/** {zcta fields, county population and housing units} */
export const acs = () => cached('acs', 25, async () => {
  const raw = {}, county = {}
  await pool(Object.keys(T), 5, async t => {
    let idx, n = 0
    for await (const l of lines(ACS + t + '.dat')) {
      if (!idx) { const h = l.replace(/^\uFEFF/, '').split('|'); idx = T[t].map(k => { const i = h.indexOf(`${t.toUpperCase()}_E${String(k).padStart(3, '0')}`); if (i < 0) throw new Error('ACS column missing in ' + t); return i }); continue }
      const isZ = l.startsWith('860Z200US'), isC = l.startsWith('0500000US') && ['b01003', 'b25002', 'b25090', 'b25082'].includes(t)
      if (!isZ && !isC) continue
      const p = l.split('|'), id = p[0].split('US')[1]
      const v = idx.map(i => { const x = num(p[i]); return x === null || x < 0 ? null : x }) // negative = Census "not available" codes
      if (isC) (county[id] ??= {})[t] = v[0]
      else { (raw[id] ??= {})[t] = v; n++ }
    }
    if (n < 30000) throw new Error(`ACS ${t}: only ${n} ZCTA rows`)
  })
  const aggRate = (t, v) => (t > 0 && v > 0 ? round(t / v * 100, 2) : null)
  for (const c of Object.values(county)) c.taxRate = aggRate(c.b25090, c.b25082)
  const zips = {}, share = (a, b, d = 0) => (a === null || !(b > 0) ? null : round(a / b * 100, d)) // whole percents: sampling error is far wider than a decimal
  for (const [z, r] of Object.entries(raw)) {
    const g = (t, i = 0) => r[t]?.[i] ?? null
    const ed = r.b15003, tax = g('b25103'), val = g('b25077')
    // Top/bottom-coded medians ("$10,000 or more") would give a false rate. Those ZIPs use aggregate taxes / aggregate value
    // (no cap) instead, and build-data.mjs falls back to the county's aggregate rate when the ZIP has neither.
    const exact = tax !== null && val !== null && tax >= 200 && tax <= 10000 && val >= 10000 && val <= 2000000
    const agg = aggRate(g('b25090'), g('b25082'))
    zips[z] = {
      pop: g('b01003'), income: g('b19013') === null ? null : Math.min(250000, Math.max(2500, g('b19013'))), medAge: round(g('b01002'), 1),
      bachelors: ed && ed.every(x => x !== null) ? share(ed[1] + ed[2] + ed[3] + ed[4], ed[0]) : null,
      ownerOcc: share(g('b25003', 1), g('b25003')), vacancy: share(g('b25002', 1), g('b25002')), poverty: share(g('b17001', 1), g('b17001')),
      unemp: share(g('b23025', 1), g('b23025'), 1), medRent: g('b25064') === null ? null : Math.min(3500, Math.max(100, g('b25064'))),
      taxRate: exact ? round(tax / val * 100, 2) : agg, taxFrom: exact ? 'median' : agg === null ? null : 'aggregate', yearBuilt: g('b25035') === null ? null : Math.max(1939, g('b25035')) || null,
      commute: g('b08013') !== null && g('b08303') > 0 ? round(g('b08013') / g('b08303')) : null, kids: share(g('b11005', 1), g('b11005')),
    }
  }
  return { zips, county }
})

/** ZCTA centroid and county; Connecticut also gets its planning region, which newer federal files use as the county code. */
export const geo = () => cached('geo', 25, async () => {
  const zips = {}, best = {}
  const gaz = unzipFirst(Buffer.from(await (await get(GEO + 'gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip')).arrayBuffer())).split('\n')
  const h = gaz[0].split('\t').map(s => s.trim()), la = h.indexOf('INTPTLAT'), lo = h.indexOf('INTPTLONG')
  if (la < 0 || lo < 0) throw new Error('unexpected gazetteer header')
  for (const l of gaz.slice(1)) { const c = l.split('\t'); if (c.length > lo) zips[c[0].trim()] = { lat: round(num(c[la].trim()), 3), lng: round(num(c[lo].trim()), 3), county: null, fips: null, region: null } }
  let H
  for await (const l of lines(GEO + 'rel2020/zcta520/tab20_zcta520_county20_natl.txt')) {
    const c = l.replace(/^\uFEFF/, '').split('|')
    if (!H) { H = Object.fromEntries(c.map((k, i) => [k.trim(), i])); continue }
    const z = zips[c[H.GEOID_ZCTA5_20]], a = num(c[H.AREALAND_PART]) ?? 0
    if (z && a > (best[c[H.GEOID_ZCTA5_20]] ?? -1)) { best[c[H.GEOID_ZCTA5_20]] = a; z.fips = c[H.GEOID_COUNTY_20]; z.county = c[H.NAMELSAD_COUNTY_20] }
  }
  // Connecticut: ZCTA -> 2020 town (land share) -> 2024 planning region (every town lies in exactly one)
  const town = {}, land = {}
  const cs = unzipFirst(Buffer.from(await (await get(GEO + 'gazetteer/2024_Gazetteer/2024_Gaz_cousubs_national.zip')).arrayBuffer())).split('\n')
  for (const l of cs) if (l.startsWith('CT\t')) { const id = l.split('\t')[1]; town[id.slice(5)] = id.slice(0, 5) }
  H = null
  for await (const l of lines(GEO + 'rel2020/zcta520/tab20_zcta520_cousub20_natl.txt')) {
    const c = l.replace(/^\uFEFF/, '').split('|')
    if (!H) { H = Object.fromEntries(c.map((k, i) => [k.trim(), i])); continue }
    const z = c[H.GEOID_ZCTA5_20], id = c[H.GEOID_COUSUB_20]
    if (!zips[z] || !id?.startsWith('09') || !town[id.slice(5)]) continue
    const r = ((land[z] ??= {})[town[id.slice(5)]] ??= 0)
    land[z][town[id.slice(5)]] = r + (num(c[H.AREALAND_PART]) ?? 0)
  }
  for (const [z, r] of Object.entries(land)) if (zips[z].fips?.startsWith('09')) zips[z].region = Object.entries(r).sort((a, b) => b[1] - a[1])[0][0]
  return { zips }
})

/** Units authorised per county in the latest full year on the server. */
export const permits = () => cached('permits', 25, async () => {
  const now = new Date().getFullYear()
  for (const y of [now - 1, now - 2]) {
    let text
    try { text = await (await get(`https://www2.census.gov/econ/bps/County/co${y}a.txt`, { tries: 2 })).text() } catch (e) { if (y === now - 2) throw e; continue }
    const units = {}
    for (const l of text.split('\n')) {
      const c = l.split(',')
      if (c[0].trim() !== String(y) || c.length < 18) continue
      const n = [7, 10, 13, 16].map(i => num(c[i].trim())) // units in 1-unit, 2-unit, 3-4 unit and 5+ unit buildings (estimates with imputation by Census)
      if (n.every(x => x !== null)) units[c[1].trim().padStart(2, '0') + c[2].trim().padStart(3, '0')] = n.reduce((a, b) => a + b)
    }
    if (Object.keys(units).length < 2000) throw new Error('permit file has too few counties')
    return { year: y, units }
  }
})
