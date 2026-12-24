import { Suspense, useMemo, useState } from 'react'
import { ChevronRight, Map as MapIcon, List } from 'lucide-react'
import type { Core } from '../lib/data'
import { loadHistory, useAsync } from '../lib/data'
import type { Scored, Zip, ZipField } from '../lib/types'
import { useStore } from '../lib/store'
import { groupBy, makeScorer, rankAll, type Scope } from '../lib/score'
import { getAreaPhoto } from '../live/point'
import { aerialUrl } from '../live/imagery'
import { ScoreRing, Sparkline, ZipMap } from '../charts'
import { cx, num, pct, spct, usd, usdK } from '../lib/format'
import { Btn, Delta, Photo, SaveZip, Seg, Skel, go } from '../components/ui'

const LAYERS: { k: ZipField|'score'; l: string; f: (n: number) => string; hi: boolean }[] = [
  { k: 'score', l: 'Match', f: n => num(n), hi: true }, { k: 'value', l: 'Price', f: usdK, hi: false }, { k: 'cagr5', l: '5-year growth', f: n => spct(n), hi: true }, { k: 'forecast', l: 'Forecast', f: n => spct(n), hi: true }, { k: 'violent', l: 'Violent crime', f: n => num(n), hi: false }, { k: 'walk', l: 'Walkability', f: n => num(n, 1), hi: true }, { k: 'math', l: 'Schools', f: n => num(n, 1), hi: true }, { k: 'rent', l: 'Rent', f: usd, hi: true }, { k: 'taxRate', l: 'Property tax', f: n => pct(n, 2), hi: false }, { k: 'risk', l: 'Disaster risk', f: n => num(n), hi: false },
]
function Spark({ zip }: { zip: string }) { const h = useAsync(() => loadHistory(zip), [zip]); return h ? <Sparkline data={{ ...h.value, v: h.value.v.slice(-21) }} width={88} height={34} /> : <span className="block h-[34px] w-[88px]" /> }

