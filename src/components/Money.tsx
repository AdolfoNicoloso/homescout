import { Plus, Trash2 } from 'lucide-react'
import type { Zip } from '../lib/types'
import { useStore } from '../lib/store'
import { maxPrice, payment, resolveRate, sensitivity } from '../lib/finance'
import { StackBar } from '../charts'
import { Btn, Chip, NumField, Slider } from './ui'
import { pct, usd, usdK } from '../lib/format'

type P = { live: number|null; rateDate?: string|null; zip?: Zip|null; usTax?: number|null }
const ctx = (zip?: Zip|null, usTax?: number|null) => zip ?? { taxRate: usTax ?? null }

/** The buyer's inputs: cash down and an all-in monthly target. Used in the questions, the header sheet, and on every place and home. */
export function MoneyInputs({ live, rateDate, zip, usTax, simple }: P & { simple?: boolean }) {
  const m = useStore(s => s.brief.money), set = useStore(s => s.setMoney)
  return <div className="space-y-6">
    <div>
      <div className="mb-2 flex items-center justify-between"><span className="text-sm text-ink2">Down payment</span><span className="flex gap-1"><Chip on={m.downMode === 'cash'} onClick={() => set({ downMode: 'cash' })}>$ amount</Chip><Chip on={m.downMode === 'pct'} onClick={() => set({ downMode: 'pct' })}>% of price</Chip></span></div>
      {m.downMode === 'cash' ? <><NumField big label="Cash I can put down" prefix="$" step={5000} value={m.downCash} onChange={v => set({ downCash: v ?? 0 })} /><Slider label="Adjust" min={0} max={500000} step={5000} value={m.downCash} onChange={v => set({ downCash: v })} format={usd} /></>
        : <Slider label="Share of the price" min={0} max={100} step={1} value={m.downPct} onChange={v => set({ downPct: v })} format={v => `${v}%`} />}
    </div>
    <div><NumField big label="Ideal monthly payment, everything included" prefix="$" step={50} value={m.monthly} onChange={v => set({ monthly: v ?? 0 })} hint="Mortgage, property tax, insurance, HOA and anything you add below." /><Slider label="Adjust" min={500} max={15000} step={50} value={m.monthly} onChange={v => set({ monthly: v })} format={usd} /></div>
    <details open={!simple} className="group"><summary className="cursor-pointer py-2 text-sm font-semibold text-up">Taxes, HOA, insurance, rate and other costs</summary>
      <div className="mt-3 grid grid-cols-2 gap-4">
        <NumField label="HOA" prefix="$" suffix="/mo" step={25} value={m.hoa} onChange={v => set({ hoa: v ?? 0 })} />
        <NumField label="Insurance" suffix="% / yr" step={0.1} max={10} value={m.insuranceRate} onChange={v => set({ insuranceRate: v ?? 0 })} hint="Of price. Our assumption, get a quote." />
        <NumField label="Property tax" suffix="% / yr" step={0.1} max={10} value={m.taxRate} placeholder={zip?.taxRate != null ? zip.taxRate.toFixed(2) : 'Local'} onChange={v => set({ taxRate: v })} hint={zip ? `Census rate for ${zip.zip}: ${pct(zip.taxRate, 2)}. New owners can owe more.` : 'Blank uses each ZIP’s Census rate. New owners can owe more after a reassessment.'} />
        <NumField label="Mortgage rate" suffix="%" step={0.125} max={25} value={m.rate} placeholder={live?.toFixed(2)} onChange={v => set({ rate: v })} hint={live ? `Blank uses the latest ${live.toFixed(2)}% weekly average${rateDate ? ` (${rateDate})` : ''}.` : 'Current rate unavailable.'} />
        <NumField label="Price limit" prefix="$" step={10000} value={m.maxPrice} placeholder="None" onChange={v => set({ maxPrice: v || null })} />
        <NumField label="Household income" prefix="$" suffix="/yr" step={5000} value={m.income} placeholder="Optional" onChange={v => set({ income: v || null })} />
      </div>
      <div className="mt-4 flex items-center gap-2 text-sm text-ink2">Loan term {([15, 20, 30] as const).map(t => <Chip key={t} on={m.term === t} onClick={() => set({ term: t })}>{t} yr</Chip>)}</div>
      <div className="mt-5 space-y-2"><div className="text-sm text-ink2">Other monthly amounts to include</div>
        {m.other.map((o, i) => <div key={i} className="flex items-center gap-2"><input aria-label="Cost name" value={o.label} onChange={e => set({ other: m.other.map((x, j) => j === i ? { ...x, label: e.target.value.slice(0, 40) } : x) })} className="h-12 min-w-0 flex-1 rounded-xl bg-raised px-4" /><input aria-label={`${o.label} per month`} inputMode="decimal" value={o.amount || ''} placeholder="$ / mo" onChange={e => set({ other: m.other.map((x, j) => j === i ? { ...x, amount: Math.min(1e6, parseFloat(e.target.value.replace(/[^\d.]/g, '')) || 0) } : x) })} className="num h-12 w-28 rounded-xl bg-raised px-4" /><button type="button" aria-label={`Remove ${o.label}`} className="grid size-11 place-items-center rounded-full hover:bg-raised" onClick={() => set({ other: m.other.filter((_, j) => j !== i) })}><Trash2 size={16} /></button></div>)}
        <Btn kind="ghost" onClick={() => set({ other: [...m.other, { label: ['Utilities', 'Maintenance', 'Flood insurance', 'Parking'][m.other.length] ?? 'Other', amount: 0 }] })}><Plus size={16} />Add a cost</Btn></div>
    </details>
  </div>
}

