import { Suspense, useEffect, useMemo, useState } from 'react'
import { ExternalLink, Heart } from 'lucide-react'
import type { Core } from '../lib/data'
import type { Listing, PropertyType } from '../lib/types'
import { stash, useStore } from '../lib/store'
import { makeScorer } from '../lib/score'
import { payment } from '../lib/finance'
import { mergeListings, portalLinks, rentcastUsage, searchRealtor, searchRentcast } from '../live/listings'
import { aerialUrl } from '../live/imagery'
import { ZipMap } from '../charts'
import { cx, num, usd, usdK } from '../lib/format'
import { Btn, Photo, Seg, Skel, go } from '../components/ui'

export const cover = (l: Listing, w = 640, h = 420) => l.photos[0] ?? (l.lat != null && l.lng != null ? aerialUrl(l.lat, l.lng, 90, w, h) : null)
export function HomeCard({ l, core }: { l: Listing; core: Core }) {
  const m = useStore(s => s.brief.money), saved = useStore(s => s.savedHomes.some(h => h.id === l.id)), t = useStore(s => s.toggleHome), z = core.byZip.get(l.zip)
  const p = l.price ? payment(l.hoa != null ? { ...m, hoa: l.hoa } : m, l.price, z ?? null, core.rate) : null, diff = p ? p.total - m.monthly : 0
  return <article className="relative overflow-hidden rounded-3xl bg-surface ring-1 ring-line"><button type="button" className="block w-full text-left" onClick={() => { stash([l]); go(`/home/${encodeURIComponent(l.id)}`) }}><div className="relative"><Photo src={cover(l)} alt={l.address} className="h-52 w-full" />{!l.photos.length && l.lat != null && <span className="absolute bottom-3 left-3 rounded-full bg-black/75 px-3 py-1 text-[12px] text-white">Aerial view, Esri</span>}</div>
    <div className="p-5"><div className="flex items-baseline justify-between gap-2"><span className="text-2xl font-semibold tracking-tight">{usd(l.price)}</span>{l.dom != null && <span className="text-[13px] text-ink3">{num(l.dom)} days listed</span>}</div><div className="mt-1 text-sm text-ink2">{[l.beds != null && `${num(l.beds)} bd`, l.baths != null && `${num(l.baths, 1)} ba`, l.sqft != null && `${num(l.sqft)} sq ft`, l.type].filter(Boolean).join(' · ')}</div><div className="mt-1 truncate text-sm">{l.address}{l.city ? `, ${l.city}` : ''}</div>
      {p && <div className="mt-3 text-sm"><b>{usd(p.total)}</b> a month all in, <span className={diff <= 0 ? 'text-up' : 'text-down'}>{usd(Math.abs(diff))} {diff <= 0 ? 'under' : 'over'}</span></div>}</div></button>
    <button type="button" aria-pressed={saved} aria-label={saved ? 'Remove from saved' : 'Save home'} onClick={() => t(l)} className="absolute right-3 top-3 grid size-11 place-items-center rounded-full bg-black/70 text-white"><Heart size={18} className={saved ? 'fill-accent text-accent' : ''} /></button></article>
}
type R = { listings: Listing[]; error?: string }
export default function Homes({ core, zip }: { core: Core; zip: string }) {
  const b = useStore(s => s.brief), st = useStore(s => s.settings), saved = useStore(s => s.savedHomes), z = core.byZip.get(zip), cap = z ? makeScorer(core, b).cap(z) : 0
  const [res, setRes] = useState<R|null>(null), [busy, setBusy] = useState(false), [sort, setSort] = useState<'pay'|'price'|'new'|'ppsf'>('new'), has = !!(st.rentcastKey || st.rapidKey)
  useEffect(() => {
    setRes(null); if (!has) return
    const c = new AbortController(); setBusy(true)
    const q = { zip, priceMax: Math.floor(cap) || undefined, beds: b.beds || undefined, baths: b.baths || undefined, types: b.types as PropertyType[], sqftMin: b.minSqft ?? undefined }
    const none = { data: [] as Listing[], error: null }
    Promise.all([st.rentcastKey ? searchRentcast(st.rentcastKey, q, 50, { signal: c.signal }) : none, st.rapidKey ? searchRealtor(st.rapidKey, q, 50, { signal: c.signal }) : none]).then(([a, d]) => {
      if (c.signal.aborted) return
      const ls = mergeListings(a.data, d.data).filter(l => !b.newerThan || !l.yearBuilt || l.yearBuilt >= b.newerThan)
      stash(ls); setRes({ listings: ls, error: [a.error?.message, d.error?.message].filter(Boolean).join(' ') || undefined }); setBusy(false)
    }); return () => c.abort()
  }, [zip, st.rentcastKey, st.rapidKey]) // eslint-disable-line
  const mine = saved.filter(l => l.zip === zip), all = useMemo(() => { const seen = new Set((res?.listings ?? []).map(l => l.id)); const l = [...(res?.listings ?? []), ...mine.filter(m => !seen.has(m.id))]; const v = (x: Listing) => sort === 'new' ? x.dom ?? 999 : sort === 'ppsf' ? (x.price ?? 1e9) / (x.sqft ?? 1) : x.price ?? 1e9; return l.sort((a, c) => v(a) - v(c)) }, [res, mine.length, sort]) // eslint-disable-line
  if (!z) return <main className="mx-auto max-w-2xl px-5 py-24"><h1 className="text-3xl font-semibold">We have no data for {zip}.</h1></main>
  const links = portalLinks({ city: z.city, state: z.state, zip, priceMax: Math.floor(cap), beds: b.beds })
  return <main className="mx-auto max-w-7xl px-5 pb-24 pt-8"><h1 className="text-[clamp(1.8rem,4vw,2.75rem)] font-semibold tracking-[-.03em]">Homes in {z.city} {zip}</h1><p className="mt-1 text-ink2">Up to {usdK(cap)}, which keeps you near {usd(b.money.monthly)} a month here{b.beds ? `, with ${b.beds}+ bedrooms` : ''}. <button type="button" className="underline" onClick={() => go(`/zip/${zip}`)}>About this area</button></p>
    <div className="mt-6 flex flex-wrap gap-2">{links.map((l: { name: string; url: string }) => <a key={l.name} href={l.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-semibold hover:bg-raised">{l.name}<ExternalLink size={14} /></a>)}</div>
    {!!st.rentcastKey && <p className="mt-3 text-[13px] text-ink3">{rentcastUsage().left} of {rentcastUsage().limit} free RentCast searches left this month. Results are kept for a day.</p>}
    {!has && <div className="mt-8 rounded-3xl bg-surface p-7 ring-1 ring-line"><h2 className="text-xl font-semibold">Bring listings into HomeScout</h2><p className="mt-2 max-w-[65ch] text-ink2">Zillow and Redfin do not offer the public a listings feed. You have two ways to see homes here, analyzed against your numbers.</p><div className="mt-6 grid gap-6 md:grid-cols-2"><div><h3 className="font-semibold">Clip any listing you are viewing</h3><p className="mt-1 text-sm text-ink2">A bookmark button that sends a Zillow, Redfin or Realtor.com page here, photos included. Free, no account.</p><Btn className="mt-4" onClick={() => go('/sources')}>Set up the clipper</Btn></div><div><h3 className="font-semibold">Connect a live listings feed</h3><p className="mt-1 text-sm text-ink2">RentCast has a free tier of 50 searches a month. Add a Realtor.com data key for photos.</p><Btn kind="ghost" className="mt-4" onClick={() => go('/sources')}>Add a key</Btn></div></div></div>}
    {res?.error && <p role="alert" className="mt-6 rounded-2xl bg-surface p-4 text-sm text-down ring-1 ring-line">{res.error}</p>}
    {busy && <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{[1, 2, 3].map(i => <Skel key={i} className="h-80" />)}</div>}
    {!busy && has && !all.length && !res?.error && <p className="mt-10 text-ink2">Nothing for sale matches right now. Try a nearby ZIP, fewer bedrooms, or a higher monthly target.</p>}
    {all.length > 0 && <><div className="mt-8"><Seg label="Sort homes" value={sort} onChange={setSort} options={[{ v: 'new', l: 'Newest' }, { v: 'price', l: 'Lowest price' }, { v: 'ppsf', l: 'Lowest $ / sq ft' }]} /></div><div className="mt-4 grid gap-6 lg:grid-cols-[1.4fr_1fr]"><div className="grid gap-5 sm:grid-cols-2">{all.map(l => <HomeCard key={l.id} l={l} core={core} />)}</div><div className={cx('h-[70dvh] overflow-hidden rounded-3xl ring-1 ring-line lg:sticky lg:top-24')}><Suspense fallback={<Skel className="h-full" />}><ZipMap className="h-full w-full" points={[]} center={[z.lng, z.lat]} zoom={12} outline={zip} listings={all} onSelectListing={id => go(`/home/${encodeURIComponent(id)}`)} /></Suspense></div></div></>}</main>
}
