/** Visual test bench. Every number here is SAMPLE data, not real market data. */
import { Suspense, useMemo, useState, type ReactNode } from 'react'
import { ZIP_FIELDS, type Listing, type Series, type Zip } from '../lib/types'
import { AreaStack, BarList, DotPlot, PriceChart, ScoreRing, Sparkline, StackBar, YearBars, ZipMap } from '.'

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const wave = (n: number, base: number, g: number, k: number): (number | null)[] => Array.from({ length: n }, (_, i) => Math.round(base * (1 + g) ** i * (1 + 0.06 * Math.sin(i / k)) / 100) * 100)
const SAMPLE_A: Series = { end: '2026-11', v: wave(104, 180000, 0.0105, 7) }
const SAMPLE_B: Series = { end: '2026-11', v: wave(104, 150000, 0.008, 5).map((v, i) => (i < 20 || (i > 60 && i < 66) ? null : v)) }
const SAMPLE_DOWN: Series = { end: '2026-10', v: wave(40, 520000, -0.006, 4) }
const SAMPLE_EMPTY: Series = { end: '2026-10', v: [null, null, null] }
const SAMPLE_CITIES: [string, string, string, number, number][] = [['78704', 'Austin', 'TX', 30.243, -97.765], ['78745', 'Austin', 'TX', 30.207, -97.796], ['78702', 'Austin', 'TX', 30.263, -97.714], ['78613', 'Cedar Park', 'TX', 30.505, -97.82], ['78748', 'Austin', 'TX', 30.165, -97.823]]
const SAMPLE_ZIPS = (n: number): { zip: Zip; score: number | null }[] => {
  const mk = (zip: string, city: string, state: string, lat: number, lng: number, i: number) => ({
    zip: { ...Object.fromEntries(ZIP_FIELDS.map(f => [f, null])), zip, city, state, lat, lng, value: i % 17 === 0 ? null : 120000 + ((i * 7919) % 900000), violent: (i * 131) % 900 } as unknown as Zip,
    score: i % 13 === 0 ? null : (i * 37) % 101,
  })
  return [...SAMPLE_CITIES.map(([z, c, s, a, b], i) => mk(z, c, s, a, b, i + 1)),
    ...Array.from({ length: n }, (_, i) => mk(`S${i}`, 'SAMPLE', 'US', 26 + ((i * 0.61803) % 1) * 22, -122 + ((i * 0.7548) % 1) * 50, i))]
}
const SAMPLE_LISTINGS = [['a', 30.25, -97.75, 615000], ['b', 30.22, -97.79, 1249000], ['c', 30.27, -97.72, null]].map(([id, lat, lng, price]) => ({ id, lat, lng, price, address: `SAMPLE ${id} St` })) as unknown as Listing[]
const SAMPLE_YEARS = [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]

