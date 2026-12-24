import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { Core } from './data'
import { rankAll } from './score'
import { defaultBrief } from './store'
import { maxPrice } from './finance'
import type { Brief, Zip, ZipField } from './types'

const f = JSON.parse(readFileSync('public/data/zips.json', 'utf8'))
const zips = f.rows.map((r: unknown[]) => Object.fromEntries(f.fields.map((k: string, i: number) => [k, r[i]]))) as Zip[]
const memo = new Map<string, Map<number, number>>()
const core = {
  zips, rate: 7.15,
  rank: (k: ZipField, v: number | null) => {
    if (v == null) return null
    let m = memo.get(k)
    if (!m) { m = new Map(); const a = (zips.map(z => z[k]).filter(x => typeof x === 'number') as number[]).sort((x, y) => x - y); a.forEach((x, i) => { if (!m!.has(x)) m!.set(x, i / a.length * 100) }); memo.set(k, m) }
    return m.get(v) ?? null
  },
} as unknown as Core

function run(name: string, b: Partial<Brief>) {
  const r = rankAll(core, { ...defaultBrief, ...b })
  if (process.env.SHOW) console.log(name, r.length + '\n' + r.slice(0, 10).map(s => `${s.score} ${s.zip.city} ${s.zip.state} ${s.zip.zip} $${Math.round((s.zip.value ?? 0) / 1000)}k pop ${s.zip.pop} | ${s.reasons.join('; ')} || ${s.cautions.join('; ')}`).join('\n'))
  return r
}
test('home search honours money and dealbreakers', () => {
  const r = run('home', { household: 'kids', priorities: ['schools', 'safety'], dealbreakers: ['flood'] })
  expect(r.length).toBeGreaterThan(100)
  for (const s of r) {
    expect(s.zip.value!).toBeLessThanOrEqual(maxPrice(defaultBrief.money, s.zip, 7.15) * 1.15 + 1)
    expect(s.zip.flood ?? 0).toBeLessThan(90)
    expect(s.score).toBeGreaterThanOrEqual(0)
    expect(s.score).toBeLessThanOrEqual(100)
  }
})
test('state filter holds for investors', () => {
  const r = run('invest', { purpose: 'invest', strategy: 'cashflow', priorities: ['cashflow'], where: { mode: 'states', states: ['TX', 'OH'], radius: 40 } })
  expect(r.length).toBeGreaterThan(20)
  expect(r.every(s => ['TX', 'OH'].includes(s.zip.state))).toBe(true)
})
test('radius search finds places', () => {
  const r = run('near Austin', { where: { mode: 'near', states: [], radius: 30, place: { label: 'Austin', lat: 30.27, lng: -97.74 } }, priorities: ['walk', 'safety'] })
  expect(r.length).toBeGreaterThan(5)
})
