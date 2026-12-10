import type { EditorGroup, TabRef } from './types'

export type CloseTarget = { kind: 'tab'; ref: TabRef } | { kind: 'group'; groupId: string } | { kind: 'window' }

// ⌘W in the editor: the active tab, else the empty focused group, else (IDE window only) the window once no tab is left.
export const closeTarget = (
  groups: ReadonlyArray<EditorGroup>,
  focusedGroupId: string,
  canCloseWindow: boolean
): CloseTarget | null => {
  const focused = groups.find((group) => group.id === focusedGroupId)
  const active = focused?.tabs.find((tab) => tab.id === focused.activeId)
  if (focused && active) return { kind: 'tab', ref: { groupId: focused.id, tabId: active.id } }
  if (focused?.tabs.length === 0 && groups.length > 1) return { kind: 'group', groupId: focused.id }
  if (!canCloseWindow) return null
  return groups.every((group) => group.tabs.length === 0) ? { kind: 'window' } : null
}
