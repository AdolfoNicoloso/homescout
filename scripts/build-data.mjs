/**
 * Builds public/data/* from public sources (npm run data).
 *   --fresh            ignore the small parsed caches in .cache/
 * Every source is isolated: a failure keeps that source's previous values and is recorded in meta.json.
 * Exits non-zero only when Zillow home values cannot be loaded.
 */
import { readdirSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { DATA, ROOT, log, readJson, writeAtomic, round } from './lib/util.mjs'
import * as Z from './lib/zillow.mjs'
import { redfin } from './lib/redfin.mjs'
import * as C from './lib/census.mjs'
import * as P from './lib/places.mjs'
import { assignCrime, updateCrime } from './lib/crime.mjs'

// Same order as ZIP_FIELDS in src/lib/types.ts; validate-data.mjs checks that they agree.
export const FIELDS = ['zip', 'city', 'state', 'county', 'fips', 'metro', 'lat', 'lng', 'value', 'yoy', 'cagr5', 'cagr10', 'drawdown', 'vol', 'forecast', 'rent', 'rentYoy', 'medSale', 'ppsf', 'dom', 'sold', 'inventory', 'saleToList', 'priceDrops', 'pop', 'income', 'medAge', 'bachelors', 'ownerOcc', 'vacancy', 'poverty', 'unemp', 'medRent', 'taxRate', 'yearBuilt', 'commute', 'kids', 'walk', 'violent', 'property', 'crimeLevel', 'risk', 'flood', 'fire', 'hurricane', 'tornado', 'quake', 'heat', 'math', 'reading', 'pm25', 'permits']
const OWN = {
  zori: ['rent', 'rentYoy'], zhvf: ['forecast'],
  redfin: ['medSale', 'ppsf', 'dom', 'sold', 'inventory', 'saleToList', 'priceDrops'],
  geo: ['lat', 'lng', 'county', 'fips'],
  acs: ['pop', 'income', 'medAge', 'bachelors', 'ownerOcc', 'vacancy', 'poverty', 'unemp', 'medRent', 'taxRate', 'yearBuilt', 'commute', 'kids'],
  epa: ['walk'], fbi: ['violent', 'property', 'crimeLevel'], fema: ['risk', 'flood', 'fire', 'hurricane', 'tornado', 'quake', 'heat'], chr: ['math', 'reading', 'pm25'], permits: ['permits'],
}
const now = new Date()

// ---- previous output, used only for sources that fail
const prevFile = readJson(join(DATA, 'zips.json')), prevMeta = readJson(join(DATA, 'meta.json'))
const prev = new Map((prevFile?.rows ?? []).map(r => [r[0], Object.fromEntries(prevFile.fields.map((f, i) => [f, r[i]]))]))
const prevHist = new Map()
if (existsSync(join(DATA, 'history'))) for (const f of readdirSync(join(DATA, 'history'))) if (f.endsWith('.json')) for (const [z, h] of Object.entries(readJson(join(DATA, 'history', f), {}))) prevHist.set(z, h)

const jobs = { zhvi: Z.zhvi, zori: Z.zori, zhvf: Z.forecast, hoods: Z.hoods, us: Z.national, redfin, geo: C.geo, acs: C.acs, permits: C.permits, epa: P.walk, fema: P.nri, chr: P.chr, fred: P.mortgage }
const S = {}, errors = {}
const run = async ([k, fn]) => {
  const t = Date.now()
  try { S[k] = await fn(); log('ok  ', k, `${((Date.now() - t) / 1000).toFixed(1)}s`) } catch (e) { errors[k] = String(e?.message ?? e).slice(0, 200); log('FAIL', k, errors[k]) }
}
await run(['zhvi', jobs.zhvi]) // everything hangs off this one, so stop at once if it fails
if (!S.zhvi) { console.error('Zillow home values failed; nothing written:', errors.zhvi); process.exit(1) }
await Promise.all(Object.entries(jobs).filter(([k]) => k !== 'zhvi').map(run))

// ---- rows
const pick = (id, zip, v) => Object.fromEntries(OWN[id].map(f => [f, (S[id] ? v?.[f] : prev.get(zip)?.[f]) ?? null]))
const rows = []; let unmapped = 0, withheld = 0
for (const [zip, z] of Object.entries(S.zhvi.zips).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
  const g = S.geo?.zips[zip], place = pick('geo', zip, g)
  if (place.lat === null || place.lng === null) { unmapped++; continue } // no Census area, so it cannot be placed on the map
  const fips = place.fips
  // Connecticut: newer federal files use planning regions, older ones the eight counties
  const some = o => (o && Object.values(o).some(x => x !== null) ? o : undefined)
  const byCounty = t => some(t[g?.region]) ?? t[fips]
  // Seasonal lets (the Hamptons) reach $100,000 a month in the rent index; that is not a rent a landlord earns all year.
  const rent = S.zori?.zips[zip], seasonal = rent?.rent > 10000 && rent.rent * 12 > z.value * 0.15
  if (seasonal) { delete S.zori.zips[zip]; withheld++ }
  const cty = g?.region && S.permits?.units[g.region] !== undefined ? g.region : fips
  const homes = S.acs?.county[cty]?.b25002, units = S.permits?.units[cty]
  rows.push({
    zip, city: z.city || place.county || z.state, state: z.state, ...place, county: place.county ?? z.zCounty, zCounty: z.zCounty, metro: z.metro,
    value: z.value, yoy: z.yoy, cagr5: z.cagr5, cagr10: z.cagr10, drawdown: z.drawdown, vol: z.vol,
    ...pick('zhvf', zip, { forecast: S.zhvf?.zips[zip] }), ...pick('zori', zip, S.zori?.zips[zip]), ...pick('redfin', zip, S.redfin?.zips[zip]?.now),
    ...pick('acs', zip, S.acs?.zips[zip]), ...pick('epa', zip, { walk: S.epa?.zips[zip] }),
    ...pick('fema', zip, S.fema && byCounty(S.fema.counties)), ...pick('chr', zip, S.chr && byCounty(S.chr.counties)),
    permits: S.permits && S.acs ? (units !== undefined && homes > 0 ? round(units / homes * 1000, 1) : null) : prev.get(zip)?.permits ?? null,
    violent: null, property: null, crimeLevel: null,
  })
}
if (rows.length < 20000) { console.error('Fewer than 20,000 ZIPs could be placed; nothing written'); process.exit(1) }

// ---- tax rate: ZIPs without any owner-occupied estimate take their county's rate
const tax = { median: 0, aggregate: 0, county: 0, none: 0 }
if (S.acs) for (const r of rows) {
  const from = S.acs.zips[r.zip]?.taxFrom
  if (from) { tax[from]++; continue }
  r.taxRate = S.acs.county[S.geo?.zips[r.zip]?.region ?? r.fips]?.taxRate ?? null
  tax[r.taxRate === null ? 'none' : 'county']++
}

// ---- crime: annual FBI tables merged into a small persistent store
const STORE = join(ROOT, 'scripts', 'cache-crime.json')
const store = readJson(STORE, {}); let crimeNote = ''
try {
  await updateCrime(store, { today: now.toISOString().slice(0, 10), log })
  const { cities, ...rest } = store
  writeAtomic(STORE, JSON.stringify(rest).slice(0, -1) + ',"cities":{\n' + Object.keys(cities).sort().map(k => JSON.stringify(k) + ':' + JSON.stringify(cities[k])).join(',\n') + '\n}}\n')
  log('ok   fbi')
} catch (e) { errors.fbi = String(e.message ?? e); log('FAIL fbi', errors.fbi); for (const k of Object.keys(store)) delete store[k]; Object.assign(store, readJson(STORE, {})) }
let crime = readJson(join(DATA, 'crime.json'), {}), levels = null
if (store.states && store.cities) {
  const countyPop = Object.fromEntries(Object.entries(S.acs?.county ?? {}).map(([k, v]) => [k, v.b01003]))
  const a = assignCrime(rows, store, countyPop)
  for (const r of rows) Object.assign(r, a.zips.get(r.zip))
  crime = a.trends; levels = a.n
  const N = x => x.toLocaleString('en-US')
  crimeNote = `${N(levels.city)} ZIPs use their city police rate, ${N(levels.county)} their county's agencies combined and ${N(levels.state)} only the state rate; ${N(Object.keys(crime).length)} cities have a trend.`
} else for (const r of rows) Object.assign(r, Object.fromEntries(OWN.fbi.map(f => [f, prev.get(r.zip)?.[f] ?? null])))

// ---- history, one file per ZIP prefix
const hist = {}
for (const { zip } of rows) {
  const old = prevHist.get(zip), h = { value: S.zhvi.zips[zip].hist }
  const add = (k, v) => { if (v?.v.length) h[k] = v }
  add('rent', S.zori ? S.zori.zips[zip]?.hist : old?.rent)
  for (const k of ['sale', 'dom', 'inventory']) add(k, S.redfin ? S.redfin.zips[zip]?.[k] : old?.[k])
  ;(hist[zip.slice(0, 3)] ??= {})[zip] = h
}
const put = (dir, files) => {
  for (const [k, v] of Object.entries(files)) writeAtomic(join(DATA, dir, k + '.json'), JSON.stringify(v))
  for (const f of readdirSync(join(DATA, dir))) if (f.endsWith('.json') && !(f.slice(0, -5) in files)) rmSync(join(DATA, dir, f)) // our own output for areas that no longer exist
}
put('history', hist)
if (S.hoods) put('hoods', S.hoods.states)
writeAtomic(join(DATA, 'crime.json'), JSON.stringify(crime))
writeAtomic(join(DATA, 'zips.json'), `{"fields":${JSON.stringify(FIELDS)},"rows":[\n${rows.map(r => JSON.stringify(FIELDS.map(f => r[f] ?? null))).join(',\n')}\n]}`)

// ---- meta
const have = f => rows.reduce((n, r) => n + (r[f] !== null && r[f] !== undefined), 0)
const cov = f => `${have(f).toLocaleString('en-US')} of ${rows.length.toLocaleString('en-US')} ZIPs`
const medians = {}
for (const f of FIELDS) {
  const v = rows.map(r => r[f]).filter(x => typeof x === 'number')
  if (v.length && f !== 'lat' && f !== 'lng') { v.sort((a, b) => a - b); medians[f] = v.length % 2 ? v[v.length >> 1] : round((v[v.length / 2 - 1] + v[v.length / 2]) / 2, 2) }
}
const old = id => prevMeta?.sources?.find(s => s.id === id)
const src = (id, name, url, asOf, coverage, note, job = id) => {
  const bad = errors[job]
  const kept = bad && old(id) ? old(id) : null
  return { id, name, url, asOf: String((bad ? kept?.asOf : asOf) ?? 'unavailable'), coverage, ok: !bad, ...(bad || note ? { note: bad ? `Latest refresh failed (${bad}); ${kept ? 'showing the previous values' : 'no earlier values, so left blank'}.` : note } : {}) }
}
const meta = {
  generatedAt: now.toISOString(),
  sources: [
    src('zhvi', 'Zillow Home Value Index (ZHVI)', 'https://www.zillow.com/research/data/', S.zhvi.end, cov('value'), `Smoothed, seasonally adjusted typical value of single-family homes and condos. ${unmapped} Zillow ZIPs have no Census area and are left out. Worst fall is blank when the series starts after January 2006.`),
    src('zori', 'Zillow Observed Rent Index (ZORI)', 'https://www.zillow.com/research/data/', S.zori?.end, cov('rent'), `Zillow publishes rents for larger markets only. ${withheld} ZIPs dominated by seasonal lets are blank.`),
    src('zhvf', 'Zillow Home Value Forecast', 'https://www.zillow.com/research/data/', S.zhvf?.end, cov('forecast'), 'Zillow\'s own 12-month projection.'),
    src('hoods', 'Zillow neighborhood home values', 'https://www.zillow.com/research/data/', S.hoods?.end, S.hoods ? `${S.hoods.n.toLocaleString('en-US')} neighborhoods` : 'previous files kept'),
    src('redfin', 'Redfin Data Center', 'https://www.redfin.com/news/data-center/', S.redfin?.end, cov('medSale'), 'All figures cover a rolling three-month window ending in the month shown, so homes sold and active listings are three-month counts. Redfin no longer publishes price drops by ZIP. Impossible values (under $10,000, over $5,000 per square foot, over three years on market) are blank.'),
    src('acs', 'Census American Community Survey', C.ACS_URL, '2020-2024 five-year', cov('income'), `Survey estimates for Census ZIP areas. Tax rate is median tax over median value; ${tax.aggregate.toLocaleString('en-US')} ZIPs where the Census caps or withholds a median (such as "$10,000 or more") use total taxes over total home value, and ${tax.county.toLocaleString('en-US')} with no ZIP figure use their county's rate. Income is capped at $250,000, rent at $3,500, and year built at "1939 or earlier".`),
    src('geo', 'Census Gazetteer and ZIP-to-county files', 'https://www.census.gov/geographies/reference-files.html', '2024', cov('lat'), 'ZIPs that cross county lines are assigned to the county holding most of their land.'),
    src('permits', 'Census Building Permits Survey', 'https://www.census.gov/construction/bps/', S.permits?.year, cov('permits'), 'County level.'),
    src('epa', 'EPA National Walkability Index', 'https://www.epa.gov/smartgrowth/smart-location-mapping', '2021', cov('walk'), 'Averaged from Census block groups by population.'),
    src('fbi', 'FBI Crime Data Explorer', 'https://cde.ucr.cjis.gov/', store.year && `${store.year}`, cov('violent'), crimeNote + ` Rates are for calendar year ${store.year}, from agencies that reported all 12 months.`),
    src('fema', 'FEMA National Risk Index', 'https://hazards.fema.gov/nri/', S.fema?.ver, cov('risk'), 'County level national percentiles. Hazards FEMA marks "Not Applicable" are shown as 0.'),
    src('chr', 'County Health Rankings', 'https://www.countyhealthrankings.org/', S.chr?.year, cov('math'), 'County level. Several states have no comparable test scores.'),
    src('fred', 'Freddie Mac 30-year mortgage rate, via FRED', 'https://fred.stlouisfed.org/series/MORTGAGE30US', S.fred?.at(-1)?.date, 'United States, weekly'),
  ],
  mortgage30: S.fred ?? prevMeta?.mortgage30 ?? [],
  us: { ...(S.us ?? { value: prevMeta?.us?.value ?? { end: S.zhvi.end, v: [] }, rent: prevMeta?.us?.rent }), medians },
}
if (S.us === undefined) meta.sources.find(s => s.id === 'zhvi').note += ' The national series could not be refreshed.'
writeAtomic(join(DATA, 'meta.json'), JSON.stringify(meta))
log(`wrote ${rows.length} ZIPs, ${Object.keys(hist).length} history files; failed: ${Object.keys(errors).join(', ') || 'none'}`)
