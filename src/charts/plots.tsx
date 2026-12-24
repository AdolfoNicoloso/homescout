import { useState } from 'react'
import { DataTable, Legend, NoData, Tip, axisFmt, clamp, color, linePath, ok, show, textW, ticks, useScrub, useWidth, type Fmt } from './util'

export interface DotPlotProps { rows: { label: string; values: { id: string; value: number | null }[] }[]; ids: { id: string; label: string }[]; min?: number; max?: number; format: Fmt; title?: string }
export function DotPlot({ rows, ids, min, max, format, title = 'Comparison' }: DotPlotProps) {
  const [box, width] = useWidth<HTMLDivElement>()
  const [on, setOn] = useState<number | null>(null)
  const who = ids.slice(0, 4)
  const val = (r: number, id: string) => { const v = rows[r].values.find(q => q.id === id)?.value; return ok(v) ? v : null }
  const nums = rows.flatMap((_, r) => who.map(w => val(r, w.id))).filter(ok)
  if (!nums.length) return <div ref={box}><NoData height={120} label={`${title}: no data`} /></div>
  let lo = min ?? Math.min(...nums), hi = max ?? Math.max(...nums)
  if (hi <= lo) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.06
  if (min == null) lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad
  if (max == null) hi += pad
  const wide = width >= 460, L = wide ? clamp(Math.max(...rows.map(r => textW(r.label, 13))) + 16, 70, width * 0.35) : 8
  const R = 14, row = wide ? 36 : 50, B = 24, H = rows.length * row + B
  const X = (v: number) => L + 6 + ((clamp(v, lo, hi) - lo) / (hi - lo)) * Math.max(1, width - L - R - 6)
  const ax = axisFmt(format, Math.max(Math.abs(lo), Math.abs(hi)))
  let xt = ticks(lo, hi, Math.max(2, Math.floor((width - L) / 90)))
  if (xt.length > 1 && xt.some((t, i) => i && X(t) - X(xt[i - 1]) < (textW(ax(t)) + textW(ax(xt[i - 1]))) / 2 + 6)) xt = [xt[0], xt[xt.length - 1]]
  return (
    <figure className="m-0" aria-label={title}>
      <div className="mb-2"><Legend items={who.map((w, i) => ({ label: w.label, color: color(i) }))} /></div>
      <div ref={box} className="relative w-full">
        {width > 0 && (
          <svg width={width} height={H} role="group" aria-label={title} className="block">
            {xt.map(t => <g key={t}><line x1={X(t)} x2={X(t)} y1={0} y2={H - B} stroke="var(--line)" /><text x={clamp(X(t), textW(ax(t)) / 2, width - textW(ax(t)) / 2)} y={H - 6} textAnchor="middle" fontSize={11} className="num" fill="var(--ink3)">{ax(t)}</text></g>)}
            {rows.map((r, ri) => {
              const y = ri * row + (wide ? row / 2 : row - 15)
              const placed: { x: number; dy: number }[] = []
              const dots = who.map((w, i) => ({ i, v: val(ri, w.id) })).filter(d => d.v != null).map(d => {
                const x = X(d.v!); let dy = 0
                for (const c of [0, -8, 8, -16]) { dy = c; if (!placed.some(p => Math.abs(p.x - x) < 9 && Math.abs(p.dy - c) < 8)) break }
                placed.push({ x, dy }); return { ...d, x, dy }
              })
              const known = dots.map(d => d.x)
              return (
                <g key={ri} tabIndex={0} role="img" aria-label={`${r.label}: ${who.map(w => `${w.label} ${show(val(ri, w.id), format)}`).join(', ')}`} style={{ outlineOffset: -2 }}
                  onPointerEnter={() => setOn(ri)} onPointerLeave={() => setOn(null)} onFocus={() => setOn(ri)} onBlur={() => setOn(null)}>
                  <rect x={0} y={ri * row} width={width} height={row} rx={6} fill="var(--raised)" opacity={on === ri ? 0.7 : 0} />
                  <text x={wide ? L - 8 : 8} y={wide ? y + 4 : ri * row + 15} textAnchor={wide ? 'end' : 'start'} fontSize={13} fill="var(--ink2)">{wide && textW(r.label, 13) > L ? r.label.slice(0, Math.floor(L / 7.6) - 2) + '…' : r.label}</text>
                  {known.length > 1 && <line x1={Math.min(...known)} x2={Math.max(...known)} y1={y} y2={y} stroke="var(--ink3)" strokeOpacity={0.5} strokeWidth={2} />}
                  {!known.length && <text x={L + 6} y={y + 4} fontSize={12} fill="var(--ink3)">No data</text>}
                  {dots.map(d => <circle key={d.i} cx={d.x} cy={y + d.dy} r={6} fill={color(d.i)} stroke="var(--surface)" strokeWidth={2} />)}
                </g>
              )
            })}
          </svg>
        )}
        {on != null && <Tip x={(L + width) / 2 - 1} y={(on + 1) * row + 2} width={width} title={rows[on].label} rows={who.map((w, i) => ({ label: w.label, value: show(val(on, w.id), format), color: color(i) }))} />}
      </div>
      <DataTable caption={title} head={['Measure', ...who.map(w => w.label)]} rows={() => rows.map((r, i) => [r.label, ...who.map(w => show(val(i, w.id), format))])} />
    </figure>
  )
}

