import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { RAIL_WIDTH, RAIL_WIDTH_STEP, railWidthLimit } from '@/features/shell/rail-width'
import { useLayout } from '@/features/shell/store'
import { cn } from '@/lib/utils'

type RailFrameProps = { pageMin: number; children: React.ReactNode }

// Holds the width on its own, so a drag re-renders the frame and not the rows inside it.
export const RailFrame = ({ pageMin, children }: RailFrameProps) => {
  const { t } = useLingui()
  const width = useLayout((state) => state.railWidth)
  const setWidth = useLayout((state) => state.setRailWidth)

  const asideRef = useRef<HTMLElement>(null)
  const dragRef = useRef<{ x: number; width: number } | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [shown, setShown] = useState(width)

  useEffect(() => {
    const aside = asideRef.current
    if (!aside) return
    const observer = new ResizeObserver(() => setShown(aside.offsetWidth))
    observer.observe(aside)
    return () => observer.disconnect()
  }, [])

  const resizeTo = (next: number) => {
    const available = asideRef.current?.parentElement?.clientWidth
    setWidth(available === undefined ? next : Math.min(next, railWidthLimit(available, pageMin)))
  }

  // What is on screen, which a narrow window keeps below the saved width.
  const shownWidth = () => asideRef.current?.offsetWidth ?? width

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { x: event.clientX, width: shownWidth() }
    setIsDragging(true)
  }

  const handlePointerMove = (event: React.PointerEvent) => {
    if (dragRef.current) resizeTo(dragRef.current.width + event.clientX - dragRef.current.x)
  }

  const handleDragEnd = () => {
    dragRef.current = null
    setIsDragging(false)
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const next = {
      ArrowLeft: shownWidth() - RAIL_WIDTH_STEP,
      ArrowRight: shownWidth() + RAIL_WIDTH_STEP,
      Home: RAIL_WIDTH.min,
      End: RAIL_WIDTH.max
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    resizeTo(next)
  }

  return (
    <aside
      ref={asideRef}
      aria-label={t`Sidebar`}
      style={{ width: `max(${RAIL_WIDTH.min}px, min(${width}px, 100% - ${pageMin}px))` }}
      className='relative flex h-full shrink-0 flex-col border-r border-line bg-rail text-sidebar-foreground'
    >
      {children}
      <div
        role='separator'
        tabIndex={0}
        aria-orientation='vertical'
        aria-label={t`Resize the sidebar`}
        aria-valuenow={shown}
        aria-valuemin={RAIL_WIDTH.min}
        aria-valuemax={RAIL_WIDTH.max}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onLostPointerCapture={handleDragEnd}
        onDoubleClick={() => resizeTo(RAIL_WIDTH.default)}
        onKeyDown={handleKeyDown}
        className={cn(
          'absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 hover:after:bg-line2 focus-visible:after:bg-ring',
          isDragging && 'after:bg-ring hover:after:bg-ring'
        )}
      />
    </aside>
  )
}
