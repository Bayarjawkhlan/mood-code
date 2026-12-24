import { create } from 'zustand'
import { baseName, isInside, joinPath, movedKeys, movedPath, relativeTo } from '@/features/files/paths'
import { useSettings } from '@/features/settings/store'
import type { DropSide } from '@/lib/drop-zones'
import type { MovedPath } from '@/lib/ipc'
import type { Bookmark } from './bookmark-places'
import { MAX_BOOKMARKED_FILES, MAX_CLOSED_TABS, MAX_EDITOR_GROUPS, MAX_RECENT_FILES } from './constants'
import { asKept, asUnpinned, fileTab, isPreview, movedId, openDocuments, placed, withPin } from './tabs'
import type {
  CloseRequest,
  ClosedTab,
  DiffTab,
  DiffVersus,
  DiskChange,
  DocumentTab,
  EditorGroup,
  EditorTab,
  TabDrag,
  TabMode,
  TabRef
} from './types'

// `index` counts positions in the target row without the moved tab; `side` places a group that does not exist yet.
export type TabDestination = { groupId: string; index?: number; side?: DropSide }

type OpenOptions = { isPreview?: boolean }

type EditorStore = {
  // One or two; the order is left to right.
  groups: Array<EditorGroup>
  focusedGroupId: string
  activePath: string | null
  // Keyed by document (tab id), so the copies of a file in both groups share it.
  dirty: Record<string, boolean>
  diskChanges: Record<string, DiskChange>
  // What the user chose instead of what the file says: an encoding opens it for reading only.
  encodings: Record<string, string>
  languages: Record<string, string>
  indents: Record<string, string>
  closing: CloseRequest | null
  // Most recently closed last, for reopening.
  closed: Array<ClosedTab>
  recent: Array<string>
  bookmarks: Record<string, ReadonlyArray<Bookmark>>
  bookmarksOpen: boolean
  quickOpen: boolean
  quickOpenQuery: string
  drag: TabDrag | null
  openFile: (path: string, options?: OpenOptions) => void
  openToSide: (path: string) => void
  openBehind: (path: string) => void
  openDiff: (root: string, relativePath: string, options?: OpenOptions) => void
  openCompare: (root: string, relativePath: string, originalPath: string) => void
  openVersus: (root: string, relativePath: string, versus: DiffVersus, options?: OpenOptions) => void
  openTab: (tab: EditorTab, index?: number) => void
  setExcerptFiles: (tabId: string, files: ReadonlyArray<string>) => void
  keepTab: (ref: TabRef) => void
  setPinned: (ref: TabRef, isPinned: boolean) => void
  removeTabs: (targets: ReadonlyArray<TabRef>) => void
  retargetTabs: (moves: ReadonlyArray<MovedPath>) => void
  showAsFile: (id: string, path: string) => void
  transferTab: (from: TabRef, to: TabDestination, mode: TabMode) => void
  reopenClosed: () => void
  setActive: (groupId: string, tabId: string) => void
  focusGroup: (groupId: string) => void
  closeGroup: (groupId: string) => void
  setDirty: (id: string, isDirty: boolean) => void
  setDiskChange: (id: string, change: DiskChange | null) => void
  setEncoding: (id: string, encoding: string | null) => void
  setLanguage: (id: string, language: string | null) => void
  setIndent: (id: string, indent: string | null) => void
  setBookmarks: (path: string, bookmarks: ReadonlyArray<Bookmark>) => void
  dropBookmarks: (isGone: (path: string) => boolean) => void
  setBookmarksOpen: (bookmarksOpen: boolean) => void
  setClosing: (closing: CloseRequest | null) => void
  setQuickOpen: (open: boolean, query?: string) => void
  setQuickOpenQuery: (query: string) => void
  setDiffView: (ref: TabRef, view: Partial<Pick<DiffTab, 'mode' | 'hideWhitespace'>>) => void
  setDrag: (drag: TabDrag | null) => void
}

let groupCount = 0

export const newGroupId = () => `group-${++groupCount}`

const emptyGroup = (id: string): EditorGroup => ({ id, tabs: [], activeId: null })

