import { useNavigate } from '@tanstack/react-router'
import { create } from 'zustand'
import { newId } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { boxOf, dropZoneAt, halfOf, trackPointerDrag } from '@/lib/drop-zones'
import type { Box } from '@/lib/drop-zones'
import { splitsFit } from './fit'
import { useSplits } from './store'
import type { Split, ThreadDrag, ThreadDropTarget } from './types'

export const useThreadDrag = create<{ drag: ThreadDrag | null }>()(() => ({ drag: null }))

type DropHit = { target: ThreadDropTarget | null; overlay: Box | null }

const NO_HIT: DropHit = { target: null, overlay: null }

const shownIndex = (splits: Array<Split>, threadId: string) =>
  splits.findIndex((split) => !split.page && split.threadId === threadId)

const hitAt = (threadId: string, x: number, y: number): DropHit => {
  const element = document.elementFromPoint(x, y)
  const area = element?.closest('[data-thread-area]')
  if (!element || !area) return NO_HIT
  const pane = element.closest<HTMLElement>('[data-split-index]')
  if (!pane) {
    return area.querySelector('[data-split-index]') ? NO_HIT : { target: { kind: 'show' }, overlay: boxOf(area) }
  }
  const index = Number(pane.dataset.splitIndex)
  const { splits, areaWidth } = useSplits.getState()
  const box = boxOf(pane)
  const isOwn = shownIndex(splits, threadId) === index
  const zone = isOwn || !splitsFit(splits.length + 1, areaWidth) ? 'center' : dropZoneAt(box, x)
  if (zone === 'center') return { target: { kind: 'split', index }, overlay: box }
  return { target: { kind: 'new', index, side: zone }, overlay: halfOf(box, zone) }
}

// A thread shows in one split only, so dropping it elsewhere closes the split that showed it first.
const dropThread = (threadId: string, target: ThreadDropTarget, show: () => void) => {
  const shownAt = shownIndex(useSplits.getState().splits, threadId)
  if (target.kind === 'show' || shownAt === target.index) {
    show()
    return
  }
  // Splits may have changed since the hit was measured; closing first would then lose the thread's split.
  if (!useSplits.getState().splits[target.index]) return
  let index = target.index
  if (shownAt !== -1) {
    useSplits.getState().close(shownAt)
    if (shownAt < index) index -= 1
  }
  const { splits } = useSplits.getState()
  const current = splits[index]
  if (!current) return
  if (target.kind === 'split') {
    useSplits.setState({
      focused: index,
      splits: splits.map((split, at) =>
        at === index ? { id: split.id, size: split.size, threadId, subId: null } : split
      )
    })
    return
  }
  const at = target.side === 'left' ? index : index + 1
  const size = current.size / 2
  const resized = splits.map((split) => (split.id === current.id ? { ...split, size } : split))
  const added: Split = { id: newId(), threadId, subId: null, size }
  useSplits.setState({ splits: [...resized.slice(0, at), added, ...resized.slice(at)], focused: at })
}

// The release that ends a drag must not also click the row it started on, even after Escape cancelled the drag.
const swallowNextClick = () => {
  const swallow = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  const stop = () => {
    window.removeEventListener('click', swallow, true)
    window.removeEventListener('pointerdown', stop, true)
  }
  window.addEventListener('click', swallow, true)
  window.addEventListener('pointerdown', stop, true)
  window.addEventListener('pointerup', () => setTimeout(stop), { capture: true, once: true })
}

export const useThreadDragStart = (thread: Thread) => {
  const navigate = useNavigate()

  return (event: React.PointerEvent) => {
    if (event.button !== 0) return
    const threadId = thread.id
    const title = thread.title
    const show = () => void navigate({ to: '/threads/$threadId', params: { threadId } })
    let hit = NO_HIT
    trackPointerDrag(event, {
      onStart: swallowNextClick,
      onMove: ({ clientX, clientY }) => {
        hit = hitAt(threadId, clientX, clientY)
        useThreadDrag.setState({ drag: { title, x: clientX, y: clientY, overlay: hit.overlay } })
      },
      onDrop: () => {
        useThreadDrag.setState({ drag: null })
        if (hit.target) dropThread(threadId, hit.target, show)
      },
      onCancel: () => useThreadDrag.setState({ drag: null })
    })
  }
}
