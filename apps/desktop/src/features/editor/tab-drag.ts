import { boxOf, dropZoneAt, halfOf, trackPointerDrag } from '@/lib/drop-zones'
import type { Box, DropSide, PointerStart } from '@/lib/drop-zones'
import { moveSlot } from './buffers'
import { MAX_EDITOR_GROUPS } from './constants'
import { groupOf, newGroupId, useEditor } from './store'
import type { TabDestination } from './store'
import type { DragTarget, TabDrag, TabRef } from './types'

const moveTab = (from: TabRef, to: TabDestination) => {
  moveSlot(from.tabId, from.groupId, to.groupId)
  useEditor.getState().transferTab(from, to, 'move')
}

type EdgeTarget = { kind: 'existing'; groupId: string } | { kind: 'new'; side: DropSide }

// The group on that side, or a new one; null when the tab would land where it already is.
const edgeTarget = (from: TabRef, side: DropSide): EdgeTarget | null => {
  const { groups } = useEditor.getState()
  if (groups.length < MAX_EDITOR_GROUPS) {
    return (groupOf(from.groupId)?.tabs.length ?? 0) > 1 ? { kind: 'new', side } : null
  }
  const target = side === 'left' ? groups[0] : groups.at(-1)
  return target && target.id !== from.groupId ? { kind: 'existing', groupId: target.id } : null
}

type DropHit = Pick<TabDrag, 'target' | 'overlay' | 'marker'>

const NO_HIT: DropHit = { target: null, overlay: null, marker: null }

const insertMarker = (row: Element, others: ReadonlyArray<Element>, index: number): Box => {
  const rowBox = boxOf(row)
  const after = others[index]?.getBoundingClientRect()
  const before = others[index - 1]?.getBoundingClientRect()
  const x = after?.left ?? before?.right ?? rowBox.left
  return { left: x - 1, top: rowBox.top, width: 2, height: rowBox.height }
}

const hitAt = (from: TabRef, x: number, y: number): DropHit => {
  const element = document.elementFromPoint(x, y)
  const panel = element?.closest('[data-editor-panel]')
  if (!element || !panel) return NO_HIT
  const row = element.closest<HTMLElement>('[data-tab-row]')
  const rowGroupId = row?.dataset.tabRow
  if (row && rowGroupId) {
    const isOwnRow = rowGroupId === from.groupId
    const others = [...row.querySelectorAll<HTMLElement>('[data-tab-id]')].filter(
      (tab) => !(isOwnRow && tab.dataset.tabId === from.tabId)
    )
    const index = others.filter((tab) => {
      const box = tab.getBoundingClientRect()
      return box.left + box.width / 2 < x
    }).length
    const marker = isOwnRow ? null : insertMarker(row, others, index)
    return { target: { kind: 'row', groupId: rowGroupId, index }, overlay: null, marker }
  }
  const panelBox = boxOf(panel)
  const zone = dropZoneAt(panelBox, x)
  if (zone !== 'center') {
    const to = edgeTarget(from, zone)
    if (!to) return NO_HIT
    const pane = to.kind === 'existing' ? panel.querySelector(`[data-editor-group="${to.groupId}"]`) : null
    return { target: { kind: 'split', side: zone }, overlay: pane ? boxOf(pane) : halfOf(panelBox, zone), marker: null }
  }
  const pane = element.closest<HTMLElement>('[data-editor-group]')
  const groupId = pane?.dataset.editorGroup
  if (!pane || !groupId || groupId === from.groupId) return NO_HIT
  return { target: { kind: 'group', groupId }, overlay: boxOf(pane), marker: null }
}

const indexIn = (ref: TabRef) => groupOf(ref.groupId)?.tabs.findIndex((tab) => tab.id === ref.tabId) ?? -1

const dropTab = (from: TabRef, target: DragTarget | null, startIndex: number) => {
  if (target === null) {
    if (indexIn(from) !== startIndex) moveTab(from, { groupId: from.groupId, index: startIndex })
    return
  }
  switch (target.kind) {
    case 'row':
      if (target.groupId !== from.groupId) moveTab(from, { groupId: target.groupId, index: target.index })
      return
    case 'group':
      moveTab(from, { groupId: target.groupId })
      return
    case 'split': {
      const to = edgeTarget(from, target.side)
      if (to?.kind === 'existing') moveTab(from, { groupId: to.groupId })
      else if (to?.kind === 'new') moveTab(from, { groupId: newGroupId(), side: to.side })
    }
  }
}

// Within its own row the tab moves live; every other drop waits for the release.
export const startTabDrag = (down: PointerStart, from: TabRef) => {
  const tab = groupOf(from.groupId)?.tabs.find((item) => item.id === from.tabId)
  if (!tab) return
  const startIndex = indexIn(from)
  const { setDrag } = useEditor.getState()
  let hit = NO_HIT
  trackPointerDrag(down, {
    onMove: (event) => {
      hit = hitAt(from, event.clientX, event.clientY)
      const { target } = hit
      if (target?.kind === 'row' && target.groupId === from.groupId && indexIn(from) !== target.index) {
        moveTab(from, { groupId: from.groupId, index: target.index })
      }
      setDrag({ from, tab, startIndex, ...hit, x: event.clientX, y: event.clientY })
    },
    onDrop: () => {
      setDrag(null)
      dropTab(from, hit.target, startIndex)
    },
    onCancel: () => {
      setDrag(null)
      dropTab(from, null, startIndex)
    }
  })
}
