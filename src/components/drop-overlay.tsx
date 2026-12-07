import { createPortal } from 'react-dom'

import type { Box } from '@/lib/drop-zones'

type DropOverlayProps = { box: Box | null }

export const DropOverlay = ({ box }: DropOverlayProps) =>
  box
    ? createPortal(
        <div
          aria-hidden
          className="pointer-events-none fixed z-50 rounded-sm border border-ring/70 bg-ring/15 transition-[left,top,width,height] duration-100"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        />,
        document.body
      )
    : null
