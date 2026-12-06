import { create } from 'zustand'

import type { ProjectId, Session } from '@/features/workspace/types'
import type { MemoryChange, MemoryChangeKind } from '@/lib/ipc'

import type { MemorySettings, MemorySnapshot } from './types'

const DEFAULTS: MemorySettings = {
  enabled: true,
  vaultDir: null,
  curatorInstanceId: null,
  curatorModel: '',
  disabledProjects: [],
  checkedAt: {}
}

type MemoryStore = MemorySettings & {
  // Settings → Memory filters its list by this; the project page sets it to open a project's notes.
  noteQuery: string
  update: (patch: Partial<MemorySettings>) => void
  setProjectEnabled: (projectId: ProjectId, enabled: boolean) => void
  markChecked: (sessionId: string, at: number) => void
  setNoteQuery: (query: string) => void
}

export const useMemory = create<MemoryStore>()((set) => ({
  ...DEFAULTS,
  noteQuery: '',
  update: (patch) => set(patch),
  setProjectEnabled: (projectId, enabled) =>
    set((state) => ({
      disabledProjects: enabled
        ? state.disabledProjects.filter((id) => id !== projectId)
        : [...new Set([...state.disabledProjects, projectId])]
    })),
  markChecked: (sessionId, at) => set((state) => ({ checkedAt: { ...state.checkedAt, [sessionId]: at } })),
  setNoteQuery: (noteQuery) => set({ noteQuery })
}))

export const PERSISTED_MEMORY_KEYS = [
  'enabled',
  'vaultDir',
  'curatorInstanceId',
  'curatorModel',
  'disabledProjects',
  'checkedAt'
] as const satisfies ReadonlyArray<keyof MemorySettings>

export const memorySnapshot = (): MemorySnapshot => {
  const state = useMemory.getState()
  return {
    enabled: state.enabled,
    vaultDir: state.vaultDir,
    curatorInstanceId: state.curatorInstanceId,
    curatorModel: state.curatorModel,
    disabledProjects: state.disabledProjects,
    checkedAt: state.checkedAt
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const stringOrNull = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null)

// Check times of deleted sessions are dropped, so the map does not grow forever.
export const hydrateMemory = (raw: unknown, sessions: ReadonlyArray<Session>) => {
  if (!isRecord(raw)) return
  const known = new Set(sessions.map((session) => session.id))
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
    )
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
