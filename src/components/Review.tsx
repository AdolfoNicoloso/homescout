import { useState } from 'react'
import { Check as Yes, CircleHelp, ExternalLink, Info, Plus, TriangleAlert, X } from 'lucide-react'
import type { Listing, PropertyType } from '../lib/types'
import { useStore } from '../lib/store'
import { FEATURES, featureLabel, type Check, type Review, type Status } from '../lib/review'
import { parseDetails, ownText } from '../live/link'
import { cx, usd } from '../lib/format'
import { Btn, Chip, NumField } from './ui'

/** Tap once for nice to have, twice for must have, three times to clear. */
export function WantsEditor() {
  const wants = useStore(s => s.wants), want = useStore(s => s.want), [t, setT] = useState('')
  const next = (k: string) => want(k, !wants[k] ? 'nice' : wants[k] === 'nice' ? 'must' : null)
  const add = () => { const k = t.trim().toLowerCase().slice(0, 40); if (k) want(k, wants[k] ?? 'nice'); setT('') }
  const keys = [...Object.keys(FEATURES), ...Object.keys(wants).filter(k => !FEATURES[k])]
  return <div><p className="text-sm text-ink2">Tap once for nice to have, twice for must have, a third time to clear.</p>
    <div className="mt-4 flex flex-wrap gap-2">{keys.map(k => <button key={k} type="button" onClick={() => next(k)} aria-label={`${featureLabel(k)}: ${wants[k] === 'must' ? 'must have' : wants[k] === 'nice' ? 'nice to have' : 'not needed'}`} className={cx('inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium transition', wants[k] === 'must' ? 'border-accent bg-accent text-onaccent' : wants[k] === 'nice' ? 'border-accent text-ink' : 'border-line text-ink2 hover:bg-raised')}><span className="first-letter:uppercase">{featureLabel(k)}</span>{wants[k] && <span className="text-[12px] font-semibold">{wants[k] === 'must' ? 'Must' : 'Nice'}</span>}</button>)}</div>
    <form className="mt-4 flex max-w-sm gap-2" onSubmit={e => { e.preventDefault(); add() }}><input aria-label="Add your own feature" value={t} onChange={e => setT(e.target.value)} placeholder="Something else, like walk-in closet" className="h-11 w-full min-w-0 rounded-xl bg-raised px-4 text-sm outline-none focus-visible:outline-2 focus-visible:outline-accent" /><Btn type="submit" kind="ghost" disabled={!t.trim()}><Plus size={16} />Add</Btn></form></div>
}

