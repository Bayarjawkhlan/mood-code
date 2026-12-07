export type DropSide = 'left' | 'right'

export type DropZone = DropSide | 'center'

export type Box = { left: number; top: number; width: number; height: number }

export const EDGE_SHARE = 0.2

const DRAG_THRESHOLD = 4

export const boxOf = (element: Element): Box => {
  const { left, top, width, height } = element.getBoundingClientRect()
  return { left, top, width, height }
}

export const dropZoneAt = (box: Box, x: number, edgeShare = EDGE_SHARE): DropZone => {
  const edge = box.width * edgeShare
  if (x < box.left + edge) return 'left'
  if (x > box.left + box.width - edge) return 'right'
  return 'center'
}

export const halfOf = (box: Box, side: DropSide): Box => ({
  ...box,
  left: side === 'left' ? box.left : box.left + box.width / 2,
  width: box.width / 2
})

export type PointerStart = { clientX: number; clientY: number; pointerId: number }

type PointerDragHandlers = {
  onStart?: (event: PointerEvent) => void
  onMove: (event: PointerEvent) => void
  onDrop: (event: PointerEvent) => void
  onCancel: () => void
}

// Starts tracking on a pointerdown; nothing is called until the pointer moves past the threshold. Escape, a lost
// pointer or the window losing focus cancels.
export const trackPointerDrag = (down: PointerStart, handlers: PointerDragHandlers) => {
  let isDragging = false
  const previousUserSelect = document.body.style.userSelect

  const stop = () => {
    window.removeEventListener('pointermove', handleMove, true)
    window.removeEventListener('pointerup', handleUp, true)
    window.removeEventListener('pointercancel', handleCancel, true)
    window.removeEventListener('keydown', handleKey, true)
    window.removeEventListener('blur', handleCancel)
    document.body.style.userSelect = previousUserSelect
    document.body.style.cursor = ''
  }

  const handleMove = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return
    if (!isDragging) {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_THRESHOLD) return
      isDragging = true
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'grabbing'
      handlers.onStart?.(event)
    }
    handlers.onMove(event)
  }

  const handleUp = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return
    stop()
    if (isDragging) handlers.onDrop(event)
  }

  const handleCancel = () => {
    stop()
    if (isDragging) handlers.onCancel()
  }

  const handleKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !isDragging) return
    event.preventDefault()
    event.stopPropagation()
    handleCancel()
  }

  window.addEventListener('pointermove', handleMove, true)
  window.addEventListener('pointerup', handleUp, true)
  window.addEventListener('pointercancel', handleCancel, true)
  window.addEventListener('keydown', handleKey, true)
  window.addEventListener('blur', handleCancel)
}
