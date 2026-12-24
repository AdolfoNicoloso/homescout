import { animate } from 'motion'
import { useEffect, useRef, useState } from 'react'
import type { Series } from '../lib/types'
import { NoData, Tip, clamp, color, linePath, ok, reducedMotion, show, textW, useWidth, type Fmt } from './util'

export interface SparklineProps { data: Series; width?: number; height?: number; tone?: 'auto' | 'neutral' }
export function Sparkline({ data, width = 96, height = 28, tone = 'auto' }: SparklineProps) {
  const v = (data?.v ?? []).map(n => (ok(n) ? n : null)), known = v.filter(n => n != null)
  if (!known.length) return <span role="img" aria-label="Trend: no data" className="inline-flex items-center justify-center whitespace-nowrap text-[11px] text-ink3" style={{ width, height }}>No data</span>
  const lo = Math.min(...known), hi = Math.max(...known), up = known[known.length - 1] - known[0]
  const pct = known[0] ? (up / Math.abs(known[0])) * 100 : null
  const d = linePath(v.map((n, i) => n == null ? null : [2 + (v.length > 1 ? i / (v.length - 1) : 0.5) * (width - 4), hi === lo ? height / 2 : 2 + (1 - (n - lo) / (hi - lo)) * (height - 4)]))
  return (
    <svg width={width} height={height} role="img" className="inline-block shrink-0 align-middle" aria-label={`Trend: ${up > 0 ? 'up' : up < 0 ? 'down' : 'flat'}${pct != null && up ? ` ${Math.abs(pct).toFixed(0)}%` : ''}`}>
      <path d={d} fill="none" stroke={tone === 'neutral' ? 'var(--ink3)' : up < 0 ? 'var(--down)' : 'var(--up)'} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export interface ScoreRingProps { score: number; size?: number; label?: string }
export function ScoreRing({ score, size = 64, label }: ScoreRingProps) {
  const has = ok(score), s = has ? clamp(score, 0, 100) : 0
  const w = Math.max(3, Math.round(size * 0.08)), r = (size - w) / 2, C = 2 * Math.PI * r
  const arc = useRef<SVGCircleElement>(null), from = useRef(0)
  useEffect(() => {
    const set = (v: number) => { from.current = v; arc.current?.setAttribute('stroke-dashoffset', String(C * (1 - v / 100))) }
    if (reducedMotion() || document.hidden) { set(s); return }
    const c = animate(from.current, s, { duration: 0.8, ease: [0.2, 0.8, 0.2, 1], onUpdate: set })
    return () => c.stop()
  }, [s, C])
  return (
    <span role="img" aria-label={`${label ?? 'Score'}: ${has ? `${Math.round(s)} out of 100` : 'no data'}`} className="inline-flex flex-col items-center gap-1">
      <svg width={size} height={size} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={w} stroke={has ? 'color-mix(in srgb, var(--s1) 22%, transparent)' : 'var(--line)'} />
        {s > 0 && <circle ref={arc} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={w} stroke="var(--s1)" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - from.current / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
        <text x="50%" y="50%" dy=".36em" textAnchor="middle" fontWeight={650} fontSize={size * 0.34} fill={has ? 'var(--ink)' : 'var(--ink3)'} letterSpacing="-.02em">{has ? Math.round(s) : '–'}</text>
      </svg>
      {label && <span aria-hidden className="text-[12px] text-ink2">{label}</span>}
    </span>
  )
}

export interface BarListItem { label: string; value: number | null; ref?: number; refLabel?: string; note?: string; good?: 'high' | 'low' | null }
export interface BarListProps { items: BarListItem[]; format: Fmt; max?: number }
export function BarList({ items, format, max }: BarListProps) {
  const nums = items.flatMap(i => [i.value, i.ref]).filter(ok)
  if (!items.some(i => ok(i.value))) return <NoData />
  const lo = Math.min(0, ...nums), hi = max ?? (Math.max(0, ...nums) * 1.04 || 1)
  const P = (v: number) => clamp(((v - lo) / (hi - lo || 1)) * 100, 0, 100), z = P(0)
  return (
    <ul className="m-0 flex list-none flex-col gap-4 p-0">
      {items.map((it, i) => {
        const has = ok(it.value), v = has ? it.value! : 0, p = P(v), ref = ok(it.ref) ? it.ref : null
        const cmp = has && ref != null && it.good ? (v === ref ? 'same' : (v > ref) === (it.good === 'high') ? 'better' : 'worse') : null
        return (
          <li key={i}>
            <div className="flex items-baseline justify-between gap-3 text-[14px]">
              <span className="min-w-0 text-ink2">{it.label}</span>
              <span className={`num shrink-0 font-semibold ${has ? 'text-ink' : 'text-ink3'}`}>{has ? format(v) : 'No data'}</span>
            </div>
            <div aria-hidden className="relative mt-1.5 h-2">
              <div className="absolute inset-y-0 w-full rounded-r" style={{ background: 'var(--raised)' }} />
              {has && v !== 0 && <div className="absolute inset-y-0 transition-[width,left] duration-500" style={{ left: `${Math.min(p, z)}%`, width: `${Math.max(0.6, Math.abs(p - z))}%`, background: 'var(--s1)', borderRadius: v < 0 ? '4px 0 0 4px' : '0 4px 4px 0' }} />}
              {ref != null && <div className="absolute" style={{ left: `calc(${P(ref)}% - 1px)`, top: -3, bottom: -3, width: 2, background: 'var(--ink)', boxShadow: '0 0 0 2px var(--surface)' }} />}
            </div>
            {(ref != null || it.note) && (
              <div className="mt-1.5 text-[12px] text-ink3">
                {ref != null && <>{it.refLabel ?? 'Benchmark'} <span className="num text-ink2">{format(ref)}</span>{cmp && cmp !== 'same' && <span className="text-ink2">, <span aria-hidden style={{ color: cmp === 'better' ? 'var(--up)' : 'var(--down)' }}>●</span> {cmp}</span>}</>}
                {ref != null && it.note && <span aria-hidden> · </span>}{it.note}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export interface StackBarProps { parts: { label: string; value: number }[]; format: Fmt }
export function StackBar({ parts, format }: StackBarProps) {
  const [box, width] = useWidth<HTMLDivElement>()
  const [on, setOn] = useState<number | null>(null)
  // Never invent an eighth colour: the tail folds into one part.
  const list = parts.length > 7 ? [...parts.slice(0, 6), { label: 'Everything else', value: parts.slice(6).reduce((a, p) => a + (ok(p.value) ? p.value : 0), 0) }] : parts
  const amt = (v: number) => (ok(v) && v > 0 ? v : 0)
  const total = list.reduce((a, p) => a + amt(p.value), 0)
  if (!total) return <div ref={box}><NoData height={28} /></div>
  const live = list.map((p, i) => ({ ...p, i, v: amt(p.value) })).filter(p => p.v > 0)
  const room = width - 2 * (live.length - 1)
  let x = 0
  const blocks = live.map(p => { const w = Math.max(2, (p.v / total) * room), b = { ...p, x, w, share: `${Math.round((p.v / total) * 100) || '<1'}%` }; x += w + 2; return b })
  const tip = blocks.find(b => b.i === on)
  return (
    <div>
      <div ref={box} role="group" aria-label={`Breakdown of ${format(total)}`} className="relative flex h-7 w-full gap-0.5">
        {width > 0 && blocks.map(b => (
          <div key={b.i} role="img" tabIndex={0} aria-label={`${b.label}: ${format(b.v)}, ${b.share}`} onPointerEnter={() => setOn(b.i)} onPointerLeave={() => setOn(null)} onFocus={() => setOn(b.i)} onBlur={() => setOn(null)}
            className="flex h-7 items-center transition-opacity" style={{ flex: `${b.v} 1 0`, minWidth: 2, borderRadius: Math.min(4, b.w / 2), background: color(b.i), opacity: on == null || on === b.i ? 1 : 0.55 }}>
            {b.w >= textW(b.share, 12) + 16 && <span aria-hidden className="num pl-2 text-[12px] font-semibold" style={{ color: 'var(--bg)' }}>{b.share}</span>}
          </div>
        ))}
        {tip && <Tip x={tip.x + tip.w / 2} y={34} width={width} title={tip.label} rows={[{ label: `${tip.share} of total`, value: format(tip.v), color: color(tip.i) }]} />}
      </div>
      <ul className="m-0 mt-3 list-none p-0">
        {list.map((p, i) => (
          <li key={i} className="flex items-center gap-2.5 py-1.5 text-[14px]" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color(i) }} />
            <span className={`min-w-0 flex-1 ${on === i ? 'text-ink' : 'text-ink2'}`}>{p.label}</span>
            <span className="num font-medium text-ink">{show(p.value, format)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

