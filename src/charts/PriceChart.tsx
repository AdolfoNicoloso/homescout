import { useEffect, useId, useMemo, useRef, useState, type RefCallback } from 'react'
import type { Series } from '../lib/types'
import { DataTable, Legend, NoData, Tip, axisFmt, clamp, color, isoMonth, linePath, monthLabel, ok, show, textW, ticks, toPoints, useScrub, useTween, useWidth, type Fmt, type Pt } from './util'

export type Range = '1Y' | '5Y' | '10Y' | 'MAX'
export interface PriceChartProps {
  series: { id: string; label: string; data: Series }[]
  format: Fmt
  ranges?: Range[]
  height?: number
  projection?: { pct: number | null }
  onScrub?: (p: { date: string; value: number } | null) => void
  title?: string
  hero?: boolean
  /** Months between points: 3 (default) for ZIP history, 12 for neighbourhoods. */
  stepMonths?: number
}
const MONTHS: Record<Range, number> = { '1Y': 12, '5Y': 60, '10Y': 120, MAX: Infinity }
const PERIOD: Record<Range, string> = { '1Y': 'past year', '5Y': 'past 5 years', '10Y': 'past 10 years', MAX: 'all time' }
const ALL: Range[] = ['1Y', '5Y', '10Y', 'MAX']

export function PriceChart({ series, format, ranges = ALL, height = 260, projection, onScrub, title = 'Price history', hero, stepMonths = 3 }: PriceChartProps) {
  const [box, width] = useWidth<HTMLDivElement>()
  const clip = useId()
  const [picked, setPicked] = useState<Range | null>(null)
  const shown = series.slice(0, 4)
  const lines = useMemo(() => shown.map(s => ({ ...s, pts: toPoints(s.data, stepMonths) })), [series, stepMonths]) // eslint-disable-line react-hooks/exhaustive-deps
  const known = lines.flatMap(l => l.pts.filter(p => p.v != null)) as { m: number; v: number }[]

  if (!known.length) return <div ref={box}>{hero && <Hero value="–" />}<NoData height={height} label={`${title}: no data`} /></div>

  let first = Infinity, last = -Infinity
  for (const p of known) { first = Math.min(first, p.m); last = Math.max(last, p.m) }
  // A longer range is only offered while the next shorter one does not already show everything.
  const avail = ranges.filter((_, i) => i === 0 || last - first > MONTHS[ranges[i - 1]])
  const range: Range = picked && avail.includes(picked) ? picked : avail.includes('5Y') ? '5Y' : avail[avail.length - 1] ?? 'MAX'
  const start = Math.max(first, last - MONTHS[range])
  const single = lines.length === 1
  const pct = single && ok(projection?.pct) ? projection!.pct! : null
  const tail = single ? [...lines[0].pts].reverse().find(p => p.v != null) as { m: number; v: number } : null
  const fc = pct != null && tail ? { m: tail.m + 12, v: tail.v * (1 + pct / 100) } : null
  const vis = known.filter(p => p.m >= start)
  const vals = vis.map(p => p.v).concat(fc ? [fc.v] : [])
  let lo = Math.min(...vals), hi = Math.max(...vals)
  const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1
  const floor = lo >= 0
  lo = floor ? Math.max(0, lo - pad) : lo - pad; hi += pad
  return <Plot {...{ box, width, clip, lines, format, height, onScrub, title, hero, stepMonths, avail, range, setPicked, start, last, single, tail, fc, pct, lo, hi }} />
}

function Hero({ value, delta, label }: { value: string; delta?: { diff: number; text: string } | null; label?: string }) {
  return (
    <div className="mb-3">
      <div className="font-semibold leading-none text-ink" style={{ fontSize: 'clamp(40px, 9vw, 56px)', letterSpacing: '-.03em' }}>{value}</div>
      <div className="mt-2 flex min-h-5 flex-wrap items-baseline gap-x-2 text-[14px]">
        {delta && <span className="font-semibold" style={{ color: delta.diff === 0 ? 'var(--ink2)' : delta.diff > 0 ? 'var(--up)' : 'var(--down)' }}>{delta.text}</span>}
        {label && <span className="text-ink2">{label}</span>}
      </div>
    </div>
  )
}