const tabIn = (group: EditorGroup, tabId: string | null) => group.tabs.find((tab) => tab.id === tabId)

type Unsaved = Pick<EditorStore, 'dirty' | 'diskChanges'>

const withTab = ({ dirty, diskChanges }: Unsaved, group: EditorGroup, tab: EditorTab, index?: number) =>
  placed(group, tab, { index, canReplace: ({ id }) => !dirty[id] && diskChanges[id] === undefined })

const withoutTab = (group: EditorGroup, tabId: string): EditorGroup => {
  const index = group.tabs.findIndex((tab) => tab.id === tabId)
  if (index === -1) return group
  const tabs = group.tabs.filter((tab) => tab.id !== tabId)
  const neighbour = tabs[Math.min(index, tabs.length - 1)]
  return { ...group, tabs, activeId: group.activeId === tabId ? (neighbour?.id ?? null) : group.activeId }
}

const openIds = (groups: ReadonlyArray<EditorGroup>) => new Set(openDocuments(groups).map((tab) => tab.id))

// An emptied group goes unless it is the last one; focus falls to a group that is left.
const settle = (groups: Array<EditorGroup>, focusedGroupId: string) => {
  const kept = groups.length > 1 ? groups.filter((group) => group.tabs.length > 0) : groups
  const fallback = groups.find((group) => group.id === focusedGroupId) ?? groups[0] ?? emptyGroup(newGroupId())
  const next = kept.length === groups.length ? groups : kept.length > 0 ? kept : [fallback]
  const focused = next.find((group) => group.id === focusedGroupId) ?? next[0] ?? fallback
  const active = tabIn(focused, focused.activeId)
  const activePath = active && active.kind !== 'excerpts' ? active.path : null
  return { groups: next, focusedGroupId: focused.id, activePath }
}

const asOpened = (tab: EditorTab, options?: OpenOptions): EditorTab =>
  options?.isPreview && useSettings.getState().editorPreviewTabs ? { ...tab, isPreview: true } : tab

type ByDocument = Pick<EditorStore, 'groups' | 'dirty' | 'diskChanges' | 'encodings' | 'languages' | 'indents'>

const withoutClosed = (state: ByDocument, groups: ReadonlyArray<EditorGroup>) => {
  const open = openIds(groups)
  const openOnly = <T>(byId: Record<string, T>) =>
    Object.keys(byId).every((id) => open.has(id))
      ? byId
      : Object.fromEntries(Object.entries(byId).filter(([id]) => open.has(id)))
  return {
    dirty: openOnly(state.dirty),
    diskChanges: openOnly(state.diskChanges),
    encodings: openOnly(state.encodings),
    languages: openOnly(state.languages),
    indents: openOnly(state.indents)
  }
}

const retargetedDocument = (tab: DocumentTab, moves: ReadonlyArray<MovedPath>): DocumentTab => {
  const path = movedPath(tab.path, moves)
  if (path === tab.path) return tab
  if (tab.kind === 'file') return { ...tab, id: path, path, name: baseName(path) }
  // Two versions from the past stay what they were.
  if (tab.versus?.modified) return tab
  const relative = isInside(tab.root, path) ? relativeTo(tab.root, path) : tab.relativePath
  return { ...tab, id: movedId(tab, path), path, name: baseName(path), relativePath: relative }
}

const retargeted = (tab: EditorTab, moves: ReadonlyArray<MovedPath>): EditorTab =>
  tab.kind === 'excerpts'
    ? { ...tab, files: tab.files.map((path) => movedPath(path, moves)) }
    : retargetedDocument(tab, moves)

const withChoice = (choices: Record<string, string>, id: string, choice: string | null) => {
  const { [id]: _before, ...others } = choices
  return choice === null ? others : { ...others, [id]: choice }
}

export const NO_BOOKMARKS: ReadonlyArray<Bookmark> = []

const FIRST_GROUP = emptyGroup(newGroupId())

