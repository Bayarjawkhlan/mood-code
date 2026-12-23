import { create } from 'zustand'
import type { ProjectId, Thread } from '@/features/workspace/types'
import type { MemoryChange, MemoryChangeKind } from '@/lib/ipc'
import { GRAPH_DEFAULTS, NOTE_GRAPH_STEPS, NOTE_SECTIONS } from './constants'
import { parseGraphPositions, parseGraphSettings } from './graph'
import type {
  FolderId,
  GraphPositions,
  GraphSettings,
  GraphView,
  MemorySettings,
  MemorySnapshot,
  MemoryView,
  NoteDraft,
  NoteSection,
  VaultView
} from './types'

const DEFAULTS: MemorySettings = {
  enabled: true,
  vaultDir: null,
  curatorInstanceId: null,
  curatorModel: '',
  disabledProjects: [],
  privateProjects: [],
  closedPaths: {},
  checkedAt: {},
  soulsDrafted: [],
  pageSeenAt: 0,
  view: 'notes',
  graph: GRAPH_DEFAULTS,
  positions: {},
  noteGraphSteps: 1,
  folded: []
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
  // A note opened from the graph fills the page until it closes; `view` stays as chosen.
  isFullPage: boolean
  collapsed: Array<FolderId>
  // `pageSeenAt` as it was when the page opened, so this visit still shows the dots.
  dotsSince: number
  seenPaths: Array<string>
  draftingSouls: Array<ProjectId>
  // Where the memory graph was scrolled to, kept until the app quits.
  camera: GraphView | null
  update: (patch: Partial<MemorySettings>) => void
  setProjectEnabled: (projectId: ProjectId, enabled: boolean) => void
  setProjectShared: (projectId: ProjectId, shared: boolean) => void
  markChecked: (threadId: string, at: number) => void
  markSoulDrafted: (projectId: ProjectId) => void
  setSoulDrafting: (projectId: ProjectId, isDrafting: boolean) => void
  bumpRevision: () => void
  markPageOpened: (now: number) => void
  selectNote: (path: string, folder: FolderId) => void
  closeNote: () => void
  setFullPage: (isFullPage: boolean) => void
  setView: (view: MemoryView) => void
  updateGraph: (patch: Partial<GraphSettings>) => void
  savePositions: (positions: GraphPositions) => void
  toggleSection: (section: NoteSection) => void
  selectFolder: (folder: FolderId) => void
  setDraft: (draft: NoteDraft | null) => void
  setQuery: (query: string) => void
  toggleFolder: (folder: FolderId) => void
}

const listed = (ids: ReadonlyArray<ProjectId>, id: ProjectId) => [...ids.filter((other) => other !== id), id]

// Other ids for the same folder open along with it.
const opened = (ids: ReadonlyArray<ProjectId>, id: ProjectId, paths: Readonly<Record<ProjectId, string>>) =>
  ids.filter((other) => other !== id && (paths[id] === undefined || paths[other] !== paths[id]))

