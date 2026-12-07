import { open } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'

import { useEditor } from '@/features/editor/store'
import { useProviders } from '@/features/models/store'
import { refOf } from '@/features/models/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Project, Session } from '@/features/workspace/types'
import { type CurateRequest, ipc, type MemoryChange, type MemoryNote, type MemoryRequest } from '@/lib/ipc'

import {
  CURATOR_IDLE_MS,
  CURATOR_KINDS,
  CURATOR_MAX_AGE_MS,
  CURATOR_POLL_MS,
  SCOPE_LABELS,
  TRANSCRIPT_LIMIT
} from './constants'
import { useMemory } from './store'
import type { CuratorKind } from './types'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const isCuratorKind = (kind: string): kind is CuratorKind => CURATOR_KINDS.some((option) => option === kind)

export const isMemoryOn = (session: Pick<Session, 'projectId'>) => {
  const { enabled, disabledProjects } = useMemory.getState()
  return enabled && (session.projectId === null || !disabledProjects.includes(session.projectId))
}

const projectOf = (session: Session) => {
  if (session.projectId === null) return null
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === session.projectId)
  return project ? { name: project.name, path: project.path } : null
}

export const memoryRequestFor = (session: Session): MemoryRequest | null =>
  isMemoryOn(session) ? { project: projectOf(session) } : null

export const curatorInstance = () => {
  const { instances, defaultInstance } = useProviders.getState()
  const { curatorInstanceId } = useMemory.getState()
  const chosen = instances.find((instance) => instance.id === curatorInstanceId && isCuratorKind(instance.kind))
  return chosen ?? defaultInstance('claude') ?? null
}

const transcriptOf = (items: ReadonlyArray<ChatItem>) => {
  const text = items
    .flatMap((item) => {
      switch (item.kind) {
        case 'user':
          return [`User: ${item.text}`]
        case 'assistant':
          return [`Assistant: ${item.text}`]
        case 'tool':
          return [`(tool ${item.name}: ${item.detail})`]
        case 'notice':
        case 'subSession':
        case 'memory':
          return []
      }
    })
    .join('\n\n')
  return text.length > TRANSCRIPT_LIMIT ? text.slice(-TRANSCRIPT_LIMIT) : text
}

export const memoryLine = (change: MemoryChange) => {
  switch (change.kind) {
    case 'added':
      return `Saved to memory: ${change.label}`
    case 'updated':
      return `Updated memory: ${change.label}`
    case 'removed':
      return `Removed from memory: ${change.label}`
  }
}

const findSession = (sessionId: string) => useWorkspace.getState().sessions.find((session) => session.id === sessionId)

const curateSession = async (session: Session, now: number) => {
  useMemory.getState().markChecked(session.id, now)
  const instance = curatorInstance()
  if (!instance) return
  const { curatorModel } = useMemory.getState()
  const request: CurateRequest = {
    account: refOf(instance),
    model: curatorModel.trim() === '' ? null : curatorModel.trim(),
    project: projectOf(session),
    transcript: transcriptOf(session.items)
  }
  const changes = await ipc.memoryCurate(request)
  if (changes.length === 0) return
  const lines: Array<ChatItem> = changes.map((change) => ({ id: newId(), kind: 'memory', change, undone: false }))
  useWorkspace.getState().changeSession(session.id, (current) => ({ ...current, items: [...current.items, ...lines] }))
}

const isDue = (session: Session, now: number) => {
  const endedAt = session.lastTurnEndedAt
  if (endedAt === null || session.turnStartedAt !== null || !isMemoryOn(session)) return false
  if (!session.items.some((item) => item.kind === 'user')) return false
  const checkedAt = useMemory.getState().checkedAt[session.id]
  if (checkedAt === undefined ? now - endedAt > CURATOR_MAX_AGE_MS : checkedAt >= endedAt) return false
  return session.settledAt !== null || now - endedAt >= CURATOR_IDLE_MS
}

let curating = false

// One curator run at a time, the longest-idle session first; a failed run is not retried in the same idle period.
const curateNext = async (now: number) => {
  if (curating) return
  const next = useWorkspace
    .getState()
    .sessions.filter((session) => isDue(session, now))
    .sort((a, b) => (a.lastTurnEndedAt ?? 0) - (b.lastTurnEndedAt ?? 0))[0]
  if (!next) return
  curating = true
  try {
    await curateSession(next, now)
  } catch (error) {
    console.error('The memory curator failed', error)
  } finally {
    curating = false
  }
}

