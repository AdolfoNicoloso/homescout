/** FBI Crime Data Explorer client. Polite by construction: 5 in flight, backoff, hard stop on a block. */
import { sleep, pool, monthAdd } from './util.mjs'
import { normCounty, indexAgencies, matchAgency } from './cities.mjs'
const BASE = 'https://cde.ucr.cjis.gov/LATEST/'
export const CONCURRENCY = 3
// The API answers 403 for minutes after ~1,000 requests in a short window. Stay far below that, and give up on the second refusal.
const GAP_MS = 650, PAUSE_MS = 10 * 60_000
let next = 0, refusals = 0, pauseUntil = 0
export class Blocked extends Error {}
export const requests = { n: 0 }

async function cde(path) {
  for (let i = 0; i < 4; i++) {
    for (;;) {
      if (refusals >= 2) throw new Blocked('the FBI API refused requests twice, so fetching stopped')
      const now = Date.now(), at = Math.max(next, pauseUntil)
      if (at <= now) { next = now + GAP_MS; break }
      await sleep(at - now)
    }
    requests.n++
    const sent = Date.now()
    let r
    try { r = await fetch(BASE + path, { signal: AbortSignal.timeout(45_000) }) } catch { await sleep(2000 * 2 ** i); continue }
    if (r.status === 429 || r.status === 403) {
      await r.body?.cancel()
      // requests already in flight when the pause began are the same refusal
      if (sent >= pauseUntil && Date.now() >= pauseUntil) { refusals++; pauseUntil = Date.now() + Math.max(Number(r.headers.get('retry-after')) * 1000 || 0, PAUSE_MS) }
      i--; continue
    }
    if (r.ok) { try { return await r.json() } catch { /* truncated body: retry */ } }
    else { await r.body?.cancel(); if (r.status === 404 || r.status === 400) return null }
    await sleep(2000 * 2 ** i)
  }
  throw new Error('failed ' + path)
}

export async function listAgencies(state) {
  const j = await cde('agency/byStateAbbr/' + state)
  if (!j) return []
  const seen = new Map()
  for (const a of Object.values(j).flat()) if (!seen.has(a.ori)) seen.set(a.ori, { ori: a.ori, name: a.agency_name, state, type: a.agency_type_name, counties: a.counties.split(/[,;]/).map(x => normCounty(x.trim())) })
  return [...seen.values()]
}

const mmyyyy = ym => `${ym.slice(5, 7)}-${ym.slice(0, 4)}`
function months(from, to) {
  const out = []
  for (let y = +from.slice(0, 4), m = +from.slice(5, 7); `${y}-${String(m).padStart(2, '0')}` <= to; m === 12 ? (y++, m = 1) : m++) out.push(`${String(m).padStart(2, '0')}-${y}`)
  return out
}
const own = (o, skip) => Object.entries(o ?? {}).filter(([k]) => !/ Clearances$/.test(k) && !skip(k))

/** Monthly counts for one agency or state: { from, v: [], p: [], pop: {year: n} }; null months were not reported. */
export async function fetchSeries(kind, id, from, to) {
  const M = months(from, to), out = { from, to, v: null, p: null, pop: {} }
  for (const [key, off] of [['v', 'violent-crime'], ['p', 'property-crime']]) {
    const j = await cde(`summarized/${kind}/${id}/${off}?from=${mmyyyy(from)}&to=${mmyyyy(to)}`)
    const acts = Object.entries(j?.offenses?.actuals ?? {}).filter(([k]) => / Offenses$/.test(k))
    if (!acts.length) break
    const [label, a] = acts[0]
    out[key] = M.map(m => a[m] ?? null)
    // States: use the population of agencies that actually reported. Agencies: their own service population.
    const src = kind === 'state' ? j.populations?.participated_population : j.populations?.population
    for (const [m, n] of Object.entries(src?.[label.replace(/ Offenses$/, '')] ?? {})) if (n) out.pop[m.slice(3)] = Math.max(out.pop[m.slice(3)] ?? 0, n)
    if (kind === 'state') { out.total ??= {}; for (const [m, n] of Object.entries(j.populations?.population?.[label.replace(/ Offenses$/, '')] ?? {})) if (n) out.total[m.slice(3)] = n }
    if (out.v.every(x => x === null)) break // nothing reported in the window: skip the second request
  }
  return out
}

const sum = a => a.reduce((x, y) => x + y, 0)
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0 }
const LUMPS = new Set(['11', '5,11', '2,5,8,11'])

/** Months that look unreported: the API writes some of them as 0, or as a stray handful, instead of null. */
function reported(a) {
  const typical = median(a.filter(x => x > 0))
  return a.map(x => x !== null && !(typical >= 10 && x < typical * 0.15))
}

/**
 * Raw monthly counts -> { y0, pop, v, p (annual per 100k), now }. Any year or window that is not fully reported is null.
 * `cutoff` is the newest month considered: later months are still being filed and would read as a fall in crime.
 */
