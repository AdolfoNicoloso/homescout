import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefCallback } from 'react'
import type { Series } from '../lib/types'

export type Fmt = (n: number) => string
export const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
export const show = (n: number | null | undefined, f: Fmt) => (ok(n) ? f(n) : '–')
export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))

/** Fixed series order. Slots past four are ink-derived neutrals, spaced so labels in var(--bg) stay >= 4.5:1 in both themes. */
export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)',
  'color-mix(in srgb, var(--ink) 90%, var(--bg))', 'color-mix(in srgb, var(--ink) 72%, var(--bg))', 'color-mix(in srgb, var(--ink) 56%, var(--bg))']
export const color = (i: number) => SERIES[Math.min(i, SERIES.length - 1)]

/** Callback ref, so the observer follows the element when a chart swaps between "No data" and a plot. */
export function useWidth<T extends HTMLElement>(): [RefCallback<T>, number] {
  const [w, setW] = useState(0)
  const ref = useCallback((el: T | null) => {
    if (!el) return
    const read = () => setW(Math.floor(el.clientWidth))
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

export const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Tween an array of numbers toward `target`; jumps when motion is reduced. */
export function useTween(target: number[], ms = 420): number[] {
  const [cur, setCur] = useState(target)
  const live = useRef(target)
  const key = target.join()
  useLayoutEffect(() => {
    const from = live.current
    const same = from.length === target.length && from.every((v, i) => v === target[i])
    if (same) return
    if (from.length !== target.length || reducedMotion() || document.hidden) { live.current = target; setCur(target); return }
    let raf = 0
    const t0 = performance.now()
    const step = (t: number) => {
      const p = clamp((t - t0) / ms, 0, 1), e = 1 - (1 - p) ** 3
      live.current = p === 1 ? target : target.map((v, i) => from[i] + (v - from[i]) * e)
      setCur(live.current)
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms])
  return cur
}

export function ticks(lo: number, hi: number, count = 4): number[] {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw)), r = raw / mag
  const step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag
  const out: number[] = []
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) out.push(Number((k * step).toPrecision(12)))
  return out
}

/** Axis labels: reuse the caller's prefix/suffix, but go compact (450K) once the axis reaches 10,000. */
export function axisFmt(format: Fmt, peak: number): Fmt {
  return v => {
    const s = format(v)
    if (Math.abs(peak) < 10_000) return s
    const m = s.match(/^([^\d]*)([\d.,]+)(.*)$/)
    if (!m || Math.abs(Number(m[2].replace(/,/g, '')) - Math.abs(v)) > 1) return s
    return m[1] + new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(Math.abs(v)) + m[3]
  }
}
export const textW = (s: string, px = 11) => s.length * px * 0.58

/** SVG path that breaks at nulls; an isolated point still shows as a round-cap dot. */
export function linePath(pts: ([number, number] | null)[]): string {
  let d = '', pen = false
  pts.forEach((p, i) => {
    if (!p) { pen = false; return }
    d += `${pen ? 'L' : 'M'}${p[0].toFixed(2)} ${p[1].toFixed(2)}`
    if (!pen && !pts[i + 1]) d += 'h.01'
    pen = true
  })
  return d
}

/* months are absolute: year * 12 + (month - 1) */
export const toMonth = (s: string) => { const [y, m] = s.split('-').map(Number); return y * 12 + ((m || 1) - 1) }
export const isoMonth = (m: number) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthLabel = (m: number) => `${MON[m % 12]} ${Math.floor(m / 12)}`
export interface Pt { m: number; v: number | null }
export function toPoints(s: Series | null | undefined, step: number): Pt[] {
  if (!s?.v?.length || !s.end) return []
  const end = toMonth(s.end)
  if (!ok(end)) return []
  return s.v.map((v, i) => ({ m: end - (s.v.length - 1 - i) * step, v: ok(v) ? v : null }))
}

/** Snap-to-nearest index readout shared by every x-indexed chart: mouse, touch and keyboard. */
export function useScrub(xs: number[]) {
  const [idx, set] = useState<number | null>(null)
  const xr = useRef(xs)
  xr.current = xs
  const at = useCallback((e: PointerEvent<Element>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    let best = -1, d = Infinity
    xr.current.forEach((v, i) => { const q = Math.abs(v - x); if (q < d) { d = q; best = i } })
    if (best >= 0) set(best)
  }, [])
  const clear = useCallback(() => set(null), [])
  const i = idx != null && idx < xs.length ? idx : null
  return {
    i, clear,
    handlers: {
      onPointerMove: at,
      onPointerDown: (e: PointerEvent<Element>) => { if (e.pointerType !== 'mouse') e.currentTarget.setPointerCapture?.(e.pointerId); at(e) },
      onPointerUp: (e: PointerEvent<Element>) => { if (e.pointerType !== 'mouse') clear() },
      onPointerCancel: clear, onPointerLeave: clear, onBlur: clear,
      onFocus: (e: { currentTarget: Element }) => { if (e.currentTarget.matches(':focus-visible')) set(p => p ?? xr.current.length - 1) },
      onKeyDown: (e: KeyboardEvent<Element>) => {
        const n = xr.current.length, c = i ?? n - 1
        const to = ({ ArrowLeft: c - 1, ArrowDown: c - 1, ArrowRight: c + 1, ArrowUp: c + 1, PageDown: c - 4, PageUp: c + 4, Home: 0, End: n - 1 } as Record<string, number>)[e.key]
        if (e.key === 'Escape') clear()
        else if (to != null && n) { e.preventDefault(); set(clamp(to, 0, n - 1)) }
      },
    },
  }
}

export function NoData({ height = 80, label = 'No data' }: { height?: number; label?: string }) {
  return <div role="img" aria-label={label} className="flex items-center justify-center rounded-lg text-[13px] text-ink3" style={{ height, border: '1px solid var(--line)' }}>No data</div>
}

export function Legend({ items, line }: { items: { label: string; color: string; value?: string; dashed?: boolean }[]; line?: boolean }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[12px] text-ink2">
      {items.map((it, i) => (
        <li key={i} className="flex min-w-0 items-center gap-1.5">
          {it.dashed
            ? <span aria-hidden style={{ width: 16, borderTop: `1.5px dashed ${it.color}` }} />
            : <span aria-hidden className="shrink-0" style={{ width: line ? 14 : 10, height: line ? 2 : 10, borderRadius: line ? 1 : 3, background: it.color }} />}
          <span className="truncate">{it.label}</span>
          {it.value != null && <span className="num text-ink">{it.value}</span>}
        </li>
      ))}
    </ul>
  )
}