export const useMemory = create<MemoryStore>()((set) => ({
  ...DEFAULTS,
  vault: null,
  revision: 0,
  selectedPath: null,
  selectedFolder: 'me',
  draft: null,
  draftKey: 0,
  query: '',
  isFullPage: false,
  collapsed: [],
  dotsSince: 0,
  seenPaths: [],
  draftingSouls: [],
  camera: null,
  update: (patch) => set(patch),
  setProjectEnabled: (projectId, enabled) =>
    set(({ disabledProjects, closedPaths }) => ({
      disabledProjects: enabled ? opened(disabledProjects, projectId, closedPaths) : listed(disabledProjects, projectId)
    })),
  setProjectShared: (projectId, shared) =>
    set(({ privateProjects, closedPaths }) => ({
      privateProjects: shared ? opened(privateProjects, projectId, closedPaths) : listed(privateProjects, projectId)
    })),
  markChecked: (threadId, at) => set((state) => ({ checkedAt: { ...state.checkedAt, [threadId]: at } })),
  markSoulDrafted: (projectId) => set((state) => ({ soulsDrafted: [...new Set([...state.soulsDrafted, projectId])] })),
  setSoulDrafting: (projectId, isDrafting) =>
    set((state) => {
      const others = state.draftingSouls.filter((id) => id !== projectId)
      return { draftingSouls: isDrafting ? [...others, projectId] : others }
    }),
  bumpRevision: () => set((state) => ({ revision: state.revision + 1 })),
  markPageOpened: (now) =>
    set((state) => ({ dotsSince: state.pageSeenAt, pageSeenAt: now, seenPaths: [], isFullPage: false })),
  selectNote: (path, folder) =>
    set((state) => ({
      selectedPath: path,
      selectedFolder: folder,
      draft: null,
      collapsed: state.collapsed.filter((id) => id !== folder),
      seenPaths: state.seenPaths.includes(path) ? state.seenPaths : [...state.seenPaths, path]
    })),
  closeNote: () => set({ selectedPath: null, draft: null, isFullPage: false }),
  setFullPage: (isFullPage) => set({ isFullPage }),
  setView: (view) => set({ view, isFullPage: false }),
  updateGraph: (patch) => set((state) => ({ graph: { ...state.graph, ...patch } })),
  // Dots hidden by a filter keep their place; those of deleted notes go.
  savePositions: (positions) =>
    set((state) => {
      const known = new Set(state.vault?.graph.notes.map((note) => note.path))
      const all = { ...state.positions, ...positions }
      return { positions: Object.fromEntries(Object.entries(all).filter(([path]) => known.has(path))) }
    }),
  toggleSection: (section) =>
    set((state) => ({
      folded: state.folded.includes(section)
        ? state.folded.filter((other) => other !== section)
        : [...state.folded, section]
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
  'privateProjects',
  'closedPaths',
  'checkedAt',
  'soulsDrafted',
  'pageSeenAt',
  'view',
  'graph',
  'positions',
  'noteGraphSteps',
  'folded'
] as const satisfies ReadonlyArray<keyof MemorySettings>

export const memorySnapshot = (): MemorySnapshot => {
  const state = useMemory.getState()
  return {
    enabled: state.enabled,
    vaultDir: state.vaultDir,
    curatorInstanceId: state.curatorInstanceId,
    curatorModel: state.curatorModel,
    disabledProjects: state.disabledProjects,
    privateProjects: state.privateProjects,
    closedPaths: state.closedPaths,
    checkedAt: state.checkedAt,
    soulsDrafted: state.soulsDrafted,
    pageSeenAt: state.pageSeenAt,
    view: state.view,
    graph: state.graph,
    positions: state.positions,
    noteGraphSteps: state.noteGraphSteps,
    folded: state.folded
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const stringOrNull = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null)

const projectIds = (value: unknown) =>
  Array.isArray(value) ? value.filter((id): id is ProjectId => typeof id === 'string') : []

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
    disabledProjects: projectIds(raw.disabledProjects),
    privateProjects: projectIds(raw.privateProjects),
    closedPaths: isRecord(raw.closedPaths)
      ? Object.fromEntries(
          Object.entries(raw.closedPaths).filter((entry): entry is [ProjectId, string] => typeof entry[1] === 'string')
        )
      : {},
    soulsDrafted: projectIds(raw.soulsDrafted),
    checkedAt: Object.fromEntries(
      Object.entries(checked).filter(
        (entry): entry is [string, number] =>
          known.has(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1])
      )
    ),
    pageSeenAt:
      typeof raw.pageSeenAt === 'number' && Number.isFinite(raw.pageSeenAt) ? raw.pageSeenAt : DEFAULTS.pageSeenAt,
    view: raw.view === 'graph' ? 'graph' : DEFAULTS.view,
    graph: parseGraphSettings(raw.graph),
    positions: parseGraphPositions(raw.positions),
    noteGraphSteps: NOTE_GRAPH_STEPS.find((steps) => steps === raw.noteGraphSteps) ?? DEFAULTS.noteGraphSteps,
    folded: NOTE_SECTIONS.filter((section) => Array.isArray(raw.folded) && raw.folded.includes(section))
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
      lineAfter: textOrNull(undo.lineAfter),
      ...(typeof undo.left === 'string' && { left: undo.left })
    }
  }
}
