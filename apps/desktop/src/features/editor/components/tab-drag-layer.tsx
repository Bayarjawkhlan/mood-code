import { createPortal } from 'react-dom'

import { DropOverlay } from '@/components/drop-overlay'
import { FileIcon } from '@/features/files/components/file-icon'

import { useEditor } from '../store'
import { tabLabel } from '../utils'

export const TabDragLayer = () => {
  const drag = useEditor((state) => state.drag)

  if (!drag) return null

  const { marker } = drag
  return (
    <>
      <DropOverlay box={drag.overlay} />
      {createPortal(
        <>
          {marker ? (
            <div
              aria-hidden
              className="pointer-events-none fixed z-50 bg-ring"
              style={{ left: marker.left, top: marker.top, width: marker.width, height: marker.height }}
            />
          ) : null}
          <div
            aria-hidden
            className="pointer-events-none fixed z-50 flex items-center gap-1.5 rounded-md border bg-popover px-2 py-1 text-sm text-popover-foreground shadow-md"
            style={{ left: drag.x + 12, top: drag.y + 12 }}
          >
            <FileIcon name={drag.tab.name} className="size-3.5" />
            {tabLabel(drag.tab)}
          </div>
        </>,
        document.body
      )}
    </>
  )
}
