import { firstUnpinned, isPinned } from './tabs'
import type { EditorGroup, TabRef } from './types'

export type CloseTarget =
  | { kind: 'tab'; ref: TabRef }
  | { kind: 'leave'; to: TabRef }
  | { kind: 'group'; groupId: string }
  | { kind: 'window' }

// ⌘W in the editor: the active tab, unless it is pinned, which only sends you to one that is not, else the empty focused group, else (IDE window only) the window once no tab is left.
export const closeTarget = (
  groups: ReadonlyArray<EditorGroup>,
  focusedGroupId: string,
  canCloseWindow: boolean
): CloseTarget | null => {
  const focused = groups.find((group) => group.id === focusedGroupId)
  const active = focused?.tabs.find((tab) => tab.id === focused.activeId)
  if (focused && active) {
    if (!isPinned(active)) return { kind: 'tab', ref: { groupId: focused.id, tabId: active.id } }
    const other = firstUnpinned(focused.tabs)
    return other && { kind: 'leave', to: { groupId: focused.id, tabId: other.id } }
  }
  if (focused?.tabs.length === 0 && groups.length > 1) return { kind: 'group', groupId: focused.id }
  if (!canCloseWindow) return null
  return groups.every((group) => group.tabs.length === 0) ? { kind: 'window' } : null
}