const TYPES: PropertyType[] = ['Single Family', 'Condo', 'Townhouse', 'Multi-Family', 'Manufactured', 'Land']
export function DetailsForm({ l, onChange }: { l: Listing; onChange: (l: Listing) => void }) {
  const [t, setT] = useState(''), [msg, setMsg] = useState('')
  const f = (k: 'price' | 'beds' | 'baths' | 'sqft' | 'yearBuilt' | 'hoa') => ({ value: l[k], onChange: (n: number | null) => onChange({ ...l, [k]: n }) })
  const read = (raw: string) => {
    const found = Object.entries(parseDetails(raw)).filter(([, v]) => v !== null), house = /^\d+/.exec(l.address)?.[0]
    if (!found.length) { setT(raw.slice(0, 2000)); return setMsg('No price or details found in that text. Copy the whole listing page, or fill in what you know below.') }
    onChange({ ...l, ...Object.fromEntries(found), text: ownText(raw).slice(0, 8000) }); setT('')
    setMsg(`Read ${found.length} detail${found.length > 1 ? 's' : ''}. Check them against the listing.${house && !new RegExp(`\\b${house}\\b`).test(raw) ? ` That text never mentions ${l.address}, so make sure it is the same home.` : ''}`)
  }
  const clip = async () => { try { const c = await navigator.clipboard.readText(); if (c.trim()) read(c); else setMsg('Your clipboard is empty. Copy the listing page first.') } catch { setMsg('Your browser blocked clipboard access. Paste into the box instead.') } }
  return <div className="space-y-6"><div><h3 className="font-semibold">Fill it in from the listing</h3>
    <ol className="mt-3 space-y-3 text-sm"><li className="flex flex-wrap items-center gap-x-3 gap-y-2"><span className="text-ink3">1</span>{l.url ? <a href={l.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 font-semibold hover:bg-raised">Open the listing<ExternalLink size={14} /></a> : 'Open the listing'}</li>
      <li className="flex gap-3"><span className="text-ink3">2</span><span>Select everything on that page and copy it. On Mac, press Command A, then Command C.</span></li><li className="flex flex-wrap items-center gap-x-3 gap-y-2"><span className="text-ink3">3</span><Btn onClick={clip}>Paste what I copied</Btn></li></ol>
    <label className="mt-4 block text-sm text-ink2">Or paste it here<textarea value={t} onChange={e => setT(e.target.value)} onPaste={e => { const c = e.clipboardData.getData('text'); if (c.trim()) { e.preventDefault(); read(c) } }} rows={2} className="mt-1.5 w-full rounded-xl bg-raised p-4 text-[15px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent" /></label>
    <div className="mt-2 flex flex-wrap items-center gap-3">{t.trim() && <Btn kind="ghost" onClick={() => read(t)}>Read this text</Btn>}<span role="status" className="text-sm text-ink">{msg}</span></div>
    <p className="mt-2 text-[13px] text-ink3">Reviewing several homes? The <a className="underline underline-offset-4 hover:text-ink" href="#/sources">clipper bookmark</a> sends a listing here in one click.</p></div>
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3"><NumField label="Asking price" prefix="$" step={5000} {...f('price')} /><NumField label="HOA per month" prefix="$" step={10} placeholder="Unknown" {...f('hoa')} /><NumField label="Living area" suffix="sq ft" step={50} {...f('sqft')} /><NumField label="Bedrooms" max={50} {...f('beds')} /><NumField label="Bathrooms" step={.5} max={50} {...f('baths')} /><label className="block"><span className="text-sm text-ink2">Year built</span><input inputMode="numeric" value={l.yearBuilt ?? ''} onChange={e => onChange({ ...l, yearBuilt: parseInt(e.target.value.replace(/\D/g, '').slice(0, 4)) || null })} className="num mt-1.5 h-12 w-full rounded-xl bg-raised px-4 outline-none focus-visible:outline-2 focus-visible:outline-accent" /></label></div>
    <div className="flex flex-wrap gap-2">{TYPES.map(x => <Chip key={x} on={l.type === x} onClick={() => onChange({ ...l, type: l.type === x ? null : x })}>{x}</Chip>)}</div></div>
}

const ICON: Record<Status, [typeof Yes, string, string]> = { pass: [Yes, 'text-up', 'Good'], warn: [TriangleAlert, 'text-warn', 'Watch'], fail: [X, 'text-down', 'Problem'], unknown: [CircleHelp, 'text-ink2', 'Unknown'], info: [Info, 'text-ink3', 'Note'] }
function Row({ c, id }: { c: Check; id: string }) {
  const [Ic, tone, word] = ICON[c.status], answer = useStore(s => s.answer), v = useStore(s => c.feature ? s.answers[id]?.[c.feature] : undefined)
  return <li className="flex gap-3 py-3"><Ic size={18} aria-label={word} className={cx('mt-0.5 shrink-0', tone)} /><div className="min-w-0 flex-1"><div className="font-medium first-letter:uppercase">{c.label}</div><div className="text-sm text-ink2">{c.detail}</div></div>
    {c.feature && (c.status === 'unknown' || v != null) && <div className="flex shrink-0 items-start gap-1" role="group" aria-label={`Does it have ${c.label}?`}>{([[true, 'Yes'], [false, 'No']] as const).map(([a, t]) => <button key={t} type="button" aria-pressed={v === a} onClick={() => answer(id, c.feature!, v === a ? null : a)} className={cx('min-h-11 rounded-full px-3.5 text-sm font-semibold', v === a ? 'bg-accent text-onaccent' : 'bg-raised text-ink')}>{t}</button>)}</div>}</li>
}
export function ReviewCard({ r, l, price, onChange }: { r: Review; l: Listing; price: number | null; onChange: (l: Listing) => void }) {
  const [edit, setEdit] = useState(l.price == null), [w, setW] = useState(false), n = useStore(s => Object.keys(s.wants).length)
  const groups = [...new Set(r.checks.map(c => c.group))], count = (s: Status) => r.checks.filter(c => c.status === s).length
  return <section aria-label="Review" className="mt-8 rounded-3xl bg-surface p-6 ring-1 ring-line sm:p-8">
    <div aria-live="polite"><h2 className={cx('text-[clamp(1.8rem,4vw,2.6rem)] font-semibold leading-tight tracking-[-.025em] text-balance', r.tone === 'up' && 'text-up', r.tone === 'down' && 'text-down')}>{r.title}</h2><p className="mt-2 max-w-[60ch] text-ink2">{r.why}</p>
      <p className="mt-3 text-sm text-ink3">{count('pass')} good, {count('warn')} to watch, {count('fail')} {count('fail') === 1 ? 'problem' : 'problems'}, {count('unknown')} unknown{price && l.price && price !== l.price ? `. Reviewed at your offer of ${usd(price)}` : ''}</p></div>
    <div className="mt-5 flex flex-wrap gap-2"><Btn kind="ghost" aria-expanded={edit} onClick={() => setEdit(!edit)}>{edit ? 'Hide details' : 'Edit details'}</Btn><Btn kind="ghost" aria-expanded={w} onClick={() => setW(!w)}>{n ? `My features (${n})` : 'Add features I want'}</Btn></div>
    {edit && <div className="mt-6 border-t border-line pt-6"><DetailsForm l={l} onChange={onChange} /></div>}
    {w && <div className="mt-6 border-t border-line pt-6"><WantsEditor /></div>}
    <div className="mt-6 grid gap-x-10 gap-y-6 border-t border-line pt-6 md:grid-cols-2">{groups.map(g => <div key={g}><h3 className="text-sm font-semibold text-ink3">{g}</h3><ul className="divide-y divide-line">{r.checks.filter(c => c.group === g).map(c => <Row key={c.label} c={c} id={l.id} />)}</ul></div>)}
      {r.asks.length > 0 && <div><h3 className="text-sm font-semibold text-ink3">Ask the agent</h3><ul className="mt-3 list-disc space-y-2 pl-5 text-sm">{r.asks.map(a => <li key={a}>{a}</li>)}</ul></div>}</div>
    <p className="mt-6 text-[13px] leading-relaxed text-ink3">Checked against your numbers, home type, size, features and dealbreakers. It cannot see condition, so get an inspection.</p></section>
}