export function CeilingSummary({ live, zip, usTax }: P) {
  const m = useStore(s => s.brief.money), z = ctx(zip, usTax), cap = maxPrice(m, z, live), p = payment(m, cap, z, live)
  return <div aria-live="polite"><div className="text-sm text-ink2">You can shop up to</div><div className="text-5xl font-semibold tracking-tight">{usd(Math.floor(cap / 1000) * 1000)}</div>
    {cap > 0 ? <><p className="mt-2 text-sm text-ink2">{usd(p.down)} down and {usd(p.total)} a month at {pct(p.rate, 2)}, using {zip ? `${zip.zip}’s` : 'a typical US'} {pct(p.taxRate, 2)} property tax. Bring about {usdK(p.cashToClose)} to closing.</p><div className="mt-5"><PayBar price={cap} live={live} zip={zip} usTax={usTax} /></div>
      {m.income ? <p className="mt-4 text-sm text-ink2">That is <b className="text-ink">{pct(p.total * 1200 / m.income, 0)}</b> of your gross monthly income. Lenders usually look for 28% or less on housing.</p> : null}</>
      : <p className="mt-2 text-sm text-down">Your fixed costs already use the whole monthly amount. Raise the monthly target or lower HOA and other costs.</p>}</div>
}
export function PayBar({ price, live, zip, usTax, hoa }: P & { price: number; hoa?: number|null }) {
  const m0 = useStore(s => s.brief.money), m = hoa != null ? { ...m0, hoa } : m0, p = payment(m, price, ctx(zip, usTax), live)
  return <StackBar format={n => usd(n)} parts={[{ label: 'Principal and interest', value: p.pi }, { label: 'Property tax', value: p.tax }, { label: 'Insurance', value: p.insurance }, { label: 'HOA', value: p.hoa }, { label: 'Mortgage insurance', value: p.pmi }, { label: 'Other', value: p.other }].filter(x => x.value > 0)} />
}

/** Robinhood-style order ticket. */
export function Ticket({ price, live, rateDate, zip, hoa, onEdit, usTax }: P & { price: number; hoa?: number|null; onEdit: () => void }) {
  const m0 = useStore(s => s.brief.money), m = hoa != null ? { ...m0, hoa } : m0, z = ctx(zip, usTax), p = payment(m, price, z, live), cap = maxPrice(m, z, live), diff = p.total - m.monthly
  return <div className="rounded-2xl bg-surface p-5 ring-1 ring-line"><div className="text-sm text-ink2">All-in monthly at {usdK(price)}</div><div className="mt-1 text-4xl font-semibold tracking-tight">{usd(p.total)}</div>
    <div className={`mt-1 text-sm font-semibold ${diff <= 0 ? 'text-up' : 'text-down'}`}>{Math.abs(diff) < 1 ? 'Right on your target' : `${usd(Math.abs(diff))} ${diff < 0 ? 'under' : 'over'} your ${usd(m.monthly)} target`}</div>
    <div className="mt-5"><PayBar price={price} live={live} zip={zip} hoa={hoa} usTax={usTax} /></div>
    <dl className="mt-5 space-y-2.5 border-t border-line pt-4 text-sm">{[['Down payment', `${usd(p.down)} (${pct(price ? p.down / price * 100 : 0, 0)})`], ['Loan', usd(p.loan)], ['Rate', `${pct(resolveRate(m, live), 2)}${m.rate == null && rateDate ? ' weekly average' : ''}`], ['Cash to close, est.', usd(p.cashToClose)], ['Your ceiling here', usd(Math.floor(cap / 1000) * 1000)]].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-ink2">{k}</dt><dd className="num font-medium">{v}</dd></div>)}</dl>
    {p.taxAssumed && <p className="mt-3 text-[13px] text-warn">No Census tax rate here, so 1% is assumed.</p>}
    {p.rateAssumed && <p className="mt-3 text-[13px] text-warn">The current mortgage rate is unavailable, so 6.5% is assumed. Enter your own to be exact.</p>}
    <Btn className="mt-5 w-full" onClick={onEdit}>Change my numbers</Btn></div>
}
export function RateSensitivity({ live, zip }: P) {
  const m = useStore(s => s.brief.money), base = resolveRate(m, live)
  return <div className="grid grid-cols-5 gap-2 text-center">{sensitivity(m, zip ?? { taxRate: null }, live).map((x: { offset: number; maxPrice: number }) => <div key={x.offset} className={`rounded-xl py-3 ${x.offset === 0 ? 'bg-raised' : ''}`}><div className="num text-[13px] text-ink3">{(base + x.offset).toFixed(2)}%</div><div className="mt-1 text-sm font-semibold">{usdK(x.maxPrice)}</div></div>)}</div>
}