export function summarise(raw, cutoff) {
  const y0 = +raw.from.slice(0, 4), out = { y0, pop: null, v: [], p: [], now: null }
  const pops = Object.keys(raw.pop).sort()
  if (!raw.v || !raw.p || !pops.length) return out
  out.pop = raw.pop[pops.at(-1)]
  const okP = reported(raw.p), okV = reported(raw.v), years = []
  for (let i = 0; i + 12 <= raw.p.length; i += 12) {
    const p = raw.p.slice(i, i + 12), v = raw.v.slice(i, i + 12), y = { p: null, v: null, lump: false }
    if (![...p, ...v].includes(null)) {
      y.lump = LUMPS.has(p.map((x, k) => (x > 0 ? k : -1)).filter(k => k >= 0).join())
      if (y.lump || okP.slice(i, i + 12).every(Boolean)) { y.p = sum(p); if (y.lump || okV.slice(i, i + 12).every(Boolean)) y.v = sum(v) }
      if (y.p === 0) y.p = y.v = null // a year with no thefts at all is a year without reports
    }
    years.push(y)
  }
  // Some agencies file a whole quarter, half or year in one month. Trust that only when the total agrees with their other years.
  const totals = years.map(y => y.p).filter(x => x !== null), mid = median(totals)
  for (const y of years) if (y.lump && (totals.length < 3 || y.p < mid * 0.4 || y.p > mid * 2.5)) y.p = y.v = null
  years.forEach((y, i) => {
    const n = raw.pop[String(y0 + i)]
    out.p.push(n && y.p !== null ? Math.round(y.p / n * 1e5) : null)
    out.v.push(n && y.v !== null ? Math.round(y.v / n * 1e5) : null)
  })
  // Newest 12 consecutive reported months, at most 20 months older than the cutoff.
  const idx = (+cutoff.slice(0, 4) - y0) * 12 + +cutoff.slice(5, 7) - 1
  for (let e = Math.min(idx, raw.p.length - 1); e >= Math.max(11, idx - 20); e--) {
    const w = [e - 11, e + 1]
    if (!okP.slice(...w).every(Boolean) || !okV.slice(...w).every(Boolean)) continue
    const p = sum(raw.p.slice(...w)), v = sum(raw.v.slice(...w))
    if (!p) continue
    const yr = y0 + Math.floor(e / 12)
    const pop = raw.pop[String(yr)] ?? raw.pop[String(yr - 1)]
    if (pop) out.now = { end: `${yr}-${String((e % 12) + 1).padStart(2, '0')}`, v, p, pop }
    break
  }
  // Lump filers have no usable rolling window; take their newest complete year if it is recent enough.
  if (!out.now) for (let i = years.length - 1; i >= 0 && (i + 1) * 12 - 1 >= idx - 20; i--) {
    const n = raw.pop[String(y0 + i)]
    if (n && years[i].p !== null && years[i].v !== null) { out.now = { end: `${y0 + i}-12`, v: years[i].v, p: years[i].p, pop: n }; break }
  }
  return out
}

/** State rate from the newest full calendar year: offences over the population of agencies that reported (>= 75% of residents). */
export function summariseState(raw) {
  for (let y = +raw.to.slice(0, 4) - 1; y >= +raw.from.slice(0, 4); y--) {
    const i = (y - +raw.from.slice(0, 4)) * 12, v = raw.v?.slice(i, i + 12), p = raw.p?.slice(i, i + 12), n = raw.pop[y], t = raw.total?.[y]
    if (!v || !p || v.length < 12 || [...v, ...p].includes(null) || !n || !(n / t >= 0.75)) continue
    return { year: y, v: Math.round(sum(v) / n * 1e5), p: Math.round(sum(p) / n * 1e5), coverage: Number((n / t).toFixed(2)) }
  }
  return null
}

/**
 * Attach rates to ZIPs. City police rate if a city matches; county rate = every city and county agency in the county
 * added together, only when the reporting agencies serve 85-115% of the county's residents (a sheriff alone never counts); else state.
 */