const configureVault = (vaultDir: string | null) =>
  ipc
    .memoryConfigure(vaultDir)
    .catch((error: unknown) => toast.error(`Could not use that vault folder: ${errorText(error)}`))

export const watchMemory = () => {
  void configureVault(useMemory.getState().vaultDir)
  const stopVault = useMemory.subscribe((state, previous) => {
    if (state.vaultDir !== previous.vaultDir) void configureVault(state.vaultDir)
  })
  const timer = setInterval(() => void curateNext(Date.now()), CURATOR_POLL_MS)
  const stopSettle = useWorkspace.subscribe((state, previous) => {
    if (state.sessions === previous.sessions) return
    // Compared by position, which settling keeps; a reorder that hides a settle waits for the next poll.
    const settled = state.sessions.some((session, index) => {
      const before = previous.sessions[index]
      return session.settledAt !== null && before?.id === session.id && before.settledAt === null
    })
    if (settled) void curateNext(Date.now())
  })
  return () => {
    clearInterval(timer)
    stopVault()
    stopSettle()
  }
}

export const undoMemoryChange = async (sessionId: string, itemId: string) => {
  const item = findSession(sessionId)?.items.find((candidate) => candidate.id === itemId)
  if (item?.kind !== 'memory' || item.undone) return
  try {
    await ipc.memoryUndo(item.change.undo)
  } catch (error) {
    toast.error(`Could not undo: ${errorText(error)}`)
    return
  }
  useWorkspace.getState().changeSession(sessionId, (session) => ({
    ...session,
    items: session.items.map((candidate) =>
      candidate.id === itemId && candidate.kind === 'memory' ? { ...candidate, undone: true } : candidate
    )
  }))
}

export const chooseVaultFolder = async (current: string | null) => {
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Memory vault folder',
    ...(current ? { defaultPath: current } : {})
  })
  return typeof selected === 'string' ? selected : null
}

export const openNote = (note: MemoryNote) => {
  useSettingsDialog.getState().close()
  useEditor.getState().openFile(note.file)
}

export const deleteNote = async (note: MemoryNote, onChanged: () => void) => {
  try {
    const change = await ipc.memoryDelete(note.path)
    onChanged()
    toast(`Deleted “${note.label}”`, {
      // The open dialog sets pointer-events: none on <body>, which the toaster inherits.
      className: 'pointer-events-auto',
      action: {
        label: 'Undo',
        onClick: () =>
          void ipc
            .memoryUndo(change.undo)
            .then(onChanged)
            .catch((error: unknown) => toast.error(`Could not undo: ${errorText(error)}`))
      }
    })
  } catch (error) {
    toast.error(`Could not delete the note: ${errorText(error)}`)
  }
}

export const scopeLabel = (scope: string, projectNames: ReadonlyMap<string, string>) =>
  scope === 'me' || scope === 'notes' ? SCOPE_LABELS[scope] : (projectNames.get(scope) ?? scope)

// Folder names come from Rust: two projects with the same folder name get `name` and `name-2`.
export const loadProjectNames = async (projects: ReadonlyArray<Project>) => {
  const folders = await ipc.memoryProjectFolders(projects.map((project) => project.path))
  const names = new Map<string, string>()
  for (const project of projects) {
    const folder = folders[project.path]
    if (folder) names.set(folder, project.name)
  }
  return names
}

export const showProjectNotes = async (project: Project) => {
  try {
    const folder = (await ipc.memoryProjectFolders([project.path]))[project.path]
    if (!folder) toast.info(`No notes for ${project.name} yet`)
    useMemory.getState().setNoteQuery(folder ? `${folder}/` : '')
    useSettingsDialog.getState().open('memory')
  } catch (error) {
    toast.error(`Could not open the project's notes: ${errorText(error)}`)
  }
}

export const groupNotes = (notes: ReadonlyArray<MemoryNote>, query: string) => {
  const needle = query.trim().toLowerCase()
  const matching = needle
    ? notes.filter((note) => `${note.label} ${note.path}`.toLowerCase().includes(needle))
    : notes
  const groups = new Map<string, Array<MemoryNote>>()
  for (const note of matching) groups.set(note.scope, [...(groups.get(note.scope) ?? []), note])
  const rank = (scope: string) => (scope === 'me' ? 0 : scope === 'notes' ? 1 : 2)
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
}