export interface YearBarsProps { years: number[]; series: { label: string; values: (number | null)[] }[]; format: Fmt; refs?: { label: string; value: number }[]; height?: number; title?: string }
export function YearBars({ years, series, format, refs = [], height = 220, title = 'By year' }: YearBarsProps) {
  const [box, width] = useWidth<HTMLDivElement>()
  const list = series.slice(0, 4), marks = refs.filter(r => ok(r.value))
  const nums = list.flatMap(s => s.values.slice(0, years.length)).filter(ok), all = [...nums, ...marks.map(r => r.value)]
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all)
  if (hi === lo) hi = 1
  if (hi > 0) hi += (hi - lo) * 0.08
  if (lo < 0) lo -= (hi - lo) * 0.08
  const ax = axisFmt(format, Math.max(Math.abs(lo), Math.abs(hi))), yt = ticks(lo, hi, 4)
  const T = 14, B = 24, H = height, L = Math.ceil(Math.max(...yt.map(t => textW(ax(t))))) + 10
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B)
  const ys = marks.map(r => Y(r.value)).sort((a, b) => a - b)
  const inline = width >= 460 && marks.length > 0 && ys.every((y, i) => !i || y - ys[i - 1] >= 30)
  const R = inline ? clamp(Math.max(...marks.map(r => Math.max(textW(r.label), textW(format(r.value))))) + 12, 40, 130) : 4
  const band = Math.max(1, (width - L - R) / Math.max(1, years.length)), g = list.length
  const bw = Math.max(1, Math.min(24, (band * 0.72 - 2 * (g - 1)) / Math.max(1, g))), gw = bw * g + 2 * (g - 1)
  const mid = (i: number) => L + band * (i + 0.5)
  const scrub = useScrub(years.map((_, i) => mid(i)))
  if (!nums.length) return <div ref={box}><NoData height={height} label={`${title}: no data`} /></div>
  const bar = (x: number, v: number) => {
    const a = Y(0), b = Y(v), r = Math.min(4, bw / 2, Math.abs(a - b)), s = v >= 0 ? 1 : -1
    return `M${x} ${a}V${b + s * r}Q${x} ${b} ${x + r} ${b}H${x + bw - r}Q${x + bw} ${b} ${x + bw} ${b + s * r}V${a}Z`
  }
  const every = Math.max(1, Math.ceil(38 / band)), i = scrub.i
  let lastI = -1
  if (g === 1) list[0].values.forEach((v, k) => { if (ok(v) && k < years.length) lastI = k })
  return (
    <figure className="m-0" aria-label={title}>
      {(g > 1 || (marks.length > 0 && !inline)) && <div className="mb-2"><Legend items={[...(g > 1 ? list.map((s, k) => ({ label: s.label, color: color(k) })) : []), ...(inline ? [] : marks.map(r => ({ label: r.label, value: format(r.value), color: 'var(--ink2)', dashed: true })))]} /></div>}
      <div ref={box} className="relative w-full">
        {width > 0 && (
          <svg width={width} height={H} className="block" tabIndex={0} style={{ touchAction: 'pan-y', borderRadius: 6 }} role="slider" aria-label={`${title}. Use arrow keys to move by year`} aria-valuemin={0} aria-valuemax={years.length - 1} aria-valuenow={i ?? years.length - 1}
            aria-valuetext={(() => { const k = i ?? years.length - 1; return `${years[k]}: ${list.map(s => `${s.label} ${show(s.values[k], format)}`).join(', ')}` })()} {...scrub.handlers}>
            {yt.map(t => <g key={t}><line x1={L} x2={width - R} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? 'var(--ink3)' : 'var(--line)'} /><text x={L - 8} y={Y(t) + 4} textAnchor="end" fontSize={11} className="num" fill="var(--ink3)">{ax(t)}</text></g>)}
            {i != null && <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="var(--ink)" opacity={0.06} />}
            {years.map((y, k) => (
              <g key={k}>
                {list.map((s, j) => { const v = s.values[k]; return ok(v) && v !== 0 ? <path key={j} d={bar(mid(k) - gw / 2 + j * (bw + 2), v)} fill={color(j)} opacity={i == null || i === k ? 1 : 0.6} /> : null })}
                {(years.length - 1 - k) % every === 0 && <text x={mid(k)} y={H - 6} textAnchor="middle" fontSize={11} className="num" fill="var(--ink3)">{y}</text>}
              </g>
            ))}
            {marks.map((r, k) => <g key={k}><line x1={L} x2={width - R} y1={Y(r.value)} y2={Y(r.value)} stroke="var(--ink2)" strokeWidth={1.5} strokeDasharray="6 4" />
              {inline && <><text x={width - R + 6} y={Y(r.value) - 2} fontSize={11} fill="var(--ink2)">{r.label.length > 19 ? r.label.slice(0, 18) + '…' : r.label}</text><text x={width - R + 6} y={Y(r.value) + 12} fontSize={11} className="num" fontWeight={600} fill="var(--ink)">{format(r.value)}</text></>}</g>)}
            {lastI >= 0 && i == null && (() => { const v = list[0].values[lastI]!, y = Y(v) + (v < 0 ? 14 : -5), t = ax(v); return marks.some(r => Math.abs(Y(r.value) - (y - 4)) < 9) ? null : <text x={Math.min(mid(lastI), width - textW(t) / 2)} y={y} textAnchor="middle" fontSize={11} fontWeight={600} className="num" fill="var(--ink)">{t}</text> })()}
          </svg>
        )}
        {i != null && <Tip x={mid(i)} y={4} width={width} title={String(years[i])} rows={[...list.map((s, k) => ({ label: s.label, value: show(s.values[i], format), color: color(k) })), ...marks.map(r => ({ label: r.label, value: format(r.value), color: 'var(--ink2)' }))]} />}
      </div>
      <DataTable caption={title} head={['Year', ...list.map(s => s.label)]} rows={() => [...years.map((y, k) => [y, ...list.map(s => show(s.values[k], format))]), ...marks.map(r => [r.label, ...list.map(() => format(r.value))])]} />
    </figure>
  )
}

