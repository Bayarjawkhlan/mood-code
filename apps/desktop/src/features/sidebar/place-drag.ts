import type { PointerEvent } from 'react'
import { trackPointerDrag } from '@/lib/drop-zones'
import type { DropMark } from './store'

// The browser sends a click after the drop; it must not fold or open the row.
let justDragged = false

export const isAfterPlaceDrag = () => justDragged

type PlaceDrag = {
  id: string
  // Rows a drop can land beside carry this data attribute with their id.
  attribute: string
  canLandOn: (id: string) => boolean
  onMark: (mark: DropMark | null) => void
  onPlace: (over: DropMark) => void
}

export const startPlaceDrag = (event: PointerEvent, { id, attribute, canLandOn, onMark, onPlace }: PlaceDrag) => {
  if (event.button !== 0) return
  let target: DropMark | null = null
  trackPointerDrag(event, {
    onMove: ({ clientX, clientY }) => {
      const row = document.elementFromPoint(clientX, clientY)?.closest(`[${attribute}]`)
      const overId = row?.getAttribute(attribute) ?? null
      if (!row || overId === null || overId === id || !canLandOn(overId)) target = null
      else {
        const box = row.getBoundingClientRect()
        target = { id: overId, side: clientY < box.top + box.height / 2 ? 'before' : 'after' }
      }
      onMark(target)
    },
    onDrop: () => {
      onMark(null)
      justDragged = true
      setTimeout(() => {
        justDragged = false
      })
      if (target) onPlace(target)
    },
    onCancel: () => onMark(null)
  })
}