export const useEditor = create<EditorStore>()((set, get) => ({
  groups: [FIRST_GROUP],
  focusedGroupId: FIRST_GROUP.id,
  activePath: null,
  dirty: {},
  diskChanges: {},
  encodings: {},
  languages: {},
  indents: {},
  closing: null,
  closed: [],
  recent: [],
  bookmarks: {},
  bookmarksOpen: false,
  quickOpen: false,
  quickOpenQuery: '',
  drag: null,
  openFile: (path, options) => get().openTab(asOpened(fileTab(path), options)),
  openToSide: (path) =>
    set((state) => {
      const tab = fileTab(path)
      const other = state.groups.find((group) => group.id !== state.focusedGroupId)
      if (other)
        return settle(
          state.groups.map((group) => (group === other ? withTab(state, group, tab) : group)),
          other.id
        )
      const created = withTab(state, emptyGroup(newGroupId()), tab)
      return settle([...state.groups, created], created.id)
    }),
  openBehind: (path) =>
    set((state) =>
      settle(
        state.groups.map((group) =>
          group.id === state.focusedGroupId
            ? { ...withTab(state, group, fileTab(path)), activeId: group.activeId }
            : group
        ),
        state.focusedGroupId
      )
    ),
  openDiff: (root, relativePath, options) => {
    const path = joinPath(root, relativePath)
    const { diffLayout, diffHideWhitespace } = useSettings.getState()
    const tab: DiffTab = {
      kind: 'diff',
      id: `diff:${path}`,
      path,
      name: baseName(path),
      root,
      relativePath,
      mode: diffLayout,
      hideWhitespace: diffHideWhitespace
    }
    get().openTab(asOpened(tab, options))
  },
  openCompare: (root, relativePath, originalPath) => {
    const path = joinPath(root, relativePath)
    const { diffLayout, diffHideWhitespace } = useSettings.getState()
    get().openTab({
      kind: 'diff',
      id: `compare ${originalPath}:${path}`,
      path,
      name: baseName(path),
      root,
      relativePath,
      mode: diffLayout,
      hideWhitespace: diffHideWhitespace,
      originalPath
    })
  },
  openVersus: (root, relativePath, versus, options) => {
    const path = joinPath(root, relativePath)
    const { diffLayout, diffHideWhitespace } = useSettings.getState()
    const { original, modified } = versus
    const tab: DiffTab = {
      kind: 'diff',
      id: modified ? `commit ${modified.rev}:${path}` : `versus ${original.rev}:${path}`,
      path,
      name: baseName(path),
      root,
      relativePath,
      mode: diffLayout,
      hideWhitespace: diffHideWhitespace,
      versus
    }
    get().openTab(asOpened(tab, options))
  },
  openTab: (tab, index) =>
    set((state) => {
      const groups = state.groups.map((group) =>
        group.id === state.focusedGroupId ? withTab(state, group, tab, index) : group
      )
      return { ...settle(groups, state.focusedGroupId), ...withoutClosed(state, groups) }
    }),
  setExcerptFiles: (tabId, files) => {
    const { groups: before, dirty, openBehind } = get()
    const isIt = (tab: EditorTab) => tab.id === tabId
    const held = openDocuments(before.map((group) => ({ tabs: group.tabs.filter(isIt) })))
    const others = openDocuments(before.map((group) => ({ tabs: group.tabs.filter((tab) => !isIt(tab)) })))
    // The tab may be all that holds the unsaved text of a file it will not show.
    for (const { id, path } of held)
      if (dirty[id] && !files.includes(path) && !others.some((tab) => tab.id === id)) openBehind(path)
    set((state) => {
      const groups = state.groups.map((group) => ({
        ...group,
        tabs: group.tabs.map((tab) => (tab.id === tabId && tab.kind === 'excerpts' ? { ...tab, files } : tab))
      }))
      return { groups, ...withoutClosed(state, groups) }
    })
  },
  keepTab: ({ groupId, tabId }) =>
    set((state) => ({
      groups: state.groups.map((group) =>
        group.id === groupId
          ? { ...group, tabs: group.tabs.map((tab) => (tab.id === tabId ? asKept(tab) : tab)) }
          : group
      )
    })),
  setPinned: ({ groupId, tabId }, isOn) =>
    set((state) => ({
      groups: state.groups.map((group) => (group.id === groupId ? withPin(group, tabId, isOn) : group))
    })),
  removeTabs: (targets) =>
    set((state) => {
      const removed: Array<ClosedTab> = []
      const groups = state.groups.map((group) =>
        targets.reduce((next, target) => {
          const tab = target.groupId === group.id ? tabIn(next, target.tabId) : undefined
          if (!tab) return next
          removed.push({ tab: asKept(tab), index: next.tabs.indexOf(tab) })
          return withoutTab(next, tab.id)
        }, group)
      )
      if (removed.length === 0) return state
      const open = openIds(groups)
      const gone = new Map(
        removed.filter(({ tab }) => tab.kind !== 'excerpts' && !open.has(tab.id)).map((item) => [item.tab.id, item])
      )
      const closed = [...state.closed.filter(({ tab }) => !gone.has(tab.id)), ...gone.values()].slice(-MAX_CLOSED_TABS)
      return { ...settle(groups, state.focusedGroupId), ...withoutClosed(state, groups), closed }
    }),
  retargetTabs: (moves) =>
    set((state) => {
      const groups = state.groups.map((group) => {
        const tabs = group.tabs.map((tab) => retargeted(tab, moves))
        const active = group.tabs.findIndex((tab) => tab.id === group.activeId)
        return { ...group, tabs, activeId: tabs[active]?.id ?? group.activeId }
      })
      const open = new Map(openDocuments(state.groups).map((tab) => [tab.id, tab]))
      const withNewIds = <T>(byId: Record<string, T>) =>
        Object.fromEntries(
          Object.entries(byId).map(([id, value]) => {
            const tab = open.get(id)
            return [tab ? retargetedDocument(tab, moves).id : id, value]
          })
        )
      const dirty = withNewIds(state.dirty)
      const diskChanges = withNewIds(state.diskChanges)
      const encodings = withNewIds(state.encodings)
      const languages = withNewIds(state.languages)
      const indents = withNewIds(state.indents)
      const closed = state.closed.map(({ tab, index }) => ({ tab: retargeted(tab, moves), index }))
      const recent = state.recent.map((path) => movedPath(path, moves))
      return {
        ...settle(groups, state.focusedGroupId),
        dirty,
        diskChanges,
        encodings,
        languages,
        indents,
        closed,
        recent,
        bookmarks: movedKeys(state.bookmarks, moves)
      }
    }),
  showAsFile: (id, path) =>
    set((state) => {
      const groups = state.groups.map((group) => {
        if (!tabIn(group, id)) return group
        const hasFile = tabIn(group, path) !== undefined
        const tabs = group.tabs.flatMap((tab) =>
          tab.id !== id ? [tab] : hasFile ? [] : [{ ...fileTab(path), isPinned: tab.isPinned }]
        )
        return { ...group, tabs, activeId: group.activeId === id ? path : group.activeId }
      })
      const { [id]: _before, ...dirty } = state.dirty
      return { ...settle(groups, state.focusedGroupId), dirty }
    }),
  transferTab: (from, to, wanted) =>
    set((state) => {
      const source = state.groups.find((group) => group.id === from.groupId)
      const tab = source ? tabIn(source, from.tabId) : undefined
      if (!tab) return state
      // One editor keeps its undo steps and its place, so there is never a second one of it.
      const mode = tab.kind === 'excerpts' ? 'move' : wanted
      const moved = mode === 'move' ? asKept(tab) : asUnpinned(asKept(tab))
      let groups = state.groups
      if (!groups.some((group) => group.id === to.groupId)) {
        if (groups.length >= MAX_EDITOR_GROUPS) return state
        const created = emptyGroup(to.groupId)
        groups = to.side === 'left' ? [created, ...groups] : [...groups, created]
      }
      groups = groups.map((group) => {
        const rest = mode === 'move' && group.id === from.groupId ? withoutTab(group, tab.id) : group
        return group.id === to.groupId ? withTab(state, rest, moved, to.index) : rest
      })
      // A tab dragged over the pinned ones stays where it is, and asks again with every move of the pointer.
      const isSame = groups.every((group, index) => {
        const before = state.groups[index]?.tabs
        return before?.length === group.tabs.length && group.tabs.every((item, at) => item === before[at])
      })
      return isSame && state.focusedGroupId === to.groupId ? state : settle(groups, to.groupId)
    }),
  reopenClosed: () => {
    const last = get().closed.at(-1)
    if (!last) return
    set((state) => ({ closed: state.closed.slice(0, -1) }))
    get().openTab(last.tab, last.index)
  },
  setActive: (groupId, tabId) =>
    set((state) => {
      const groups = state.groups.map((group) =>
        group.id === groupId && tabIn(group, tabId) ? { ...group, activeId: tabId } : group
      )
      return settle(groups, groupId)
    }),
  closeGroup: (groupId) =>
    set((state) => {
      const target = state.groups.find((group) => group.id === groupId)
      if (!target || target.tabs.length > 0 || state.groups.length < 2) return state
      return settle(
        state.groups.filter((group) => group !== target),
        state.focusedGroupId
      )
    }),
  focusGroup: (groupId) => set((state) => (state.focusedGroupId === groupId ? state : settle(state.groups, groupId))),
  setDirty: (id, isDirty) =>
    set((state) => {
      if (state.dirty[id] === isDirty) return state
      const dirty = { ...state.dirty, [id]: isDirty }
      const hasPreview =
        isDirty && state.groups.some((group) => group.tabs.some((tab) => tab.id === id && isPreview(tab)))
      if (!hasPreview) return { dirty }
      const groups = state.groups.map((group) => ({
        ...group,
        tabs: group.tabs.map((tab) => (tab.id === id ? asKept(tab) : tab))
      }))
      return { dirty, groups }
    }),
  setDiskChange: (id, change) =>
    set((state) => {
      const { [id]: before, ...others } = state.diskChanges
      if (change === null) return before === undefined ? state : { diskChanges: others }
      const isSame = before !== undefined && JSON.stringify(before) === JSON.stringify(change)
      return isSame ? state : { diskChanges: { ...others, [id]: change } }
    }),
  setEncoding: (id, encoding) => set((state) => ({ encodings: withChoice(state.encodings, id, encoding) })),
  setLanguage: (id, language) => set((state) => ({ languages: withChoice(state.languages, id, language) })),
  setIndent: (id, indent) => set((state) => ({ indents: withChoice(state.indents, id, indent) })),
  setBookmarks: (path, bookmarks) =>
    set((state) => {
      if ((state.bookmarks[path] ?? NO_BOOKMARKS) === bookmarks) return state
      const { [path]: _before, ...others } = state.bookmarks
      if (bookmarks.length === 0) return { bookmarks: others }
      // The file changed last stands last, so the ones left alone longest go first.
      const kept = Object.entries(others).slice(1 - MAX_BOOKMARKED_FILES)
      return { bookmarks: { ...Object.fromEntries(kept), [path]: bookmarks } }
    }),
  dropBookmarks: (isGone) =>
    set((state) => ({
      bookmarks: Object.fromEntries(Object.entries(state.bookmarks).filter(([path]) => !isGone(path)))
    })),
  setBookmarksOpen: (bookmarksOpen) => set({ bookmarksOpen }),
  setClosing: (closing) => set({ closing }),
  setQuickOpen: (quickOpen, quickOpenQuery = '') => set({ quickOpen, quickOpenQuery }),
  setQuickOpenQuery: (quickOpenQuery) => set({ quickOpenQuery }),
  setDiffView: (ref, view) =>
    set((state) => ({
      groups: state.groups.map((group) =>
        group.id === ref.groupId
          ? {
              ...group,
              tabs: group.tabs.map((tab) => (tab.kind === 'diff' && tab.id === ref.tabId ? { ...tab, ...view } : tab))
            }
          : group
      )
    })),
  setDrag: (drag) => set({ drag })
}))

useEditor.subscribe(({ activePath, recent }, previous) => {
  if (activePath === null || activePath === previous.activePath || recent[0] === activePath) return
  const others = recent.filter((path) => path !== activePath)
  useEditor.setState({ recent: [activePath, ...others].slice(0, MAX_RECENT_FILES) })
})

export const groupOf = (groupId: string) => useEditor.getState().groups.find((group) => group.id === groupId)

export const useHasTabs = () => useEditor((state) => state.groups.some((group) => group.tabs.length > 0))
