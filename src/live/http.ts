/** Shared fetch: timeout + caller AbortSignal + memory/sessionStorage/localStorage cache. Only successes are cached. */
export type LiveErrorKind = 'nokey' | 'badkey' | 'quota' | 'input' | 'timeout' | 'network' | 'server' | 'aborted'
/** `message` is written for the user. */
export class LiveError extends Error {
  kind: LiveErrorKind
  status: number | null
  constructor(kind: LiveErrorKind, message: string, status: number | null = null) {
    super(message)
    this.name = 'LiveError'
    this.kind = kind
    this.status = status
  }
}

const memory = new Map<string, { at: number; v: unknown }>()
const PREFIX = 'hs.live.'
type Store = 'session' | 'local'
const store = (s: Store): Storage | null => {
  try { return (s === 'local' ? globalThis.localStorage : globalThis.sessionStorage) ?? null } catch { return null }
}

export function cacheGet<T>(key: string, ttlMs: number, where: Store = 'session'): T | undefined {
  let hit = memory.get(key)
  if (!hit) {
    try {
      const raw = store(where)?.getItem(PREFIX + key)
      if (raw) hit = JSON.parse(raw) as { at: number; v: unknown }
    } catch { /* unreadable entry = miss */ }
  }
  if (!hit || typeof hit.at !== 'number' || Date.now() - hit.at > ttlMs) return undefined
  memory.set(key, hit)
  return hit.v as T
}

export function cacheSet(key: string, v: unknown, where: Store = 'session'): void {
  const entry = { at: Date.now(), v }
  memory.set(key, entry)
  const s = store(where)
  if (!s) return
  const text = JSON.stringify(entry)
  try { s.setItem(PREFIX + key, text) } catch {
    // Full: drop our own oldest half, then try once more. Memory still has it.
    try {
      const mine = Object.keys(s).filter(k => k.startsWith(PREFIX))
      const age = (k: string) => { try { return (JSON.parse(s.getItem(k) ?? '{}') as { at?: number }).at ?? 0 } catch { return 0 } }
      mine.sort((a, b) => age(a) - age(b)).slice(0, Math.ceil(mine.length / 2)).forEach(k => s.removeItem(k))
      s.setItem(PREFIX + key, text)
    } catch { /* memory only */ }
  }
}

export interface FetchOpts { signal?: AbortSignal; timeout?: number; init?: RequestInit; name?: string }

/** Throws LiveError. Rejects ArcGIS-style `200 {error}` bodies too. */
export async function fetchJson<T = unknown>(url: string, { signal, timeout = 12_000, init, name = 'The data source' }: FetchOpts = {}): Promise<T> {
  const timer = AbortSignal.timeout(timeout)
  const combined = signal ? AbortSignal.any([signal, timer]) : timer
  try {
    const res = await fetch(url, { ...init, signal: combined })
    if (!res.ok) throw new LiveError('server', `${name} returned an error (${res.status}). Try again shortly.`, res.status)
    const body = (await res.json()) as T
    if (body && typeof body === 'object' && 'error' in body && body.error) throw new LiveError('server', `${name} could not answer that request.`)
    return body
  } catch (e) {
    if (e instanceof LiveError) throw e
    if (signal?.aborted) throw new LiveError('aborted', 'Cancelled.')
    if (timer.aborted) throw new LiveError('timeout', `${name} took too long to respond.`)
    if (e instanceof SyntaxError) throw new LiveError('server', `${name} sent an unreadable response.`)
    throw new LiveError('network', `Could not reach ${name}. Check your connection.`)
  }
}

/** One retry after a short pause for connection drops and 5xx; government map servers do this often. */
export async function fetchJsonRetry<T = unknown>(url: string, o: FetchOpts = {}): Promise<T> {
  try { return await fetchJson<T>(url, o) } catch (e) {
    const again = e instanceof LiveError && (e.kind === 'network' || (e.kind === 'server' && (e.status === null || e.status >= 500)))
    if (!again) throw e
    await new Promise(r => setTimeout(r, 600))
    return fetchJson<T>(url, o)
  }
}

/** Runs at most `max` jobs at once, to stay within free services' rate limits. */
export function limiter(max: number) {
  const waiting: (() => void)[] = []
  let active = 0
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>(r => waiting.push(r)) // the finishing job hands its slot over
    else active++
    try { return await job() } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cacheGet<T>(key, ttlMs)
  if (hit !== undefined) return hit
  const v = await load()
  cacheSet(key, v)
  return v
}

/** null instead of throwing. */
export const orNull = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null)

export function milesBetween(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2
  return 3958.8 * 2 * Math.asin(Math.sqrt(a))
}

const STATES: Record<string, string> = Object.fromEntries(
  ('AL:Alabama,AK:Alaska,AZ:Arizona,AR:Arkansas,CA:California,CO:Colorado,CT:Connecticut,DE:Delaware,DC:District of Columbia,FL:Florida,GA:Georgia,HI:Hawaii,ID:Idaho,IL:Illinois,IN:Indiana,IA:Iowa,KS:Kansas,KY:Kentucky,LA:Louisiana,ME:Maine,MD:Maryland,MA:Massachusetts,MI:Michigan,MN:Minnesota,MS:Mississippi,MO:Missouri,MT:Montana,NE:Nebraska,NV:Nevada,NH:New Hampshire,NJ:New Jersey,NM:New Mexico,NY:New York,NC:North Carolina,ND:North Dakota,OH:Ohio,OK:Oklahoma,OR:Oregon,PA:Pennsylvania,RI:Rhode Island,SC:South Carolina,SD:South Dakota,TN:Tennessee,TX:Texas,UT:Utah,VT:Vermont,VA:Virginia,WA:Washington,WV:West Virginia,WI:Wisconsin,WY:Wyoming,PR:Puerto Rico')
    .split(',').map(p => p.split(':') as [string, string]),
)
/** 'texas' | 'tx' -> 'TX'; null when not a US state. */
export function stateCode(s: string | null | undefined): string | null {
  const t = (s ?? '').trim()
  if (STATES[t.toUpperCase()]) return t.toUpperCase()
  return Object.keys(STATES).find(k => STATES[k].toLowerCase() === t.toLowerCase()) ?? null
}
export const stateName = (s: string): string => STATES[stateCode(s) ?? ''] ?? s