interface PlotProps {
  box: RefCallback<HTMLDivElement>; width: number; clip: string
  lines: { id: string; label: string; pts: Pt[] }[]; format: Fmt; height: number
  onScrub?: PriceChartProps['onScrub']; title: string; hero?: boolean; stepMonths: number
  avail: Range[]; range: Range; setPicked: (r: Range) => void
  start: number; last: number; single: boolean; tail: { m: number; v: number } | null; fc: { m: number; v: number } | null; pct: number | null; lo: number; hi: number
}
function Plot({ box, width, clip, lines, format, height, onScrub, title, hero, stepMonths, avail, range, setPicked, start, last, single, tail, fc, pct, lo, hi }: PlotProps) {
  const end = fc ? Math.max(last, fc.m) : Math.max(last, start + 1)
  const [x0, x1, y0, y1] = useTween([start, end, lo, hi])
  const fmtY = axisFmt(format, Math.max(Math.abs(lo), Math.abs(hi)))
  const yt = ticks(lo, hi, height < 180 ? 2 : 4)
  const L = Math.ceil(Math.max(...yt.map(t => textW(fmtY(t))))) + 10
  const endLabels = !single && width >= 480
  const R = endLabels ? clamp(Math.max(...lines.map(l => textW(l.label, 12))) + 14, 40, 130) : 8
  const T = 22, B = 24, H = height
  const X = (m: number) => L + ((m - x0) / (x1 - x0 || 1)) * Math.max(1, width - L - R)
  const Y = (v: number) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B)

  // Snap positions: every month that has at least one visible value.
  const months = useMemo(() => [...new Set(lines.flatMap(l => l.pts.filter(p => p.v != null && p.m >= start).map(p => p.m)))].sort((a, b) => a - b), [lines, start])
  const at = (l: { pts: Pt[] }, m: number) => {
    let best: Pt | null = null
    for (const p of l.pts) if (Math.abs(p.m - m) <= stepMonths / 2 && (!best || Math.abs(p.m - m) < Math.abs(best.m - m))) best = p
    return best?.v ?? null
  }
  const scrub = useScrub(months.map(X))
  const cur = scrub.i != null ? months[scrub.i] : null
  const lead = lines[0]
  const base = lead.pts.find(p => p.v != null && p.m >= start) ?? null
  const rest = [...lead.pts].reverse().find(p => p.v != null) ?? null
  const now = cur != null ? { m: cur, v: at(lead, cur) } : rest

  const cb = useRef(onScrub)
  cb.current = onScrub
  const nv = cur != null ? at(lead, cur) : null
  const was = useRef(false)
  useEffect(() => {
    if (cur != null && nv != null) { cb.current?.({ date: isoMonth(cur), value: nv }); was.current = true }
    else if (was.current) { cb.current?.(null); was.current = false }
  }, [cur, nv])

  const diffAll = base?.v != null && rest?.v != null ? rest.v - base.v : 0
  const stroke = (i: number) => (single ? (diffAll < 0 ? 'var(--down)' : 'var(--up)') : color(i))
  let delta = null
  if (base?.v != null && now?.v != null) {
    const diff = now.v - base.v, sign = diff > 0 ? '+' : diff < 0 ? '−' : ''
    delta = { diff, text: `${diff > 0 ? '▲ ' : diff < 0 ? '▼ ' : ''}${sign}${format(Math.abs(diff))}${base.v ? ` (${sign}${Math.abs((diff / base.v) * 100).toFixed(1)}%)` : ''}` }
  }
  const period = cur != null && base ? `${monthLabel(base.m)} to ${monthLabel(cur)}` : range === 'MAX' && base ? `since ${monthLabel(base.m)}` : PERIOD[range]

  const span = last - start
  const xt: { m: number; t: string }[] = []
  const slots = Math.max(2, Math.floor((width - L - R) / 72))
  if (span <= 18) {
    const k = [3, 6, 12].find(s => (end - start) / s <= slots) ?? 12
    for (let m = Math.ceil(start / k) * k; m <= end; m += k) xt.push({ m, t: monthLabel(m) })
  } else {
    const yrs = (end - start) / 12, k = [1, 2, 5, 10, 20].find(s => yrs / s <= slots) ?? 20
    for (let y = Math.ceil(start / 12 / k) * k; y * 12 <= end; y += k) xt.push({ m: y * 12, t: String(y) })
  }
  const ends = lines.map((l, i) => { const p = [...l.pts].reverse().find(q => q.v != null); return p ? { i, label: l.label, x: X(p.m), y: Y(p.v!) } : null }).filter(e => e != null)
  const sortedY = ends.map(e => e.y).sort((a, b) => a - b)
  const apart = sortedY.every((y, i) => !i || y - sortedY[i - 1] >= 14)
  const sx = cur != null ? X(cur) : 0
  const valueText = now ? `${monthLabel(now.m)}: ${lines.map(l => `${single ? '' : l.label + ' '}${show(at(l, now.m), format)}`).join(', ')}` : 'No data'

  return (
    <figure className="m-0" aria-label={title}>
      {hero && <Hero value={show(now?.v, format)} delta={delta} label={single ? period : `${lead.label}, ${period}`} />}
      {!single && <div className="mb-1"><Legend line items={lines.map((l, i) => ({ label: l.label, color: color(i) }))} /></div>}
      <div ref={box} className="relative w-full select-none">
        {width > 0 && (
          <svg width={width} height={H} className="block" style={{ touchAction: 'pan-y', cursor: 'crosshair', borderRadius: 6 }} tabIndex={0}
            role="slider" aria-label={`${title}. Use arrow keys to move through time`} aria-valuemin={0} aria-valuemax={Math.max(0, months.length - 1)} aria-valuenow={scrub.i ?? months.length - 1} aria-valuetext={valueText} {...scrub.handlers}>
            <defs><clipPath id={clip}><rect x={L - 1} y={0} width={Math.max(0, width - L - R + 6)} height={H - B + 2} /></clipPath></defs>
            {yt.map(t => { const y = Y(t); return y < T - 6 || y > H - B + 1 ? null : (
              <g key={t}><line x1={L} x2={width - R} y1={y} y2={y} stroke="var(--line)" /><text x={L - 8} y={y + 4} textAnchor="end" className="num" fontSize={11} fill="var(--ink3)">{fmtY(t)}</text></g>) })}
            {xt.map(t => { const x = X(t.m), h = textW(t.t) / 2; return x - h < L - 12 || x + h > width + 2 ? null : <text key={t.m} x={x} y={H - 6} textAnchor="middle" className="num" fontSize={11} fill="var(--ink3)">{t.t}</text> })}
            <g clipPath={`url(#${clip})`}>
              {fc && tail && <line x1={X(tail.m)} y1={Y(tail.v)} x2={X(fc.m)} y2={Y(fc.v)} stroke={stroke(0)} strokeWidth={2} strokeDasharray="2 5" strokeLinecap="round" />}
              {lines.map((l, i) => <path key={l.id} d={linePath(l.pts.map(p => (p.v == null ? null : [X(p.m), Y(p.v)])))} fill="none" stroke={stroke(i)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
            </g>
            {cur != null && <line x1={sx} x2={sx} y1={T - 4} y2={H - B} stroke="var(--ink3)" />}
            {cur == null && ends.map(e => <circle key={e.i} cx={e.x} cy={e.y} r={4} fill={stroke(e.i)} stroke="var(--bg)" strokeWidth={2} />)}
            {cur != null && lines.map((l, i) => { const v = at(l, cur); return v == null ? null : <circle key={l.id} cx={sx} cy={Y(v)} r={5} fill={stroke(i)} stroke="var(--bg)" strokeWidth={2} /> })}
            {endLabels && apart && ends.map(e => <text key={e.i} x={width - R + 10} y={e.y + 4} fontSize={12} fill="var(--ink2)">{e.label.length > 18 ? e.label.slice(0, 17) + '…' : e.label}</text>)}
            {cur != null && hero && single
              ? <text x={clamp(sx, L + 26, width - 30)} y={12} textAnchor="middle" fontSize={12} fill="var(--ink2)">{monthLabel(cur)}</text>
              : cur == null && fc && pct != null && <text x={width - R} y={12} textAnchor="end" fontSize={12} fill="var(--ink2)">Zillow forecast {pct > 0 ? '+' : pct < 0 ? '−' : ''}{Math.abs(pct).toFixed(1)}% to {fmtY(fc.v)}</text>}
          </svg>
        )}
        {cur != null && !(hero && single) && <Tip x={sx} y={T} width={width} title={monthLabel(cur)} rows={lines.map((l, i) => ({ label: l.label, value: show(at(l, cur), format), color: stroke(i) }))} />}
      </div>
      {avail.length > 1 && (
        <div role="group" aria-label="Time range" className="mt-2 flex gap-1">
          {avail.map(r => (
            <button key={r} type="button" aria-pressed={r === range} onClick={() => { scrub.clear(); setPicked(r) }}
              className={`min-h-8 rounded-full border-0 px-3 text-[13px] font-semibold transition-colors ${r === range ? 'text-ink' : 'bg-transparent text-ink2 hover:text-ink'}`}
              style={r === range ? { background: 'var(--raised)', boxShadow: 'inset 0 0 0 1px var(--line)' } : undefined}>{r === 'MAX' ? 'Max' : r}</button>
          ))}
        </div>
      )}
      <DataTable caption={title} head={['Date', ...lines.map(l => l.label)]}
        rows={() => [...(fc ? [[`${monthLabel(fc.m)} (Zillow forecast)`, format(fc.v)]] : []), ...[...months].reverse().map(m => [monthLabel(m), ...lines.map(l => show(at(l, m), format))])]} />
    </figure>
  )
}
