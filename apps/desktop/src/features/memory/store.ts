import { create } from 'zustand'
import type { ProjectId, Thread } from '@/features/workspace/types'
import type { MemoryChange, MemoryChangeKind } from '@/lib/ipc'
import type { FolderId, MemorySettings, MemorySnapshot, NoteDraft, VaultView } from './types'

const DEFAULTS: MemorySettings = {
  enabled: true,
  vaultDir: null,
  curatorInstanceId: null,
  curatorModel: '',
  disabledProjects: [],
  checkedAt: {},
  pageSeenAt: 0
}

type MemoryStore = MemorySettings & {
  vault: VaultView | null
  // Bumped when an agent or the curator changes the vault, so an open Memory page reloads it.
  revision: number
  selectedPath: string | null
  selectedFolder: FolderId
  draft: NoteDraft | null
  // Changes with every new draft, so the editor starts over even when one edit replaces another.
  draftKey: number
  query: string
  collapsed: Array<FolderId>
  // `pageSeenAt` as it was when the page opened, so this visit still shows the dots.
  dotsSince: number
  seenPaths: Array<string>
  update: (patch: Partial<MemorySettings>) => void
  setProjectEnabled: (projectId: ProjectId, enabled: boolean) => void
  markChecked: (threadId: string, at: number) => void
  bumpRevision: () => void
  markPageOpened: (now: number) => void
  selectNote: (path: string, folder: FolderId) => void
  selectFolder: (folder: FolderId) => void
  setDraft: (draft: NoteDraft | null) => void
  setQuery: (query: string) => void
  toggleFolder: (folder: FolderId) => void
}

export const useMemory = create<MemoryStore>()((set) => ({
  ...DEFAULTS,
  vault: null,
  revision: 0,
  selectedPath: null,
  selectedFolder: 'me',
  draft: null,
  draftKey: 0,
  query: '',
  collapsed: [],
  dotsSince: 0,
  seenPaths: [],
  update: (patch) => set(patch),
  setProjectEnabled: (projectId, enabled) =>
    set((state) => ({
      disabledProjects: enabled
        ? state.disabledProjects.filter((id) => id !== projectId)
        : [...new Set([...state.disabledProjects, projectId])]
    })),
  markChecked: (threadId, at) => set((state) => ({ checkedAt: { ...state.checkedAt, [threadId]: at } })),
  bumpRevision: () => set((state) => ({ revision: state.revision + 1 })),
  markPageOpened: (now) => set((state) => ({ dotsSince: state.pageSeenAt, pageSeenAt: now, seenPaths: [] })),
  selectNote: (path, folder) =>
    set((state) => ({
      selectedPath: path,
      selectedFolder: folder,
      draft: null,
      collapsed: state.collapsed.filter((id) => id !== folder),
      seenPaths: state.seenPaths.includes(path) ? state.seenPaths : [...state.seenPaths, path]
    })),
  selectFolder: (folder) =>
    set((state) => ({ selectedFolder: folder, collapsed: state.collapsed.filter((id) => id !== folder) })),
  setDraft: (draft) => set((state) => ({ draft, draftKey: state.draftKey + 1 })),
  setQuery: (query) => set({ query }),
  toggleFolder: (folder) =>
    set((state) => ({
      collapsed: state.collapsed.includes(folder)
        ? state.collapsed.filter((id) => id !== folder)
        : [...state.collapsed, folder]
    }))
}))

export const PERSISTED_MEMORY_KEYS = [
  'enabled',
  'vaultDir',
  'curatorInstanceId',
  'curatorModel',
  'disabledProjects',
  'checkedAt',
  'pageSeenAt'
] as const satisfies ReadonlyArray<keyof MemorySettings>

export const memorySnapshot = (): MemorySnapshot => {
  const state = useMemory.getState()
  return {
    enabled: state.enabled,
    vaultDir: state.vaultDir,
    curatorInstanceId: state.curatorInstanceId,
    curatorModel: state.curatorModel,
    disabledProjects: state.disabledProjects,
    checkedAt: state.checkedAt,
    pageSeenAt: state.pageSeenAt
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const stringOrNull = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null)

// Check times of deleted threads are dropped, so the map does not grow forever.
export const hydrateMemory = (raw: unknown, threads: ReadonlyArray<Thread>) => {
  if (!isRecord(raw)) return
  const known = new Set(threads.map((thread) => thread.id))
  const checked = isRecord(raw.checkedAt) ? raw.checkedAt : {}
  useMemory.setState({
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULTS.enabled,
    vaultDir: stringOrNull(raw.vaultDir),
    curatorInstanceId: stringOrNull(raw.curatorInstanceId),
    curatorModel: typeof raw.curatorModel === 'string' ? raw.curatorModel : DEFAULTS.curatorModel,
    disabledProjects: Array.isArray(raw.disabledProjects)
      ? raw.disabledProjects.filter((id): id is ProjectId => typeof id === 'string')
      : [],
    checkedAt: Object.fromEntries(
      Object.entries(checked).filter(
        (entry): entry is [string, number] =>
          known.has(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1])
      )
    ),
    pageSeenAt:
      typeof raw.pageSeenAt === 'number' && Number.isFinite(raw.pageSeenAt) ? raw.pageSeenAt : DEFAULTS.pageSeenAt
  })
}

const CHANGE_KINDS: ReadonlyArray<MemoryChangeKind> = ['added', 'updated', 'removed']

const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

export const parseMemoryChange = (raw: unknown): MemoryChange | null => {
  if (!isRecord(raw) || !isRecord(raw.undo)) return null
  const { undo } = raw
  const kind = CHANGE_KINDS.find((candidate) => candidate === raw.kind)
  if (!kind || typeof raw.path !== 'string' || typeof undo.path !== 'string' || typeof undo.index !== 'string') {
    return null
  }
  return {
    kind,
    label: typeof raw.label === 'string' ? raw.label : raw.path,
    path: raw.path,
    undo: {
      path: undo.path,
      previous: textOrNull(undo.previous),
      index: undo.index,
      lineBefore: textOrNull(undo.lineBefore),
      lineAfter: textOrNull(undo.lineAfter)
    }
  }
}