function Card({ t, children }: { t: string; children: ReactNode }) {
  return <section className="rounded-2xl p-5" style={{ background: 'var(--surface)', border: '1px solid var(--line)', minWidth: 0 }}><h2 className="m-0 mb-4 text-[15px] font-semibold text-ink">{t}</h2>{children}</section>
}
export function ChartsDemo() {
  const pts = useMemo(() => SAMPLE_ZIPS(27000), [])
  const [sel, setSel] = useState<string | null>(null), [crime, setCrime] = useState(false), [near, setNear] = useState(false), [last, setLast] = useState('none')
  const metric = useMemo(() => crime ? { label: 'Violent crime per 100k', get: (z: Zip) => z.violent, format: (n: number) => n.toFixed(0), goodHigh: false } : undefined, [crime])
  const btn = 'mr-2 mb-3 rounded-full px-3 py-1.5 text-[13px] text-ink'
  return (
    <main className="mx-auto max-w-6xl p-4">
      <p className="text-ink2">SAMPLE data only <button className={btn} style={{ background: 'var(--raised)' }} onClick={() => { const d = document.documentElement; d.dataset.theme = d.dataset.theme === 'light' ? 'dark' : 'light' }}>Toggle theme</button> <span id="scrub">Scrub: {last}</span></p>
      <div className="grid gap-4 md:grid-cols-2">
        <Card t="Hero, SAMPLE"><PriceChart hero series={[{ id: 'a', label: 'SAMPLE 78704', data: SAMPLE_A }]} format={usd} projection={{ pct: 3.2 }} onScrub={p => setLast(p ? `${p.date} ${p.value}` : 'none')} title="Typical home value" /></Card>
        <Card t="Falling, SAMPLE"><PriceChart hero series={[{ id: 'a', label: 'SAMPLE', data: SAMPLE_DOWN }]} format={usd} projection={{ pct: null }} title="Typical home value, falling" /></Card>
        <Card t="Comparison, SAMPLE"><PriceChart series={[{ id: 'a', label: 'SAMPLE 78704', data: SAMPLE_A }, { id: 'b', label: 'SAMPLE 78745', data: SAMPLE_B }, { id: 'c', label: 'SAMPLE 10001', data: SAMPLE_DOWN }]} format={usd} title="Values compared" /></Card>
        <Card t="No data"><PriceChart series={[{ id: 'a', label: 'SAMPLE', data: SAMPLE_EMPTY }]} format={usd} height={120} /><div className="mt-3 flex flex-wrap items-center gap-4"><Sparkline data={SAMPLE_EMPTY} /><Sparkline data={SAMPLE_A} /><Sparkline data={SAMPLE_DOWN} /><Sparkline data={SAMPLE_B} tone="neutral" /><ScoreRing score={82} label="Match" /><ScoreRing score={0} size={48} /><ScoreRing score={NaN} size={48} /></div></Card>
        <Card t="Bars, SAMPLE"><BarList format={n => n.toFixed(1)} items={[{ label: 'Violent crime', value: 412.3, ref: 359, refLabel: 'US median', good: 'low', note: 'City rate' }, { label: 'Property crime', value: 210, ref: 380, refLabel: 'US median', good: 'low' }, { label: 'Schools', value: null, ref: 300, refLabel: 'US median', good: 'high' }]} /></Card>
        <Card t="Payment, SAMPLE"><StackBar format={usd} parts={[{ label: 'Principal and interest', value: 2140 }, { label: 'Property tax', value: 610 }, { label: 'Insurance', value: 190 }, { label: 'PMI', value: 85 }, { label: 'HOA', value: 260 }, { label: 'Utilities', value: 240 }, { label: 'Maintenance', value: 300 }]} /></Card>
        <Card t="Places, SAMPLE"><DotPlot min={0} max={100} format={n => n.toFixed(0)} ids={[{ id: 'a', label: '78704' }, { id: 'b', label: '78745' }, { id: 'c', label: '10001' }, { id: 'd', label: '60614' }]} rows={[['Safety', 62, 60, 41, 55], ['Schools', 71, 48, null, 80], ['Walkability', 77, 52, 98, 95], ['Climate risk', null, null, null, null]].map(([l, ...v]) => ({ label: String(l), values: v.map((x, i) => ({ id: 'abcd'[i], value: x as number | null })) }))} /></Card>
        <Card t="Crime by year, SAMPLE"><YearBars years={SAMPLE_YEARS} format={n => Math.round(n).toLocaleString()} series={[{ label: 'Violent', values: [410, 402, 390, 460, 470, 455, 430, 380, null, 350] }, { label: 'Property', values: [3400, 3300, 3350, 3500, 3600, 3700, 3500, 3200, 3000, 2900] }]} refs={[{ label: 'US property', value: 1760 }]} /></Card>
        <Card t="Cash flow, SAMPLE"><YearBars years={SAMPLE_YEARS} format={usd} series={[{ label: 'Cash flow', values: [-6200, -4800, -3100, -1500, 200, 2100, 4000, 6100, 8300, 10600] }]} /></Card>
        <Card t="Equity, SAMPLE"><AreaStack format={usd} labels={Array.from({ length: 31 }, (_, i) => `Yr ${i}`)} series={[{ label: 'Equity', values: Array.from({ length: 31 }, (_, i) => 90000 + i * 30000) }, { label: 'Loan balance', values: Array.from({ length: 31 }, (_, i) => 360000 * (1 - (i / 30) ** 1.6)) }]} /></Card>
      </div>
      <div className="mt-4"><Card t="Map, SAMPLE">
        <button className={btn} style={{ background: 'var(--raised)' }} onClick={() => setCrime(c => !c)}>Toggle metric</button><button className={btn} style={{ background: 'var(--raised)' }} onClick={() => setNear(c => !c)}>Toggle Austin</button><span id="sel" className="text-ink2">Selected: {sel ?? 'none'}</span>
        <Suspense fallback={<div style={{ height: 460 }} />}><ZipMap className="h-[460px] rounded-xl" points={pts} metric={metric} selected={sel} onSelect={setSel} outline="78704" center={near ? [-97.77, 30.25] : [-96.5, 38.6]} zoom={near ? 10.6 : 3.4} listings={near ? SAMPLE_LISTINGS : undefined} onSelectListing={id => setSel(`listing ${id}`)}
          schools={near ? [{ name: 'SAMPLE High', level: 'High', lat: 30.23, lng: -97.74, miles: 1.2, students: null, ratio: null }] : undefined} amenities={near ? [{ kind: 'park', name: 'SAMPLE Park', lat: 30.26, lng: -97.77, miles: 0.6 }] : undefined} /></Suspense>
      </Card></div>
    </main>
  )
}
export default ChartsDemo
