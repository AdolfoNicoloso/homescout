import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, Heart, Scale } from 'lucide-react'
import { cx, spct } from '../lib/format'
import { useStore } from '../lib/store'

export const go = (h: string) => { location.hash = h }
export function useHash() { const [h, s] = useState(location.hash.slice(1) || '/'); useEffect(() => { const f = () => { s(location.hash.slice(1) || '/'); window.scrollTo(0, 0) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, []); return h }

export function Btn({ kind = 'primary', className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary'|'ghost'|'quiet' }) {
  return <button type="button" {...p} className={cx('inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 text-[15px] font-semibold transition disabled:opacity-40',
    kind === 'primary' && 'bg-accent text-onaccent hover:brightness-110', kind === 'ghost' && 'border border-line text-ink hover:bg-raised', kind === 'quiet' && 'px-3 text-ink2 hover:text-ink', className)} />
}
export function Chip({ on, children, ...p }: { on?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" aria-pressed={!!on} {...p} className={cx('min-h-10 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition disabled:opacity-40', on ? 'border-accent bg-accent text-onaccent' : 'border-line text-ink hover:bg-raised', p.className)}>{children}</button>
}
export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { v: T; l: string }[]; label: string }) {
  return <div role="group" aria-label={label} className="no-bar flex max-w-full gap-1 overflow-x-auto">{options.map(o => <button key={o.v} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)} className={cx('min-h-10 whitespace-nowrap rounded-full px-3.5 text-sm font-semibold transition', value === o.v ? 'bg-raised text-ink' : 'text-ink3 hover:text-ink')}>{o.l}</button>)}</div>
}
export function Section({ title, note, children, id, aside }: { title: string; note?: ReactNode; children: ReactNode; id?: string; aside?: ReactNode }) {
  return <section id={id} className="scroll-mt-24 border-t border-line py-8"><div className="mb-5 flex flex-wrap items-end justify-between gap-3"><h2 className="text-[22px] font-semibold tracking-tight">{title}</h2>{aside}</div>{children}{note && <p className="mt-4 max-w-[70ch] text-[13px] leading-relaxed text-ink3">{note}</p>}</section>
}
export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'up'|'down' }) {
  return <div className="min-w-0"><div className="text-[13px] text-ink3">{label}</div><div className={cx('mt-0.5 text-lg font-semibold', tone === 'up' && 'text-up', tone === 'down' && 'text-down')}>{value}</div>{sub && <div className="mt-0.5 text-[13px] text-ink3">{sub}</div>}</div>
}
export const Delta = ({ v, d = 1, suffix = '' }: { v: number|null|undefined; d?: number; suffix?: string }) => <span className={cx('num font-medium', v == null ? 'text-ink3' : v >= 0 ? 'text-up' : 'text-down')}>{spct(v, d)}{v != null && suffix}</span>
export const Skel = ({ className }: { className?: string }) => <div aria-hidden className={cx('animate-pulse rounded-xl bg-raised', className)} />

/** Text-editable number that formats while idle. */
export function NumField({ label, value, onChange, prefix, suffix, step = 1, min = 0, max = 1e9, hint, placeholder, big }: { label: string; value: number|null; onChange: (n: number|null) => void; prefix?: string; suffix?: string; step?: number; min?: number; max?: number; hint?: ReactNode; placeholder?: string; big?: boolean }) {
  const [t, setT] = useState<string|null>(null)
  const show = t ?? (value == null ? '' : value.toLocaleString('en-US', { maximumFractionDigits: 3 }))
  return <label className="block"><span className="text-sm text-ink2">{label}</span>
    <span className={cx('mt-1.5 flex items-center gap-1 rounded-xl bg-raised px-4 focus-within:outline-2 focus-within:outline-accent', big ? 'h-16 text-3xl font-semibold' : 'h-12 text-base')}>
      {prefix && <span className="text-ink3">{prefix}</span>}
      <input inputMode="decimal" className="num w-full min-w-0 bg-transparent outline-none" value={show} placeholder={placeholder} onFocus={e => { setT(value == null ? '' : String(value)); const el = e.currentTarget; requestAnimationFrame(() => el.select()) }}
        onChange={e => { const s = e.target.value.replace(/[^\d.]/g, ''); setT(s); if (s === '') onChange(null); else { const n = parseFloat(s); if (isFinite(n)) onChange(Math.min(max, Math.max(min, n))) } }} onBlur={() => setT(null)}
        onKeyDown={e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const n = Math.min(max, Math.max(min, (value ?? 0) + (e.key === 'ArrowUp' ? step : -step))); onChange(n); setT(String(n)) } }} />
      {suffix && <span className="whitespace-nowrap text-ink3">{suffix}</span>}</span>
    {hint && <span className="mt-1.5 block text-[13px] leading-snug text-ink3">{hint}</span>}</label>
}
export function Slider({ label, value, onChange, min, max, step, format }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; step: number; format: (n: number) => string }) {
  return <label className="block"><span className="flex justify-between text-sm"><span className="text-ink2">{label}</span><span className="num font-semibold">{format(value)}</span></span><input type="range" min={min} max={max} step={step} value={Math.min(max, Math.max(min, value))} onChange={e => onChange(+e.target.value)} /></label>
}
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close() }, [open])
  return <dialog ref={ref} onClose={onClose} onClick={e => { if (e.target === ref.current) onClose() }} aria-label={title} className="m-0 ml-auto h-dvh max-h-none w-full max-w-md bg-surface p-0 text-ink backdrop:bg-black/60">
    {open && <div className="p-6"><div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-semibold">{title}</h2><button type="button" aria-label="Close" onClick={onClose} className="grid size-11 place-items-center rounded-full hover:bg-raised"><X size={20} /></button></div>{children}</div>}</dialog>
}
export function SaveZip({ zip, compact }: { zip: string; compact?: boolean }) {
  const on = useStore(s => s.savedZips.includes(zip)), t = useStore(s => s.toggleZip), c = useStore(s => s.compare.includes(zip)), tc = useStore(s => s.toggleCompare)
  const cls = 'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-line px-3 text-sm font-semibold hover:bg-raised'
  return <span className="flex gap-2"><button type="button" className={cls} aria-pressed={on} aria-label={on ? `Remove ${zip} from saved` : `Save ${zip}`} onClick={() => t(zip)}><Heart size={18} className={on ? 'fill-accent text-accent' : ''} />{!compact && (on ? 'Saved' : 'Save')}</button><button type="button" className={cls} aria-pressed={c} aria-label={c ? `Remove ${zip} from compare` : `Compare ${zip}`} onClick={() => tc(zip)}><Scale size={18} className={c ? 'text-accent' : ''} />{!compact && (c ? 'Comparing' : 'Compare')}</button></span>
}
export function Photo({ src, alt, className, eager }: { src: string|null|undefined; alt: string; className?: string; eager?: boolean }) {
  const [bad, setBad] = useState(false); useEffect(() => setBad(false), [src])
  return src && !bad ? <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} referrerPolicy="no-referrer" onError={() => setBad(true)} className={cx('bg-raised object-cover', className)} /> : <div role="img" aria-label={`${alt}: no photo available`} className={cx('grid place-items-center bg-raised text-[13px] text-ink3', className)}>No photo available</div>
}
