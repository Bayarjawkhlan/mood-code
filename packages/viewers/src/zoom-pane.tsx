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

type ZoomPaneProps = { children: ReactNode; note?: ReactNode; labels?: ViewerLabels }

export const ZoomPane = ({ children, note, labels = DEFAULT_LABELS }: ZoomPaneProps) => {
  const paneRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ x: number; y: number } | null>(null)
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

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { x: event.clientX, y: event.clientY }
  }

  const handlePointerMove = (event: PointerEvent) => {
    const from = dragRef.current
    if (!from) return
    const [x, y] = [event.clientX - from.x, event.clientY - from.y]
    dragRef.current = { x: event.clientX, y: event.clientY }
    setPlace((before) => ({ ...before, x: before.x + x, y: before.y + y }))
  }

  const handlePointerEnd = () => {
    dragRef.current = null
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
