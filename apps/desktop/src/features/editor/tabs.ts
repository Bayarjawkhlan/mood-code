import { baseName, isInside } from '@/features/files/paths'
import type { DocumentTab, EditorGroup, EditorTab } from './types'

export const isPreview = (tab: EditorTab) => tab.isPreview === true

export const isPinned = (tab: EditorTab) => tab.isPinned === true

export const fileTab = (path: string): DocumentTab => ({ kind: 'file', id: path, path, name: baseName(path) })

export const documentsIn = (tab: EditorTab): ReadonlyArray<DocumentTab> =>
  tab.kind === 'excerpts' ? tab.files.map(fileTab) : [tab]

// Each once, however many tabs show it.
export const openDocuments = (groups: ReadonlyArray<Pick<EditorGroup, 'tabs'>>): Array<DocumentTab> => {
  const documents = groups.flatMap((group) => group.tabs).flatMap(documentsIn)
  return [...new Map(documents.toReversed().map((tab) => [tab.id, tab])).values()].toReversed()
}

export const hasAny = (tab: EditorTab, byId: Readonly<Record<string, unknown>>) =>
  documentsIn(tab).some(({ id }) => Boolean(byId[id]))

const pinnedCount = (tabs: ReadonlyArray<EditorTab>) => tabs.filter(isPinned).length

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

export const asKept = (tab: EditorTab): EditorTab => {
  if (!isPreview(tab)) return tab
  const { isPreview: _was, ...rest } = tab
  return rest
}

export const asUnpinned = (tab: EditorTab): EditorTab => {
  if (!isPinned(tab)) return tab
  const { isPinned: _was, ...rest } = tab
  return rest
}

const insert = (tabs: ReadonlyArray<EditorTab>, tab: EditorTab, index: number) => {
  const pinned = pinnedCount(tabs)
  const at = isPinned(tab) ? clamp(index, 0, pinned) : clamp(index, pinned, tabs.length)
  return [...tabs.slice(0, at), tab, ...tabs.slice(at)]
}

type Placing = { index?: number; canReplace: (tab: EditorTab) => boolean }

export const placed = (group: EditorGroup, tab: EditorTab, { index, canReplace }: Placing): EditorGroup => {
  const there = group.tabs.find((item) => item.id === tab.id)
  if (there) {
    const tabs = isPreview(tab) ? group.tabs : group.tabs.map((item) => (item === there ? asKept(item) : item))
    return { ...group, tabs, activeId: tab.id }
  }
  if (!isPreview(tab)) {
    return { ...group, tabs: insert(group.tabs, tab, index ?? group.tabs.length), activeId: tab.id }
  }
  const before = group.tabs.findIndex(isPreview)
  const shown = group.tabs[before]
  if (shown && canReplace(shown)) return { ...group, tabs: group.tabs.with(before, tab), activeId: tab.id }
  const tabs = group.tabs.map(asKept)
  return { ...group, tabs: insert(tabs, tab, index ?? tabs.length), activeId: tab.id }
}

export const withPin = (group: EditorGroup, tabId: string, isOn: boolean): EditorGroup => {
  const tab = group.tabs.find((item) => item.id === tabId)
  if (!tab || isPinned(tab) === isOn) return group
  const others = group.tabs.filter((item) => item !== tab)
  const next = isOn ? { ...asKept(tab), isPinned: true } : asUnpinned(tab)
  return { ...group, tabs: insert(others, next, pinnedCount(others)) }
}

export const firstUnpinned = (tabs: ReadonlyArray<EditorTab>) => tabs.find((tab) => !isPinned(tab)) ?? null

// What was read from a file may break the rules the store keeps.
export const tidied = (tabs: ReadonlyArray<EditorTab>): Array<EditorTab> => {
  const first = tabs.find((tab) => isPreview(tab) && !isPinned(tab))
  const valid = tabs.map((tab) => (tab === first ? tab : asKept(tab)))
  return [...valid.filter(isPinned), ...valid.filter((tab) => !isPinned(tab))]
}

// A compare tab's id ends in its own path as well, after what it is compared with.
export const movedId = ({ kind, id, path }: Pick<DocumentTab, 'kind' | 'id' | 'path'>, target: string) => {
  if (kind === 'file') return target
  return /^(?:versus|compare) /.test(id) && id.endsWith(path) ? id.slice(0, -path.length) + target : `diff:${target}`
}

export const tabsUnder = (groups: ReadonlyArray<EditorGroup>, paths: ReadonlyArray<string>) =>
  groups.flatMap((group) =>
    group.tabs
      .filter((tab) => tab.kind !== 'excerpts' && paths.some((path) => isInside(path, tab.path)))
      .map((tab) => ({ groupId: group.id, tabId: tab.id }))
  )
