import { get, csv, num, round, cached, pool, log } from './util.mjs'
const URL_ = 'https://redfin-public-data.s3.us-west-2.amazonaws.com/redfin_data_center/housing_market/monthly/all_zips.csv'
const COLS = { sold: 'HOMES SOLD', medSale: 'MEDIAN SALE PRICE NSA ($)', dom: 'MEDIAN DAYS ON MARKET (DAYS)', saleToList: 'AVERAGE SALE TO LIST RATIO (%)', inventory: 'ACTIVE LISTINGS', ppsf: 'MEDIAN SALE PRICE PER SQ.FT. ($)' }

// Values that cannot describe an ordinary home sale: nominal transfers and listing-record errors, all from one- or two-sale windows.
const LIMITS = { medSale: [10_000, Infinity], ppsf: [10, 5000], dom: [0, 1095] }
const sane = (k, x) => (x === null || x === undefined || x < LIMITS[k][0] || x > LIMITS[k][1] ? null : x)

/** Streams the 2 GB file as parallel byte ranges; only quarterly rows are parsed and nothing raw touches disk. */
export const redfin = () => cached('redfin', 3, async () => {
  const Q = 80 // quarters kept per ZIP, newest first (20 years)
  const head = await get(URL_, { headers: { range: 'bytes=0-9999' } })
  const size = Number(head.headers.get('content-range')?.split('/')[1]), etag = head.headers.get('etag')
  const [hl, r1] = (await head.text()).split('\n')
  if (!size) throw new Error('Redfin server ignored the range request')
  const H = csv(hl.trim()), at = n => { const i = H.indexOf(n); if (i < 0) throw new Error('Redfin column missing: ' + n); return i }
  const col = Object.fromEntries(Object.entries(COLS).map(([k, n]) => [k, at(n)]))
  const iEnd = at('PERIOD END'), iZip = at('REGION NAME'), iAdj = at('IS SEASONALLY ADJUSTED'), iFreq = at('FREQUENCY'), iType = at('REGION TYPE')
  const end = csv(r1)[iEnd].slice(0, 7), updated = csv(r1)[at('LAST UPDATED')], endM = +end.slice(5, 7) % 3
  const zips = {}; let rows = 0, dup = 0, later = 0
  const row = l => {
    if (!l) return
    rows++
    // cheap reject before the full parse: the third quoted date is PERIOD END
    const m = /^"[^"]*","[^"]*","[^"]*","(\d{4})-(\d\d)/.exec(l)
    if (!m) return
    const ym = `${m[1]}-${m[2]}`
    if (ym > end) later++
    if (+m[2] % 3 !== endM) return
    const c = csv(l.trim())
    if (c.length !== H.length || c[iFreq] !== 'Rolling 3 Months' || c[iType] !== 'Zip' || c[iAdj] !== 'false') return
    const q = ((+end.slice(0, 4) - +m[1]) * 12 + +end.slice(5, 7) - +m[2]) / 3
    if (q < 0 || q >= Q) return
    // String(Number()) makes a fresh key: a substring would keep its whole 16 MB chunk alive
    const z = (zips[String(Number(c[iZip])).padStart(5, '0')] ??= { s: new Float64Array(Q * 3).fill(NaN), seen: new Uint8Array(Q), now: {} })
    if (z.seen[q]++) dup++
    ;[col.medSale, col.dom, col.inventory].forEach((i, k) => { z.s[k * Q + q] = (k < 2 ? sane(['medSale', 'dom'][k], num(c[i])) : num(c[i])) ?? NaN })
    if (!q) z.now = Object.fromEntries(Object.keys(COLS).map(k => [k, num(c[col[k]])]))
  }
  const CH = 16 * 1024 * 1024, starts = []
  for (let s = 0; s < size; s += CH) starts.push(s)
  const edges = new Array(starts.length); let done = 0
  const copy = x => Buffer.from(x).toString() // a plain substring would keep its whole chunk in memory
  const chunk = async i => {
    const s = starts[i], e = Math.min(size, s + CH) - 1
    for (let t = 0; ; t++) {
      try {
        const r = await get(URL_, { headers: { range: `bytes=${s}-${e}`, ...(etag ? { 'if-match': etag } : {}) } })
        if (r.status !== 206) throw new Error('range not honoured')
        const text = Buffer.from(await r.arrayBuffer())
        if (text.length !== e - s + 1) throw new Error('short range')
        const str = text.toString('utf8') // split characters can only be in the edge lines' metro names, which are unused
        const a = str.indexOf('\n'), b = str.lastIndexOf('\n')
        edges[i] = [copy(str.slice(0, a)), copy(str.slice(b + 1))]
        for (let p = a + 1; p < b;) { const q = str.indexOf('\n', p); row(str.slice(p, q)); p = q + 1 }
        break
      } catch (err) { if (t >= 3 || err.fatal) throw err }
    }
    if (++done % 32 === 0) log('  redfin', done, '/', starts.length)
  }
  await pool([...starts.keys()], 5, chunk)
  for (let i = 0; i < edges.length; i++) row((i ? edges[i - 1][1] : '') + edges[i][0]) // i = 0 yields the header, rejected above
  row(edges.at(-1)[1])
  if (later) throw new Error('Redfin has rows later than its first row; ordering assumption broken')
  if (Object.keys(zips).length < 10000) throw new Error('Redfin file has too few ZIPs')
  const out = {}
  for (const [zip, z] of Object.entries(zips)) {
    const ser = (k, f) => { const v = Array.from(z.s.subarray(k * Q, k * Q + Q), x => (Number.isNaN(x) ? null : f(x))).reverse(); while (v.length && v[0] === null) v.shift(); return v.length ? { end, v } : undefined }
    const l = z.now
    out[zip] = {
      now: { medSale: round(sane('medSale', l.medSale)), ppsf: round(sane('ppsf', l.ppsf)), dom: round(sane('dom', l.dom)), sold: round(l.sold), inventory: round(l.inventory), saleToList: round(l.saleToList, 1) },
      sale: ser(0, x => Math.round(x / 100) * 100), dom: ser(1, Math.round), inventory: ser(2, Math.round),
    }
  }
  return { end, updated, rows, dup, zips: out }
})
