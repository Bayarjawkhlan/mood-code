import { NAV_ITEMS } from './constants'
import type { NavItemId, SidebarItemPref } from './types'

const NAV_IDS: ReadonlyArray<NavItemId> = NAV_ITEMS.map((item) => item.id)

export const DEFAULT_SIDEBAR_ITEMS: ReadonlyArray<SidebarItemPref> = NAV_ITEMS.map(({ id, pinned }) => ({ id, pinned }))

const isAvailable = (id: NavItemId) => NAV_ITEMS.some((item) => item.id === id && item.available)

const isNavId = (value: unknown): value is NavItemId => NAV_IDS.some((id) => id === value)

// Items added after the order was saved go in at their default place, after the saved item before them.
export const parseSidebarItems = (raw: unknown): Array<SidebarItemPref> => {
  const items: Array<SidebarItemPref> = []
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry !== 'object' || entry === null) continue
      const { id, pinned } = entry as Record<string, unknown>
      if (!isNavId(id) || items.some((item) => item.id === id)) continue
      const fallback = DEFAULT_SIDEBAR_ITEMS.find((item) => item.id === id)?.pinned ?? false
      items.push({ id, pinned: typeof pinned === 'boolean' ? pinned : fallback })
    }
  }
  DEFAULT_SIDEBAR_ITEMS.forEach((item, index) => {
    if (items.some((saved) => saved.id === item.id)) return
    const before = DEFAULT_SIDEBAR_ITEMS.slice(0, index).findLast((earlier) =>
      items.some((saved) => saved.id === earlier.id)
    )
    const at = before ? items.findIndex((saved) => saved.id === before.id) + 1 : 0
    items.splice(at, 0, { ...item })
  })
  return items
}

export const pinnedItems = (items: ReadonlyArray<SidebarItemPref>) =>
  items.filter((item) => item.pinned && isAvailable(item.id)).map((item) => item.id)

export const unpinnedItems = (items: ReadonlyArray<SidebarItemPref>) =>
  items.filter((item) => !item.pinned && isAvailable(item.id)).map((item) => item.id)

export const setItemPinned = (items: ReadonlyArray<SidebarItemPref>, id: NavItemId, pinned: boolean) =>
  items.map((item) => (item.id === id ? { ...item, pinned } : item))

// Moves among the visible items of the same group; hidden items keep their slots.
export const moveItem = (items: ReadonlyArray<SidebarItemPref>, id: NavItemId, by: -1 | 1) => {
  const item = items.find((candidate) => candidate.id === id)
  if (!item) return [...items]
  const group = items.filter((candidate) => candidate.pinned === item.pinned && isAvailable(candidate.id))
  const target = group[group.findIndex((candidate) => candidate.id === id) + by]
  return target ? placeItem(items, id, target.id, by === -1 ? 'before' : 'after') : [...items]
}

export const placeItem = (
  items: ReadonlyArray<SidebarItemPref>,
  id: NavItemId,
  targetId: NavItemId,
  side: 'before' | 'after'
) => {
  const item = items.find((candidate) => candidate.id === id)
  if (!item || id === targetId) return [...items]
  const rest = items.filter((candidate) => candidate.id !== id)
  const at = rest.findIndex((candidate) => candidate.id === targetId)
  if (at === -1) return [...items]
  rest.splice(side === 'before' ? at : at + 1, 0, item)
  return rest
}
