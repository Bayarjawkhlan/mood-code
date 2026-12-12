import { useEffect, useId, useRef, useState } from 'react'
import { niceTicks } from '../format'

type Point = { start: number; value: number }

type AreaChartProps = {
  label: string
  points: Array<Point>
  color: string
  formatValue: (value: number) => string
  formatAxis: (value: number) => string
  formatTick: (start: number) => string
  formatPoint: (start: number) => string
}

const HEIGHT = 220
const PAD = { top: 12, right: 12, bottom: 26, left: 60 }
const MAX_TICK_LABELS = 7

export const AreaChart = ({
  label,
  points,
  color,
  formatValue,
  formatAxis,
  formatTick,
  formatPoint
}: AreaChartProps) => {
  const gradientId = useId()

  const frameRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hovered, setHovered] = useState<number | null>(null)

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0))
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])

  const plotWidth = Math.max(0, width - PAD.left - PAD.right)
  const plotHeight = HEIGHT - PAD.top - PAD.bottom
  const step = points.length > 1 ? plotWidth / (points.length - 1) : 0
  const xAt = (index: number) => PAD.left + (points.length > 1 ? index * step : plotWidth / 2)

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (points.length === 0) return
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    const index = step > 0 ? Math.round((x - PAD.left) / step) : 0
    setHovered(Math.min(points.length - 1, Math.max(0, index)))
  }

  const ticks = niceTicks(Math.max(0, ...points.map((point) => point.value)))
  const top = ticks.at(-1) ?? 0
  const yAt = (value: number) => PAD.top + plotHeight * (1 - (top > 0 ? value / top : 0))
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${xAt(index)},${yAt(point.value)}`).join('')
  const area = points.length > 0 ? `${line}L${xAt(points.length - 1)},${yAt(0)}L${xAt(0)},${yAt(0)}Z` : ''
  const labelEvery = Math.max(1, Math.ceil(points.length / MAX_TICK_LABELS))
  const active = hovered === null ? null : points[hovered]

  return (
    <div ref={frameRef} className='relative w-full' style={{ height: HEIGHT }}>
      {width > 0 ? (
        <svg
          role='img'
          aria-label={label}
          width={width}
          height={HEIGHT}
          className='block touch-none select-none'
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHovered(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1='0' x2='0' y1='0' y2='1'>
              <stop offset='0%' stopColor={color} stopOpacity={0.32} />
              <stop offset='100%' stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={yAt(tick)}
                y2={yAt(tick)}
                className='stroke-border'
                strokeDasharray={tick === 0 ? undefined : '3 3'}
              />
              <text
                x={PAD.left - 8}
                y={yAt(tick)}
                dy='0.32em'
                textAnchor='end'
                className='fill-muted-foreground text-[11px] tabular-nums'
              >
                {formatAxis(tick)}
              </text>
            </g>
          ))}
          {points.map((point, index) =>
            index % labelEvery === 0 ? (
              <text
                key={point.start}
                x={xAt(index)}
                y={HEIGHT - 8}
                textAnchor={
                  points.length < 2 ? 'middle' : index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'
                }
                className='fill-muted-foreground text-[11px] tabular-nums'
              >
                {formatTick(point.start)}
              </text>
            ) : null
          )}
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={line} fill='none' stroke={color} strokeWidth={2} strokeLinejoin='round' strokeLinecap='round' />
          {active && hovered !== null ? (
            <g>
              <line x1={xAt(hovered)} x2={xAt(hovered)} y1={PAD.top} y2={yAt(0)} className='stroke-foreground/30' />
              <circle
                cx={xAt(hovered)}
                cy={yAt(active.value)}
                r={4}
                fill={color}
                className='stroke-background'
                strokeWidth={2}
              />
            </g>
          ) : null}
        </svg>
      ) : null}
      {active && hovered !== null ? (
        <div
          className='pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground shadow-md'
          style={{ left: Math.min(Math.max(xAt(hovered), 70), width - 70) }}
        >
          <div className='text-muted-foreground'>{formatPoint(active.start)}</div>
          <div className='font-medium tabular-nums'>{formatValue(active.value)}</div>
        </div>
      ) : null}
    </div>
  )
}