function Pick({ s, cap }: { s: Scored; cap: number }) {
  const z = s.zip, ph = useAsync(() => getAreaPhoto(z.city, z.state), [z.city, z.state])
  return <article className="overflow-hidden rounded-3xl bg-surface ring-1 ring-line"><button type="button" onClick={() => go(`/zip/${z.zip}`)} className="group block w-full text-left"><div className="relative">{ph === undefined ? <Skel className="h-48 w-full rounded-none" /> : <><Photo src={ph?.url ?? aerialUrl(z.lat, z.lng, 1600, 720, 380)} alt={ph ? `${z.city}, ${z.state}` : `Aerial view of ${z.city}, ${z.state}`} className="h-48 w-full" />{!ph && <span className="absolute bottom-3 left-3 rounded-full bg-black/75 px-3 py-1 text-[12px] text-white">Aerial view, Esri</span>}</>}</div>
    <div className="p-5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate text-xl font-semibold tracking-tight">{z.city}, {z.state}</h3><div className="text-sm text-ink2">{z.zip}{z.county ? ` in ${z.county}` : ''}</div></div><ScoreRing score={s.score} size={52} /></div>
      <div className="mt-4 flex items-end justify-between"><div><div className="text-2xl font-semibold">{usdK(z.value)}</div><div className="text-[13px] text-ink3"><Delta v={z.yoy} /> past year · ceiling {usdK(cap)}</div></div><Spark zip={z.zip} /></div>
      <ul className="mt-4 space-y-1.5 text-sm text-ink2">{s.reasons.map(r => <li key={r} className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />{r}</li>)}{s.cautions.slice(0, 1).map(r => <li key={r} className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-warn" /><span><span className="sr-only">Watch: </span>{r}</span></li>)}</ul></div></button>
    <div className="px-5 pb-5"><SaveZip zip={z.zip} /></div>{ph?.credit && <a className="block px-5 pb-4 text-[12px] text-ink3 underline" href={ph.page} target="_blank" rel="noreferrer">Photo: {ph.credit}</a>}</article>
}

export default function Results({ core, onMoney }: { core: Core; onMoney: () => void }) {
  const b = useStore(s => s.brief), [scope, setScope] = useState<Scope>('zip'), [layer, setLayer] = useState<string>('score'), [inside, setInside] = useState<{ scope: Exclude<Scope,'zip'>; key: string }|null>(null), [n, setN] = useState(30), [pane, setPane] = useState<'list'|'map'>('list'), [sort, setSort] = useState<'score'|'cheap'|'growth'|'yield'>('score')
  const ranked = useMemo(() => rankAll(core, b), [core, b]), capOf = useMemo(() => makeScorer(core, b).cap, [core, b])
  const list = useMemo(() => { let l = ranked; if (inside) l = groupBy(l, inside.scope).find(g => g.key === inside.key)?.members ?? []
    const v = (s: Scored) => sort === 'cheap' ? -(s.zip.value ?? 1e12) : sort === 'growth' ? s.zip.cagr5 ?? -99 : ((s.zip.rent ?? s.zip.medRent ?? 0) / (s.zip.value ?? 1e12)); return sort === 'score' ? l : [...l].sort((a, b) => v(b) - v(a)) }, [ranked, inside, sort])
  const groups = useMemo(() => scope === 'zip' ? [] : groupBy(ranked, scope), [ranked, scope])
  // Three genuinely different places, not three neighbours
  const picks = useMemo(() => { const out: Scored[] = []; for (const s of ranked) { if (!out.some(o => (o.zip.metro ?? o.zip.county) === (s.zip.metro ?? s.zip.county))) out.push(s); if (out.length === 3) break } for (const s of ranked) { if (out.length >= 3) break; if (!out.includes(s)) out.push(s) } return out }, [ranked])
  const pts = useMemo(() => { const m = new Map(list.map(s => [s.zip.zip, s.score])); return list.length ? list.map(s => ({ zip: s.zip, score: m.get(s.zip.zip) ?? null })) : [] }, [list])
  const L = LAYERS.find(x => x.k === layer)!
  const metric = useMemo(() => L.k === 'score' ? undefined : { label: L.l, get: (z: Zip) => z[L.k as ZipField] as number|null, format: L.f, goodHigh: L.hi }, [L])
  const center: [number, number]|undefined = inside && list[0] ? [list[0].zip.lng, list[0].zip.lat] : b.where.mode === 'near' && b.where.place ? [b.where.place.lng, b.where.place.lat] : undefined
  if (!ranked.length) return <main className="mx-auto max-w-2xl px-5 py-24"><h1 className="text-4xl font-semibold tracking-tight">Nothing fits all of that yet.</h1><p className="mt-4 text-lg text-ink2">Your budget, location and dealbreakers together rule out every ZIP. Loosening one usually opens up hundreds.</p><div className="mt-8 flex flex-wrap gap-3"><Btn onClick={onMoney}>Change my numbers</Btn>{b.dealbreakers.length > 0 && <Btn kind="ghost" onClick={() => useStore.getState().set({ dealbreakers: [] })}>Clear dealbreakers</Btn>}{b.density !== 'any' && <Btn kind="ghost" onClick={() => useStore.getState().set({ density: 'any' })}>Any setting</Btn>}<Btn kind="ghost" onClick={() => go('/')}>Start over</Btn></div></main>
  return <main className="mx-auto max-w-7xl px-5 pb-24 pt-8">
    <h1 className="text-[clamp(1.9rem,4vw,3rem)] font-semibold leading-tight tracking-[-.03em]">Start with {picks.map(p => p.zip.city).filter((x, i, a) => a.indexOf(x) === i).join(', ').replace(/, ([^,]*)$/, ' or $1')}.</h1>
    <p className="mt-2 text-ink2">The strongest match in each of {picks.length} markets, out of {num(ranked.length)} ZIPs that fit your money and rules.</p>
    <div className="mt-7 grid gap-5 md:grid-cols-3">{picks.map(p => <Pick key={p.zip.zip} s={p} cap={capOf(p.zip)} />)}</div>
    <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6"><h2 className="text-[22px] font-semibold tracking-tight">{inside ? inside.key : 'Every match'}</h2><div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{inside && <Btn kind="ghost" onClick={() => { setScope(inside.scope); setInside(null) }}>Back to all</Btn>}<Seg label="Group by" value={scope} onChange={v => { setScope(v); setInside(null); setN(30) }} options={[{ v: 'zip', l: 'ZIPs' }, { v: 'city', l: 'Cities' }, { v: 'county', l: 'Counties' }, { v: 'metro', l: 'Metros' }]} /><button type="button" className="grid size-11 place-items-center rounded-full bg-raised lg:hidden" aria-label={pane === 'list' ? 'Show map' : 'Show list'} onClick={() => setPane(pane === 'list' ? 'map' : 'list')}>{pane === 'list' ? <MapIcon size={18} /> : <List size={18} />}</button></div></div>
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className={cx('min-w-0', pane === 'map' && 'hidden lg:block')}>
        {scope === 'zip' ? <><Seg label="Sort by" value={sort} onChange={setSort} options={[{ v: 'score', l: 'Best match' }, { v: 'cheap', l: 'Lowest price' }, { v: 'growth', l: 'Fastest growth' }, { v: 'yield', l: 'Highest yield' }]} /><ol className="mt-2 divide-y divide-line">{list.slice(0, n).map(s => <li key={s.zip.zip}><button type="button" onClick={() => go(`/zip/${s.zip.zip}`)} className="flex w-full items-center gap-4 py-3.5 text-left hover:bg-surface"><ScoreRing score={s.score} size={44} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{s.zip.city}, {s.zip.state}</span><span className="block truncate text-[13px] text-ink3">{s.zip.zip}{s.reasons[0] ? ` · ${s.reasons[0]}` : ''}</span></span><span className="hidden sm:block"><Spark zip={s.zip.zip} /></span><span className="w-20 text-right"><span className="num block font-semibold">{usdK(s.zip.value)}</span><span className="text-[13px]"><Delta v={s.zip.yoy} /></span></span></button></li>)}</ol></>
          : <ol className="divide-y divide-line">{groups.slice(0, n).map(g => <li key={g.key}><button type="button" onClick={() => { setInside({ scope, key: g.key }); setScope('zip'); setN(30) }} className="flex w-full items-center gap-4 py-3.5 text-left hover:bg-surface"><ScoreRing score={g.score} size={44} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{g.name}</span><span className="block truncate text-[13px] text-ink3">{g.sub}, best is {g.best.zip.zip}</span></span><span className="w-20 text-right"><span className="num block font-semibold">{usdK(g.value)}</span><span className="text-[13px]"><Delta v={g.yoy} /></span></span><ChevronRight size={18} className="text-ink3" /></button></li>)}</ol>}
        {n < (scope === 'zip' ? list.length : groups.length) && <Btn kind="ghost" className="mt-5 w-full" onClick={() => setN(n + 40)}>Show more</Btn>}</div>
      <div className={cx('min-w-0 lg:sticky lg:top-24 lg:self-start', pane === 'list' && 'hidden lg:block')}><div className="mb-2"><Seg label="Map colors" value={layer} onChange={setLayer} options={LAYERS.map(l => ({ v: String(l.k), l: l.l }))} /></div><div className="h-[68dvh] overflow-hidden rounded-3xl ring-1 ring-line"><Suspense fallback={<Skel className="h-full" />}><ZipMap key={inside?.key ?? 'all'} className="h-full w-full" points={pts} center={center} zoom={center ? 8 : undefined} metric={metric} onSelect={z => go(`/zip/${z}`)} /></Suspense></div></div>
    </div></main>
}
