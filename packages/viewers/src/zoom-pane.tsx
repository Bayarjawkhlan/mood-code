import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import { DEFAULT_LABELS } from './labels'
import type { ViewerLabels } from './labels'

type Place = { scale: number; x: number; y: number }

const FIT: Place = { scale: 1, x: 0, y: 0 }

const [MIN_SCALE, MAX_SCALE] = [0.25, 32]

const STEP = 1.4

// `x` and `y` are measured from the middle of the pane, which stays under the pointer.
export const zoomedAt = (place: Place, factor: number, x: number, y: number): Place => {
  const scale = Math.min(Math.max(place.scale * factor, MIN_SCALE), MAX_SCALE)
  const by = scale / place.scale
  return { scale, x: x - (x - place.x) * by, y: y - (y - place.y) * by }
}

type Point = { x: number; y: number }

// Two fingers zoom and move at once: what was between them stays between them.
export const pinchedTo = (place: Place, [a, b]: [Point, Point], [c, d]: [Point, Point]): Place => {
  const spread = Math.hypot(a.x - b.x, a.y - b.y)
  if (spread === 0) return place
  const [from, to] = [
    { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 }
  ]
  const zoomed = zoomedAt(place, Math.hypot(c.x - d.x, c.y - d.y) / spread, from.x, from.y)
  return { ...zoomed, x: zoomed.x + to.x - from.x, y: zoomed.y + to.y - from.y }
}

type ZoomPaneProps = { children: ReactNode; note?: ReactNode; labels?: ViewerLabels }

export const ZoomPane = ({ children, note, labels = DEFAULT_LABELS }: ZoomPaneProps) => {
  const paneRef = useRef<HTMLDivElement>(null)
  const pointersRef = useRef(new Map<number, Point>())
  const [place, setPlace] = useState(FIT)

  useEffect(() => {
    const pane = paneRef.current
    if (!pane) return
    // React listens passively, and the page must not zoom or scroll along.
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const box = pane.getBoundingClientRect()
      const x = event.clientX - box.left - box.width / 2
      const y = event.clientY - box.top - box.height / 2
      if (event.ctrlKey || event.metaKey) setPlace((before) => zoomedAt(before, Math.exp(-event.deltaY / 100), x, y))
      else setPlace((before) => ({ ...before, x: before.x - event.deltaX, y: before.y - event.deltaY }))
    }
    pane.addEventListener('wheel', handleWheel, { passive: false })
    return () => pane.removeEventListener('wheel', handleWheel)
  }, [])

  const pointOf = (event: PointerEvent): Point => {
    const box = paneRef.current?.getBoundingClientRect()
    if (!box) return { x: 0, y: 0 }
    return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 }
  }

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || pointersRef.current.size === 2) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointersRef.current.set(event.pointerId, pointOf(event))
  }

  const handlePointerMove = (event: PointerEvent) => {
    const pointers = pointersRef.current
    const from = pointers.get(event.pointerId)
    if (!from) return
    const to = pointOf(event)
    pointers.set(event.pointerId, to)
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1]
    if (other) setPlace((before) => pinchedTo(before, [from, other], [to, other]))
    else setPlace((before) => ({ ...before, x: before.x + to.x - from.x, y: before.y + to.y - from.y }))
  }

  const handlePointerEnd = (event: PointerEvent) => {
    pointersRef.current.delete(event.pointerId)
  }

  return (
    <div className='mv-frame'>
      <div
        ref={paneRef}
        className='mv-stage mv-pan'
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onDoubleClick={() => setPlace(FIT)}
      >
        <div className='mv-zoomed' style={{ transform: `translate(${place.x}px, ${place.y}px) scale(${place.scale})` }}>
          {children}
        </div>
      </div>
      <div className='mv-bar'>
        <span className='mv-grow'>{note}</span>
        <button
          type='button'
          className='mv-button'
          aria-label={labels.zoomOut}
          onClick={() => setPlace((before) => zoomedAt(before, 1 / STEP, 0, 0))}
        >
          −
        </button>
        <span className='mv-scale'>{Math.round(place.scale * 100)}%</span>
        <button
          type='button'
          className='mv-button'
          aria-label={labels.zoomIn}
          onClick={() => setPlace((before) => zoomedAt(before, STEP, 0, 0))}
        >
          +
        </button>
        <button type='button' className='mv-button' onClick={() => setPlace(FIT)}>
          {labels.resetView}
        </button>
      </div>
    </div>
  )
}
