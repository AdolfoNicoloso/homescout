import { useMemo, useState } from 'react'
import type { Core } from '../lib/data'
import { useStore, stash, unstash } from '../lib/store'
import type { Listing } from '../lib/types'
import { parseAddress, parseLink, refresh, splitPaste, toListing } from '../live/link'
import { geocodeAddress, type Geocoded } from '../live/geocode'
import { mergeListings, rentcastByAddress } from '../live/listings'
import { usd } from '../lib/format'
import { Btn, go } from '../components/ui'
import { WantsEditor } from '../components/Review'

export default function ReviewView({ core, initial, onMoney }: { core: Core; initial: string; onMoney: () => void }) {
  const [t, setT] = useState(initial), [addr, setAddr] = useState(''), [ask, setAsk] = useState(''), [busy, setBusy] = useState('')
  const b = useStore(s => s.brief), key = useStore(s => s.settings.rentcastKey), saved = useStore(s => s.savedHomes)
  const cities = useMemo(() => { const m = new Map<string, Set<string>>(); for (const z of core.zips) { let s = m.get(z.state); if (!s) m.set(z.state, s = new Set()); s.add(z.city) } return (st: string) => m.get(st) ?? [] }, [core])
  const run = async () => {
    const { link, text } = splitPaste(t), info = link ? parseLink(link, cities) : null
    const a = (addr.trim() && parseAddress(addr)) || (info?.address ? info : null) || parseAddress(text)
    if (!a) { setAsk(addr.trim() ? 'Include the street number, city and state, like 12 Oak St, Waukesha, WI.' : info ? `That ${info.site} link does not contain the address. Type it here and the review will continue.` : 'No listing link or address found. Type the address here.'); return }
    setAsk(''); setBusy('Finding the address')
    const full = `${a.address}, ${[a.city, a.state].filter(Boolean).join(', ')} ${a.zip}`.trim()
    let g: Geocoded | null = null
    try { g = await geocodeAddress(full) } catch { /* the review still works from the ZIP */ }
    const zip = a.zip || g?.zip || ''
    if (!zip) { setBusy(''); setAddr(full); setAsk('The ZIP code could not be found. Add it to the end of the address.'); return }
    let l: Listing = toListing({ address: a.address, city: a.city || core.byZip.get(zip)?.city || '', state: a.state, zip }, info?.url ?? null, text.length > 40 ? text : '', g)
    const old = saved.find(h => h.id === l.id) ?? unstash(l.id) // a clipped or earlier copy may know more
    if (key && l.price == null && old?.price == null) { setBusy('Checking RentCast'); const r = await rentcastByAddress(key, `${full}`.includes(zip) ? full : `${full} ${zip}`); if (r.data) l = { ...mergeListings([l], [{ ...r.data, address: l.address, city: l.city, zip: l.zip }])[0], id: l.id } }
    l = refresh(old, l)
    stash([l]); useStore.getState().updateHome(l); go(`/home/${encodeURIComponent(l.id)}`)
  }
  return <main className="mx-auto max-w-3xl px-5 pb-24 pt-12">
    <h1 className="text-[clamp(2.2rem,5.5vw,3.6rem)] font-semibold leading-[1.05] tracking-[-.03em] text-balance">Is this one worth it?</h1>
    <p className="mt-4 max-w-[58ch] text-lg text-ink2">Paste a link from Zillow, Redfin, Realtor.com, Homes.com or Trulia. You get a verdict against your money, must-haves and dealbreakers.</p>
    <form className="mt-8" onSubmit={e => { e.preventDefault(); if (!busy) run() }}>
      <label className="block text-sm text-ink2">Listing link<textarea autoFocus rows={3} value={t} onChange={e => { setT(e.target.value); setAsk('') }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!busy) run() } }} placeholder="https://www.zillow.com/homedetails/…" className="mt-1.5 w-full rounded-2xl bg-raised p-5 text-lg text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent" /></label>
      {ask && <div className="mt-4"><p role="alert" className="text-sm text-warn">{ask}</p><label className="mt-2 block text-sm text-ink2">Address<input value={addr} onChange={e => setAddr(e.target.value)} placeholder="12 Oak St, Waukesha, WI 53186" className="mt-1.5 h-12 w-full rounded-xl bg-raised px-4 text-base text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent" /></label></div>}
      <div className="mt-4 flex flex-wrap items-center gap-4"><Btn type="submit" className="px-8" disabled={!!busy || !(t.trim() || addr.trim())}>{busy ? `${busy}…` : 'Review this home'}</Btn><button type="button" onClick={onMoney} className="min-h-11 text-sm text-ink2 underline underline-offset-4 hover:text-ink">Using {usd(b.money.monthly)} a month, {b.money.downMode === 'cash' ? usd(b.money.downCash) : `${b.money.downPct}%`} down</button></div>
      <p className="mt-5 max-w-[62ch] text-[13px] leading-relaxed text-ink3">Listing sites do not let other websites read their pages, so a link alone gives the address. For the price and features, also paste the listing’s copied text here, use the clipper from the Data page, or type the price on the next screen.{key ? ' With your RentCast key, the price is looked up too, using one search.' : ''}</p>
    </form>
    <section className="mt-10 border-t border-line pt-8"><h2 className="text-[22px] font-semibold tracking-tight">Features you want</h2><div className="mt-3"><WantsEditor /></div><p className="mt-5 text-sm text-ink3">Bedrooms, bathrooms, size, home type and dealbreakers come from your answers. <a className="underline underline-offset-4 hover:text-ink" href="#/">Change them</a></p></section></main>
}