export function assignCrime(rows, store, countyPop) {
  const list = Object.entries(store.agencies).map(([ori, a]) => ({ ori, ...a })), cIdx = indexAgencies(list)
  const cities = new Map()
  for (const z of rows) {
    const k = `${z.city}|${z.state}`, e = cities.get(k) ?? cities.set(k, { pop: 0, counties: new Set() }).get(k)
    e.pop += z.pop ?? 0
    for (const c of [z.county, z.zCounty]) if (c) e.counties.add(normCounty(c))
  }
  const county = new Map()
  for (const a of list) if (a.now && a.type !== 'Other') for (const c of a.counties) {
    const k = `${c}|${a.state}`, e = county.get(k) ?? county.set(k, { v: 0, p: 0, pop: 0 }).get(k)
    e.v += a.now.v; e.p += a.now.p; e.pop += a.now.pop
  }
  const trends = {}, city = new Map(), rate = (n, pop) => Math.round(n / pop * 1e5)
  for (const [k, e] of cities) {
    const [c, s] = k.split('|'), a = matchAgency(c, s, e.counties, cIdx, list)
    if (!a) continue
    city.set(k, { a, share: e.pop ? (a.now?.pop ?? 0) / e.pop : 1 })
    if (a.p.filter(x => x !== null).length >= 3) trends[k] = { agency: a.name, ori: a.ori, pop: a.pop, years: a.p.map((_, i) => a.y0 + i), violent: a.v, property: a.p }
  }
  const n = { city: 0, county: 0, state: 0, none: 0 }
  const out = new Map(rows.map(z => {
    const m = city.get(`${z.city}|${z.state}`), now = m?.a.now?.pop >= 1000 ? m.a.now : null
    const C = county.get(`${normCounty(z.county ?? '')}|${z.state}`), res = countyPop[z.fips]
    const cOk = C && res && C.pop / res >= 0.85 && C.pop / res <= 1.15 ? C : null
    // A small town's police rate should not stand for sprawling unincorporated ZIPs that merely share its postal name.
    const pick = now && (m.share >= 0.5 || !cOk) ? ['city', now] : cOk ? ['county', cOk] : null
    const st = store.states[z.state]?.rate
    const r = pick ? { violent: rate(pick[1].v, pick[1].pop), property: rate(pick[1].p, pick[1].pop), crimeLevel: pick[0] }
      : st ? { violent: st.v, property: st.p, crimeLevel: 'state' } : { violent: null, property: null, crimeLevel: null }
    n[r.crimeLevel ?? 'none']++
    return [z.zip, r]
  }))
  return { zips: out, trends, n }
}

/** Which agencies to ask for first: residents newly covered per agency fetched. */
export function plan(rows, agencies) {
  const idx = indexAgencies(agencies), cities = new Map(), need = new Map(), by = new Map(), units = []
  for (const z of rows) {
    const k = `${z.city}|${z.state}`, e = cities.get(k) ?? cities.set(k, { pop: 0, counties: new Set(), z: [] }).get(k)
    e.pop += z.pop ?? 0; e.z.push(z)
    for (const c of [z.county, z.zCounty]) if (c) e.counties.add(normCounty(c))
  }
  for (const [k, e] of cities) {
    const a = matchAgency(...k.split('|'), e.counties, idx, agencies)
    if (a) units.push({ eff: e.pop * 1.5, list: [a] })
    else for (const z of e.z) { const c = `${normCounty(z.county ?? '')}|${z.state}`; need.set(c, (need.get(c) ?? 0) + (z.pop ?? 0)) }
  }
  for (const a of agencies) if (a.type === 'City' || a.type === 'County' || (a.state === 'PA' && a.type === 'State Police')) for (const c of a.counties) { const k = `${c}|${a.state}`; (by.get(k) ?? by.set(k, []).get(k)).push(a) }
  for (const [c, n] of need) { const list = by.get(c); if (list) units.push({ eff: n / list.length, list }) }
  units.sort((a, b) => b.eff - a.eff)
  return [...new Map(units.flatMap(u => u.list).map(a => [a.ori, a])).values()]
}

/** Spend up to `budget` agency fetches on missing agencies first, then the stalest. Saves as it goes. */
export async function updateCrime(store, rows, { budget, now, save, log }) {
  const last = monthAdd(now.toISOString().slice(0, 7), -1), cutoff = monthAdd(last, -3), today = now.toISOString().slice(0, 10)
  const age = d => (d ? (now - new Date(d)) / 864e5 : Infinity)
  const states = [...new Set(rows.map(z => z.state))].sort(), agencies = []
  let done = 0
  const guard = async (items, fn) => { let stop = null; await pool(items, CONCURRENCY, async x => { if (stop) return; try { await fn(x) } catch (e) { if (e instanceof Blocked) stop = e; else log('  crime:', e.message) } }); if (stop) throw stop }
  try {
    await guard(states, async s => { agencies.push(...await listAgencies(s)) })
    await guard(states.filter(s => age(store.states[s]?.at) > 60), async s => {
      const raw = await fetchSeries('state', s, `${now.getFullYear() - 2}-01`, last), rate = summariseState(raw)
      if (rate) store.states[s] = { rate, at: today }
    })
    const order = plan(rows, agencies), todo = [...order.filter(a => !store.agencies[a.ori]), ...order.filter(a => age(store.agencies[a.ori]?.at) > 25).sort((a, b) => age(store.agencies[b.ori].at) - age(store.agencies[a.ori].at))].slice(0, budget)
    await guard(todo, async ({ ori, ...a }) => {
      const s = summarise(await fetchSeries('agency', ori, `${now.getFullYear() - 10}-01`, last), cutoff)
      const old = store.agencies[ori]
      // an empty answer must not erase a good earlier one, but a stale window does expire
      store.agencies[ori] = !s.now && !s.p.some(x => x !== null) && old ? { ...old, now: old.now && old.now.end >= monthAdd(cutoff, -20) ? old.now : null, at: today } : { ...a, ...s, at: today }
      if (++done % 100 === 0) { save(); log(`  crime ${done}/${todo.length}`) }
    })
    return { done, missing: order.filter(a => !store.agencies[a.ori]).length }
  } finally { save() }
}
