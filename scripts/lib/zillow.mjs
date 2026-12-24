import { lines, csv, num, round, monthAdd, cached } from './util.mjs'
const B = 'https://files.zillowstatic.com/research/public_csvs/'
export const ZHVI = B + 'zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv'

async function table(path, onRow) {
  let dates, first
  for await (const l of lines(path.startsWith('http') ? path : B + path)) {
    const c = csv(l)
    if (!dates) {
      first = c.findIndex(h => /^\d{4}-\d\d-\d\d$/.test(h))
      dates = c.slice(first).map(d => d.slice(0, 7))
      if (first < 5 || !c.includes('RegionName')) throw new Error('unexpected Zillow header')
      const h = c; onRow.head = Object.fromEntries(h.slice(0, first).map((k, i) => [k, i]))
      for (let i = 1; i < dates.length; i++) if (dates[i] !== monthAdd(dates[0], i)) throw new Error('Zillow months are not contiguous')
      continue
    }
    if (c.length < first + 1) continue
    onRow(c, dates, onRow.head, dates.map((_, i) => num(c[first + i])))
  }
  return dates.at(-1)
}

/** Series sampled every `step` months, ending at the file's latest month, leading gaps trimmed. */
export function sample(vals, end, step, f = v => v) {
  const v = []
  for (let i = vals.length - 1; i >= 0; i -= step) v.unshift(vals[i] === null ? null : f(vals[i]))
  while (v.length && v[0] === null) v.shift()
  return { end, v }
}
const pct = (a, b) => (a > 0 && b > 0 ? (a / b - 1) * 100 : null)
const cagr = (a, b, y) => (a > 0 && b > 0 ? ((a / b) ** (1 / y) - 1) * 100 : null)

/** Growth and risk statistics from the monthly series. */
export function stats(v, dates) {
  const n = v.length - 1, at = k => v[n - k] ?? null
  const out = { yoy: round(pct(at(0), at(12)), 1), cagr5: round(cagr(at(0), at(60), 5), 1), cagr10: round(cagr(at(0), at(120), 10), 1), drawdown: null, vol: null }
  const start = v.findIndex(x => x !== null)
  // "Worst fall since 2000" is only knowable when the series predates the 2007-2012 crash.
  if (start >= 0 && dates[start] <= '2006-01') {
    let peak = 0, dd = 0
    for (const x of v) if (x !== null) { peak = Math.max(peak, x); dd = Math.min(dd, x / peak - 1) }
    out.drawdown = round(dd * 100, 1)
  }
  const ch = []
  for (let i = 12; i <= n; i++) if (v[i] !== null && v[i - 12] !== null) ch.push((v[i] / v[i - 12] - 1) * 100)
  if (ch.length >= 108) { const m = ch.reduce((a, b) => a + b) / ch.length; out.vol = round(Math.sqrt(ch.reduce((a, b) => a + (b - m) ** 2, 0) / (ch.length - 1)), 1) }
  return out
}

export const zhvi = () => cached('zhvi', 3, async () => {
  const zips = {}
  const end = await table(ZHVI, (c, dates, h, v) => {
    zips[c[h.RegionName].padStart(5, '0')] = {
      city: c[h.City], state: c[h.State], zCounty: c[h.CountyName] || null, metro: c[h.Metro] || null,
      value: round(v.at(-1)), ...stats(v, dates), hist: sample(v, dates.at(-1), 3, x => Math.round(x / 100) * 100),
    }
  })
  if (Object.keys(zips).length < 20000) throw new Error('ZHVI file has too few ZIPs')
  return { end, zips }
})

export const zori = () => cached('zori', 3, async () => {
  const zips = {}
  const end = await table('zori/Zip_zori_uc_sfrcondomfr_sm_month.csv', (c, dates, h, v) => {
    zips[c[h.RegionName].padStart(5, '0')] = { rent: round(v.at(-1)), rentYoy: round(pct(v.at(-1), v.at(-13)), 1), hist: sample(v, dates.at(-1), 3, Math.round) }
  })
  return { end, zips }
})

export const forecast = () => cached('zhvf', 3, async () => {
  const zips = {}; let base, head, target
  for await (const l of lines(B + 'zhvf_growth/Zip_zhvf_growth_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv')) {
    const c = csv(l)
    if (!head) { head = c; target = c.at(-1).slice(0, 7); continue }
    if (c.length !== head.length) continue
    base = c[head.indexOf('BaseDate')].slice(0, 7)
    zips[c[head.indexOf('RegionName')].padStart(5, '0')] = num(c.at(-1))
  }
  if (monthAdd(base, 12) !== target) throw new Error(`forecast last column ${target} is not 12 months after ${base}`)
  return { end: base, zips }
})

export const hoods = () => cached('hoods', 3, async () => {
  const states = {}; let n = 0
  const end = await table('zhvi/Neighborhood_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv', (c, dates, h, v) => {
    if (v.at(-1) === null || !c[h.City] || !c[h.State]) return
    const s = stats(v, dates); n++
    ;(states[c[h.State]] ??= []).push({ name: c[h.RegionName], city: c[h.City], county: c[h.CountyName] || null, value: round(v.at(-1)), yoy: s.yoy, cagr5: s.cagr5, hist: sample(v, dates.at(-1), 12, x => Math.round(x / 100) * 100) })
  })
  for (const a of Object.values(states)) a.sort((x, y) => x.city.localeCompare(y.city) || x.name.localeCompare(y.name))
  return { end, n, states }
})

export const national = () => cached('us', 3, async () => {
  const one = async (p, f) => { let s; await table(p, (c, d, h, v) => { if (c[h.RegionName] === 'United States') s = sample(v, d.at(-1), 3, f) }); if (!s) throw new Error('no United States row'); return s }
  const [value, rent] = await Promise.all([one('zhvi/Metro_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv', x => Math.round(x / 100) * 100), one('zori/Metro_zori_uc_sfrcondomfr_sm_month.csv', Math.round)])
  return { value, rent }
})