export function Tip({ x, y = 0, width, title, rows, foot }: { x: number; y?: number; width: number; title: string; rows: { label: string; value: string; color?: string }[]; foot?: ReactNode }) {
  const side = x > width / 2 ? { right: Math.max(0, width - x + 12) } : { left: Math.max(0, x + 12) }
  return (
    <div aria-hidden className="pointer-events-none absolute z-10 rounded-lg px-3 py-2 text-[12px]"
      style={{ ...side, top: y, maxWidth: Math.max(140, Math.max(x, width - x) - 12), background: 'var(--raised)', border: '1px solid var(--line)', boxShadow: '0 6px 20px rgb(0 0 0 / .25)' }}>
      <div className="mb-1 text-ink2">{title}</div>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2 leading-5">
          {r.color && <span className="shrink-0" style={{ width: 12, height: 2, borderRadius: 1, background: r.color }} />}
          <span className="num font-semibold text-ink">{r.value}</span>
          <span className="truncate text-ink2">{r.label}</span>
        </div>
      ))}
      {foot}
    </div>
  )
}

/** The table twin of a chart, one click away. Rows only mount when opened. */
export function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: () => (string | number)[][] }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="mt-2 text-[12px] text-ink3" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="inline-block cursor-pointer select-none rounded py-1 hover:text-ink2">{open ? 'Hide table' : 'View as table'}</summary>
      {open && (
        <div className="mt-1 max-h-64 overflow-auto rounded-lg" style={{ border: '1px solid var(--line)' }} tabIndex={0} role="region" aria-label={caption}>
          <table className="num w-full border-collapse text-ink2">
            <caption className="sr-only">{caption}</caption>
            <thead><tr>{head.map((h, i) => <th key={i} scope="col" className={`sticky top-0 px-3 py-1.5 font-medium ${i ? 'text-right' : 'text-left'}`} style={{ background: 'var(--raised)' }}>{h}</th>)}</tr></thead>
            <tbody>{rows().map((r, i) => <tr key={i} style={{ borderTop: '1px solid var(--line)' }}>{r.map((c, j) => j
              ? <td key={j} className="px-3 py-1 text-right text-ink">{c}</td>
              : <th key={j} scope="row" className="px-3 py-1 text-left font-normal">{c}</th>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </details>
  )
}

/** Watches documentElement[data-theme]. */
export function useTheme(): 'dark' | 'light' {
  const read = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark') as 'dark' | 'light'
  const [t, set] = useState(read)
  useEffect(() => {
    set(read())
    const mo = new MutationObserver(() => set(read()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
  }, [])
  return t
}
