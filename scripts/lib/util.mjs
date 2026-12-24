import { mkdirSync, writeFileSync, renameSync, readFileSync, existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DATA = join(ROOT, 'public', 'data')
export const CACHE = join(ROOT, '.cache')
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

export function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
}
export const readJson = (path, fallback = null) => {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback }
}

/** GET with retries. Fails fast on 4xx other than 408/429. */
export async function get(url, { tries = 4, headers = {}, connectMs = 60_000 } = {}) {
  let last
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(1500 * 2 ** i)
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(new Error('connect timeout')), connectMs)
    try {
      const r = await fetch(url, { headers, signal: ctl.signal })
      clearTimeout(timer)
      if (r.ok) return r
      await r.body?.cancel()
      last = new Error(`HTTP ${r.status} for ${url}`)
      if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) throw Object.assign(last, { fatal: true })
    } catch (e) {
      clearTimeout(timer)
      last = e
      if (e.fatal) throw e
    }
  }
  throw last
}

/** Stream a text body as lines without holding the file. A stream that ends short of content-length throws. */
export async function* lines(url, opts) {
  const r = await get(url, opts)
  const expected = r.headers.get('content-encoding') ? 0 : Number(r.headers.get('content-length') || 0)
  const dec = new TextDecoder()
  let rest = '', bytes = 0
  for await (const chunk of r.body) {
    bytes += chunk.length
    const parts = (rest + dec.decode(chunk, { stream: true })).split('\n')
    rest = parts.pop()
    for (const p of parts) yield p.endsWith('\r') ? p.slice(0, -1) : p
  }
  if (expected && bytes !== expected) throw new Error(`truncated: ${bytes}/${expected} bytes from ${url}`)
  rest += dec.decode()
  if (rest) yield rest
}

/** Split one CSV line (quotes supported, no embedded newlines). */
export function csv(line, sep = ',') {
  if (!line.includes('"')) return line.split(sep)
  const out = []
  let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c
    } else if (c === '"') q = true
    else if (c === sep) { out.push(cur); cur = '' } else cur += c
  }
  out.push(cur)
  return out
}

/** Read the first file of a zip held in memory (stored or deflated). */
export function unzipFirst(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  const cd = buf.readUInt32LE(eocd + 16)
  const method = buf.readUInt16LE(cd + 10), size = buf.readUInt32LE(cd + 20), at = buf.readUInt32LE(cd + 42)
  const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28)
  const raw = buf.subarray(start, start + size)
  return (method === 8 ? inflateRawSync(raw) : raw).toString('utf8')
}

/** Keep a source's small PARSED result in .cache so reruns are quick; raw files are never stored. */
export async function cached(name, days, fn) {
  const f = join(CACHE, `parsed-${name}.json`)
  if (!process.argv.includes('--fresh') && existsSync(f) && Date.now() - statSync(f).mtimeMs < days * 864e5) {
    const hit = readJson(f)
    if (hit) return hit
  }
  const v = await fn()
  writeAtomic(f, JSON.stringify(v))
  return v
}

export const num = s => {
  if (s === undefined || s === null || s === '' || s === 'NA') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
export const round = (v, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(d)))
export const pool = async (items, n, fn) => {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]) }))
}
export const monthAdd = (ym, k) => {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + k
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}
