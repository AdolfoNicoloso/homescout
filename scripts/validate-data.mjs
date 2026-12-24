/** Checks public/data against the contract. Prints coverage; exits 1 if anything is malformed or implausible. */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DATA, ROOT, readJson } from './lib/util.mjs'

const errors = [], bad = m => { if (errors.length < 60) errors.push(m) }
const need = f => { const j = readJson(join(DATA, f)); if (!j) { console.error('missing or invalid ' + f); process.exit(1) } return j }
const zf = need('zips.json'), meta = need('meta.json'), crime = need('crime.json')

// Field list must equal the contract's
const contract = [...readFileSync(join(ROOT, 'src/lib/types.ts'), 'utf8').split('ZIP_FIELDS = [')[1].split('] as const')[0].replace(/\/\/.*$/gm, '').matchAll(/'(\w+)'/g)].map(m => m[1])
if (contract.join() !== zf.fields.join()) bad('zips.json fields differ from ZIP_FIELDS in types.ts')

// field: [min, max, minimum coverage %]
const R = {
  lat: [17, 72, 100], lng: [-180, -65, 100], value: [10e3, 20e6, 97], yoy: [-60, 60, 95], cagr5: [-25, 30, 80], cagr10: [-20, 30, 75], drawdown: [-95, 0, 45], vol: [0, 40, 75], forecast: [-20, 20, 70],
  rent: [200, 40e3, 20], rentYoy: [-60, 80, 15], medSale: [10e3, 40e6, 75], ppsf: [10, 5000, 75], dom: [0, 1095, 75], sold: [0, 5000, 75], inventory: [0, 10000, 80], saleToList: [40, 200, 70], priceDrops: [0, 100, 0],
  pop: [0, 200e3, 99], income: [2500, 250e3, 90], medAge: [1, 100, 95], bachelors: [0, 100, 95], ownerOcc: [0, 100, 95], vacancy: [0, 100, 95], poverty: [0, 100, 95], unemp: [0, 100, 95], medRent: [100, 3500, 75], taxRate: [0, 10, 85], yearBuilt: [1939, 2026, 95], commute: [1, 150, 90], kids: [0, 100, 95],
  walk: [1, 20, 95], violent: [0, 15000, 95], property: [0, 40000, 95], risk: [0, 100, 98], flood: [0, 100, 98], fire: [0, 100, 98], hurricane: [0, 100, 98], tornado: [0, 100, 98], quake: [0, 100, 98], heat: [0, 100, 95],
  math: [0, 6, 75], reading: [0, 6, 70], pm25: [0, 60, 90], permits: [0, 400, 90],
}
// plausible national medians, to catch unit mistakes
const MED = { value: [150e3, 500e3], rent: [1000, 3000], medSale: [150e3, 600e3], ppsf: [80, 400], dom: [15, 120], saleToList: [93, 103], income: [50e3, 110e3], medAge: [35, 48], bachelors: [15, 40], ownerOcc: [60, 88], vacancy: [5, 20], poverty: [6, 18], unemp: [2, 9], taxRate: [0.5, 1.6], commute: [18, 35], kids: [18, 38], walk: [3, 12], violent: [100, 600], property: [700, 2800], math: [2.5, 3.5], reading: [2.5, 3.5], pm25: [5, 12], permits: [1, 20], yearBuilt: [1960, 1995] }
const F = zf.fields, Z = zf.rows.map(r => { if (r.length !== F.length) bad('row length ' + r[0]); return Object.fromEntries(F.map((k, i) => [k, r[i]])) })
if (Z.length < 25000 || new Set(Z.map(z => z.zip)).size !== Z.length) bad(`row count ${Z.length} or duplicate ZIPs`)
const STR = ['zip', 'city', 'state', 'county', 'fips', 'metro', 'crimeLevel']
for (const z of Z) {
  if (!/^\d{5}$/.test(z.zip) || !z.city || !/^[A-Z]{2}$/.test(z.state)) bad('bad identity ' + z.zip)
  if (z.fips !== null && !/^\d{5}$/.test(z.fips)) bad('bad fips ' + z.zip)
  if (![null, 'city', 'county', 'state'].includes(z.crimeLevel) || (z.violent !== null && !z.crimeLevel)) bad('crimeLevel ' + z.zip)
  for (const k of STR) if (z[k] !== null && typeof z[k] !== 'string') bad(`${k} not a string at ${z.zip}`)
}
const table = []
for (const f of F) {
  const v = Z.map(z => z[f]).filter(x => x !== null), pct = v.length / Z.length * 100
  if (STR.includes(f)) { table.push({ field: f, 'cover %': +pct.toFixed(1), min: '', median: '', max: '' }); continue }
  const [lo, hi, cov] = R[f] ?? (bad('no rule for ' + f), [-Infinity, Infinity, 0])
  for (const z of Z) if (z[f] !== null && !(typeof z[f] === 'number' && z[f] >= lo && z[f] <= hi)) bad(`${f}=${z[f]} at ${z.zip} outside ${lo}..${hi}`)
  if (pct < cov) bad(`${f} coverage ${pct.toFixed(1)}% is below ${cov}%`)
  v.sort((a, b) => a - b)
  const m = v[v.length >> 1]
  if (MED[f] && !(m >= MED[f][0] && m <= MED[f][1])) bad(`${f} median ${m} outside ${MED[f]}`)
  table.push({ field: f, 'cover %': +pct.toFixed(1), min: v[0] ?? '', median: m ?? '', max: v.at(-1) ?? '' })
}
console.table(table)