export interface AreaStackProps { labels: string[]; series: { label: string; values: number[] }[]; format: Fmt; height?: number; title?: string }
export function AreaStack({ labels, series, format, height = 240, title = 'Over time' }: AreaStackProps) {
  const [box, width] = useWidth<HTMLDivElement>()
  const list = series.slice(0, 7), n = labels.length
  const pos = (v: number | undefined) => (ok(v) && v > 0 ? v : 0)
  const tops: number[][] = []
  list.forEach((s, j) => tops.push(labels.map((_, k) => pos(s.values[k]) + (j ? tops[j - 1][k] : 0))))
  const hi = Math.max(0, ...(tops[tops.length - 1] ?? [])) * 1.05 || 1
  const ax = axisFmt(format, hi), yt = ticks(0, hi, 4)
  const T = 10, B = 24, R = 10, H = height, L = Math.ceil(Math.max(...yt.map(t => textW(ax(t))))) + 10
  const X = (k: number) => L + (n > 1 ? k / (n - 1) : 0.5) * Math.max(1, width - L - R), Y = (v: number) => T + (1 - v / hi) * (H - T - B)
  const scrub = useScrub(labels.map((_, k) => X(k))), i = scrub.i
  if (!n || !list.some(s => s.values.some(ok))) return <div ref={box}><NoData height={height} label={`${title}: no data`} /></div>
  const gap = X(1) - X(0), widest = Math.max(...labels.map(l => textW(l))), every = n > 1 ? Math.max(1, Math.ceil((widest + 14) / gap)) : 1
  const text = (k: number) => `${labels[k]}: ${list.map(s => `${s.label} ${show(s.values[k], format)}`).join(', ')}`
  return (
    <figure className="m-0" aria-label={title}>
      {list.length > 1 && <div className="mb-2"><Legend items={list.map((s, j) => ({ label: s.label, color: color(j) }))} /></div>}
      <div ref={box} className="relative w-full">
        {width > 0 && (
          <svg width={width} height={H} className="block" tabIndex={0} style={{ touchAction: 'pan-y', borderRadius: 6 }} role="slider" aria-label={`${title}. Use arrow keys to move along the axis`} aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={i ?? n - 1} aria-valuetext={text(i ?? n - 1)} {...scrub.handlers}>
            {yt.map(t => <g key={t}><line x1={L} x2={width - R} y1={Y(t)} y2={Y(t)} stroke="var(--line)" /><text x={L - 8} y={Y(t) + 4} textAnchor="end" fontSize={11} className="num" fill="var(--ink3)">{ax(t)}</text></g>)}
            {tops.map((t, j) => {
              const top = t.map((v, k): [number, number] => [X(k), Y(v)]), under = labels.map((_, k): [number, number] => [X(k), Y(j ? tops[j - 1][k] : 0)]).reverse()
              return <path key={j} d={`${linePath(top)}L${under.map(p => p.map(q => q.toFixed(2)).join(' ')).join('L')}Z`} fill={color(j)} fillOpacity={0.2} />
            })}
            {tops.map((t, j) => <path key={j} d={linePath(t.map((v, k) => [X(k), Y(v)]))} fill="none" stroke={color(j)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
            {labels.map((l, k) => k % every || X(k) + textW(l) / 2 > width + 4 ? null : <text key={k} x={X(k)} y={H - 6} textAnchor="middle" fontSize={11} className="num" fill="var(--ink3)">{l}</text>)}
            {i != null && <><line x1={X(i)} x2={X(i)} y1={T} y2={H - B} stroke="var(--ink3)" />{tops.map((t, j) => <circle key={j} cx={X(i)} cy={Y(t[i])} r={5} fill={color(j)} stroke="var(--surface)" strokeWidth={2} />)}</>}
          </svg>
        )}
        {i != null && <Tip x={X(i)} y={T} width={width} title={labels[i]} rows={list.map((s, j) => ({ label: s.label, value: show(s.values[i], format), color: color(j) })).reverse()} />}
      </div>
      <DataTable caption={title} head={['', ...list.map(s => s.label)]} rows={() => labels.map((l, k) => [l, ...list.map(s => show(s.values[k], format))])} />
    </figure>
  )
}
