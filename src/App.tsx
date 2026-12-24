import { lazy, Suspense, useEffect, useState } from 'react'
import { Moon, Search, Sun, X } from 'lucide-react'
import { loadCore, useAsync, type Core } from './lib/data'
import { stash, useStore } from './lib/store'
import { maxPrice } from './lib/finance'
import type { PlaceResult as Hit } from './live/geocode'
import { usePlaces } from './lib/usePlaces'
import { usd, usdK, miles } from './lib/format'
import { Btn, Sheet, go, useHash } from './components/ui'
import { CeilingSummary, MoneyInputs } from './components/Money'
import type { Listing } from './lib/types'
import Quiz from './views/Quiz'
const Results = lazy(() => import('./views/Results')), Place = lazy(() => import('./views/Place')), Homes = lazy(() => import('./views/Homes')), HomePage = lazy(() => import('./views/HomePage'))
const Review = lazy(() => import('./views/Review'))
const Compare = lazy(() => import('./views/More').then(m => ({ default: m.Compare }))), Saved = lazy(() => import('./views/More').then(m => ({ default: m.Saved }))), Sources = lazy(() => import('./views/More').then(m => ({ default: m.Sources }))), Clip = lazy(() => import('./views/More').then(m => ({ default: m.Clip })))

function SearchBox({ core }: { core: Core }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(false)
  const { hits: r, err } = usePlaces(core, q)
  const pick = (h: Hit) => { setQ(''); setOpen(false)
    if (h.kind === 'address' || h.kind === 'street') { const near = h.zip && core.byZip.has(h.zip) ? h.zip : core.zips.reduce((a, z) => miles(h, z) < miles(h, a) ? z : a).zip, l: Listing = { id: `addr-${h.lat.toFixed(5)}-${h.lng.toFixed(5)}`, source: 'manual', address: h.label.split(',')[0], city: h.city ?? '', state: h.state ?? '', zip: near, lat: h.lat, lng: h.lng, price: core.byZip.get(near)?.value ?? null, beds: null, baths: null, sqft: null, lotSqft: null, yearBuilt: null, type: null, hoa: null, dom: null, listedDate: null, status: null, photos: [], url: null, description: 'You searched for this address, so the calculations start from the typical home value in its ZIP. Set the real asking price under Try an offer.', addedAt: Date.now() }; stash([l]); go(`/home/${encodeURIComponent(l.id)}`); return }
    if (h.zip && core.byZip.has(h.zip)) return go(`/zip/${h.zip}`)
    let best = core.zips[0], d = Infinity; for (const z of core.zips) { const m = miles(h, z); if (m < d) { d = m; best = z } } go(`/zip/${best.zip}`) }
  return <div className={`relative sm:w-72 sm:min-w-0 sm:shrink ${open ? 'max-sm:absolute max-sm:inset-x-3 max-sm:z-10' : ''}`}><button type="button" aria-label="Search" className={`grid size-11 place-items-center rounded-full hover:bg-raised sm:hidden ${open ? 'hidden' : ''}`} onClick={() => setOpen(true)}><Search size={19} /></button>
    <div className={`${open ? 'flex' : 'hidden sm:flex'} h-11 items-center gap-2 rounded-full bg-raised px-4 focus-within:outline-2 focus-within:outline-accent`}><Search size={16} className="text-ink3" /><input aria-label="Search ZIP, city or address" placeholder="ZIP, city or address" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { if (/^https?:\/\//i.test(q.trim())) { go(`/review?u=${encodeURIComponent(q.trim())}`); setQ(''); setOpen(false) } else if (r[0]) pick(r[0]) } if (e.key === 'Escape') { setQ(''); setOpen(false) } }} className="w-full min-w-0 bg-transparent text-sm outline-none" />{open && <button type="button" aria-label="Close search" onClick={() => { setOpen(false); setQ('') }}><X size={18} /></button>}</div>
    {q.trim().length > 1 && (r.length > 0 || err) && <ul className="absolute inset-x-0 top-13 overflow-hidden rounded-2xl bg-surface shadow-xl ring-1 ring-line">{r.map((h, i) => <li key={i}><button type="button" className="min-h-11 w-full px-4 py-2 text-left text-sm hover:bg-raised" onClick={() => pick(h)}>{h.label}</button></li>)}{!r.length && <li className="px-4 py-3 text-sm text-ink2">{err}</li>}</ul>}</div>
}
export default function App() {
  const hash = useHash(), theme = useStore(s => s.theme), setTheme = useStore(s => s.setTheme), m = useStore(s => s.brief.money), nc = useStore(s => s.compare.length), [money, setMoney] = useState(false), [tries, setTries] = useState(0)
  const core = useAsync(loadCore, [tries])
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  const [, view = '', arg = ''] = hash.split('?')[0].split('/'), id = decodeURIComponent(arg)
  if (core === undefined) return <main className="grid min-h-dvh place-items-center"><div role="status" className="text-center"><div className="mx-auto h-1 w-40 overflow-hidden rounded-full bg-raised"><div className="h-full w-1/2 animate-pulse rounded-full bg-accent" /></div><p className="mt-4 text-sm text-ink2">Loading every US housing market</p></div></main>
  if (core === null) return <main className="mx-auto max-w-xl px-5 py-32"><h1 className="text-3xl font-semibold">The market data did not load.</h1><p className="mt-3 text-ink2">Check your connection and try again.</p><Btn className="mt-6" onClick={() => setTries(tries + 1)}>Try again</Btn></main>
  const us = core.meta.us.medians.taxRate, cap = maxPrice(m, { taxRate: us ?? null }, core.rate), om = () => setMoney(true)
  const nav = [['results', 'Matches'], ['review', 'Review'], ['saved', 'Saved'], ['compare', nc ? `Compare ${nc}` : 'Compare'], ['sources', 'Data']]
  return <><header className="sticky top-0 z-30 border-b border-line bg-bg"><div className="relative mx-auto flex h-[72px] max-w-7xl items-center gap-2 px-4"><button type="button" onClick={() => go('/')} className="mr-1 flex min-h-11 items-center gap-2 text-lg font-bold tracking-tight"><svg width="26" height="26" viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="8" fill="var(--accent)" /><path d="M7 16l9-8 9 8v9h-6v-6h-6v6H7z" fill="#000" /></svg><span className="max-lg:hidden">HomeScout</span></button>
    <nav aria-label="Main" className="hidden md:flex">{nav.map(([k, l]) => <a key={k} href={`#/${k}`} aria-current={view === k ? 'page' : undefined} className={`inline-flex min-h-11 items-center px-3 text-[15px] font-semibold ${view === k ? 'text-ink' : 'text-ink3 hover:text-ink'}`}>{l}</a>)}</nav><span className="flex-1" /><SearchBox core={core} />
    <button type="button" onClick={om} aria-label="Edit my money" className="flex shrink-0 min-h-11 flex-col items-end justify-center rounded-xl px-2 leading-tight hover:bg-raised"><span className="num text-sm font-semibold">{usd(m.monthly)}/mo</span><span className="num whitespace-nowrap text-[12px] text-ink3">{m.downMode === 'cash' ? usdK(m.downCash) : `${m.downPct}%`} down, ~{usdK(cap)}</span></button>
    <button type="button" aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-raised">{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button></div>
    {view !== '' && <nav aria-label="Main" className="flex justify-around border-t border-line md:hidden">{nav.map(([k, l]) => <a key={k} href={`#/${k}`} aria-current={view === k ? 'page' : undefined} className={`inline-flex min-h-11 items-center px-2 text-sm font-semibold ${view === k ? 'text-ink' : 'text-ink3'}`}>{l}</a>)}</nav>}</header>
    <Suspense fallback={<div className="min-h-dvh" />}>{view === 'results' ? <Results core={core} onMoney={om} /> : view === 'zip' ? <Place key={id} core={core} zip={id} onMoney={om} /> : view === 'homes' ? <Homes key={id} core={core} zip={id} /> : view === 'home' ? <HomePage key={id} core={core} id={id} onMoney={om} /> : view === 'compare' ? <Compare core={core} /> : view === 'saved' ? <Saved core={core} /> : view === 'sources' ? <Sources core={core} /> : view === 'review' ? <Review key={hash} core={core} onMoney={om} initial={new URLSearchParams(hash.split('?')[1]).get('u') ?? ''} /> : view === 'clip' ? <Clip d={new URLSearchParams(hash.split('?')[1]).get('d') ?? ''} /> : <Quiz core={core} />}</Suspense>
    <Sheet open={money} onClose={() => setMoney(false)} title="My numbers"><CeilingSummary live={core.rate} usTax={us} /><div className="mt-8 border-t border-line pt-6"><MoneyInputs live={core.rate} rateDate={core.rateDate} usTax={us} /></div><Btn className="mt-7 w-full" onClick={() => setMoney(false)}>Done</Btn></Sheet></>
}