// Known places: identity plus wide bands around independently known facts
const SPOT = {
  78704: { city: 'Austin', state: 'TX', fips: '48453', value: [450e3, 1.1e6], pop: [35e3, 65e3], walk: [10, 20], hurricane: [1, 100] },
  94110: { city: 'San Francisco', state: 'CA', fips: '06075', value: [1e6, 2.2e6], pop: [55e3, 85e3], walk: [14, 20], quake: [90, 100] },
  10025: { city: 'New York', state: 'NY', fips: '36061', value: [800e3, 2e6], pop: [80e3, 110e3], walk: [12, 20], ownerOcc: [15, 45] },
  60614: { city: 'Chicago', state: 'IL', fips: '17031', value: [450e3, 1e6], pop: [60e3, 80e3], walk: [13, 20], bachelors: [75, 95] },
  33139: { city: 'Miami Beach', state: 'FL', fips: '12086', value: [350e3, 800e3], pop: [28e3, 45e3], hurricane: [95, 100], flood: [90, 100] },
}
const byZip = new Map(Z.map(z => [z.zip, z]))
for (const [zip, want] of Object.entries(SPOT)) {
  const z = byZip.get(zip)
  if (!z) { bad('missing spot ZIP ' + zip); continue }
  for (const [k, w] of Object.entries(want)) if (Array.isArray(w) ? !(z[k] >= w[0] && z[k] <= w[1]) : z[k] !== w) bad(`spot ${zip} ${k}=${z[k]}, expected ${w}`)
  console.log(zip, z.city, `$${z.value}`, `rent ${z.rent}`, `sale ${z.medSale} dom ${z.dom}`, `pop ${z.pop} inc ${z.income} tax ${z.taxRate}`, `walk ${z.walk}`, `crime ${z.violent}/${z.property} (${z.crimeLevel})`, `flood ${z.flood} hurr ${z.hurricane} quake ${z.quake}`, `math ${z.math}`)
}

const series = (s, where, lo, hi) => {
  if (!s || !/^\d{4}-(0[1-9]|1[0-2])$/.test(s.end) || !Array.isArray(s.v) || !s.v.length) return bad('bad series ' + where)
  for (const x of s.v) if (x !== null && !(typeof x === 'number' && x >= lo && x <= hi)) return bad(`series value ${x} at ${where}`)
}
let bytes = 0, seen = 0
const size = (...p) => { const n = statSync(join(DATA, ...p)).size; bytes += n; return n }
for (const f of readdirSync(join(DATA, 'history'))) {
  size('history', f)
  for (const [zip, h] of Object.entries(need('history/' + f))) {
    seen++
    if (zip.slice(0, 3) + '.json' !== f || !byZip.has(zip)) bad(`history ${zip} misfiled in ${f}`)
    series(h.value, zip + ' value', 1000, 3e7)
    if (h.rent) series(h.rent, zip + ' rent', 100, 1e5)
    if (h.sale) series(h.sale, zip + ' sale', 1e4, 1e8)
    if (h.dom) series(h.dom, zip + ' dom', 0, 1095)
    if (h.inventory) series(h.inventory, zip + ' inventory', 0, 2e4)
    if (Math.abs((h.value.v.at(-1) ?? 0) - (byZip.get(zip)?.value ?? 0)) > 51) bad('history and row disagree on value at ' + zip)
  }
}
if (seen !== Z.length) bad(`history holds ${seen} ZIPs, rows ${Z.length}`)
let hoods = 0
for (const f of readdirSync(join(DATA, 'hoods'))) {
  size('hoods', f)
  let last = ''
  for (const h of need('hoods/' + f)) { hoods++; if (!h.name || !h.city || !(h.value > 1000)) bad('bad neighborhood in ' + f); if (last.localeCompare(h.city) > 0) bad('hoods not sorted ' + f); last = h.city; series(h.hist, `${f} ${h.name}`, 1000, 5e7) }
}
if (hoods < 15000) bad('too few neighborhoods')
for (const [k, c] of Object.entries(crime)) {
  if (!/\|[A-Z]{2}$/.test(k) || typeof c.ori !== 'string' || !c.agency || c.years.length !== c.violent.length || c.years.length !== c.property.length) bad('bad crime entry ' + k)
  for (const x of c.property) if (x !== null && !(x > 0 && x < 100000)) bad(`crime ${k} property ${x}`)
}
if (!meta.mortgage30.length || !meta.mortgage30.every(m => m.rate > 1 && m.rate < 20)) bad('mortgage series')
series(meta.us.value, 'us value', 5e4, 2e6)
for (const s of meta.sources) { if (!s.id || !s.name || !s.url || !s.asOf || typeof s.ok !== 'boolean') bad('meta source ' + s.id); if (!s.ok) console.warn('SOURCE NOT REFRESHED', s.id, s.note) }

const zs = size('zips.json'), cs = size('crime.json'); size('meta.json')
const mb = n => (n / 1e6).toFixed(2) + ' MB'
console.log(`zips.json ${mb(zs)}, crime.json ${mb(cs)} (${Object.keys(crime).length} cities), ${hoods} neighborhoods, public/data ${mb(bytes)}`)
console.log('crime levels', Object.fromEntries(['city', 'county', 'state', null].map(l => [l ?? 'none', Z.filter(z => z.crimeLevel === l).length])))
if (Z.filter(z => z.crimeLevel === 'state').length > Z.length * 0.45) bad('too many ZIPs fall back to state crime rates')
if (zs > 8e6) bad('zips.json is over 8 MB'); if (bytes > 60e6) bad('public/data is over 60 MB')
if (errors.length) { console.error('\nFAILED\n - ' + errors.join('\n - ')); process.exit(1) }
console.log('\nOK: all checks passed')
