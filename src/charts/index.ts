import { lazy } from 'react'
export { PriceChart, type PriceChartProps } from './PriceChart'
export { Sparkline, ScoreRing, BarList, StackBar, type SparklineProps, type ScoreRingProps, type BarListProps, type BarListItem, type StackBarProps } from './small'
export { DotPlot, YearBars, AreaStack, type DotPlotProps, type YearBarsProps, type AreaStackProps } from './plots'
export type { ZipMapProps, ZipMetric } from './ZipMap'
/** Lazy: MapLibre loads only when a map renders. Wrap in <Suspense>. */
export const ZipMap = lazy(() => import('./ZipMap'))
