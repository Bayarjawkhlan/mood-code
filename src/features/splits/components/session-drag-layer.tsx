import { createPortal } from 'react-dom'

import { DropOverlay } from '@/components/drop-overlay'

import { useSessionDrag } from '../session-drag'

export const SessionDragLayer = () => {
  const drag = useSessionDrag((state) => state.drag)

  if (!drag) return null

  return (
    <>
      <DropOverlay box={drag.overlay} />
      {createPortal(
        <div
          aria-hidden
          className="pointer-events-none fixed z-50 max-w-64 truncate rounded-md border bg-popover px-2 py-1 text-sm text-popover-foreground shadow-md"
          style={{ left: drag.x + 12, top: drag.y + 12 }}
        >
          {drag.title}
        </div>,
        document.body
      )}
    </>
  )
}
