import { t } from '@lingui/core/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { useEditor } from '@/features/editor/store'
import { useProviders } from '@/features/models/store'
import { refOf } from '@/features/models/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { questionsSummary } from '@/features/threads/questions'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Project, Thread } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { CurateRequest, MemoryChange, MemoryNote, MemoryRequest } from '@/lib/ipc'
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

const isMemoryOn = (thread: Pick<Thread, 'projectId'>) => {
  const { enabled, disabledProjects } = useMemory.getState()
  return enabled && (thread.projectId === null || !disabledProjects.includes(thread.projectId))
}

const projectOf = (thread: Thread) => {
  if (thread.projectId === null) return null
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === thread.projectId)
  return project ? { name: project.name, path: project.path } : null
}

export const memoryRequestFor = (thread: Thread): MemoryRequest | null =>
  isMemoryOn(thread) ? { project: projectOf(thread) } : null

const curatorInstance = () => {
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
        case 'questions':
          return [`(questions)\n${questionsSummary(item.questions, item.answers)}`]
        case 'notice':
        case 'subThread':
        case 'memory':
          return []
      }
    })
    .join('\n\n')
  return text.length > TRANSCRIPT_LIMIT ? text.slice(-TRANSCRIPT_LIMIT) : text
}

export const memoryLine = (change: MemoryChange) => {
  const { label } = change
  switch (change.kind) {
    case 'added':
      return t`Saved to memory: ${label}`
    case 'updated':
      return t`Updated memory: ${label}`
    case 'removed':
      return t`Removed from memory: ${label}`
  }
}

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

const curateThread = async (thread: Thread, now: number) => {
  useMemory.getState().markChecked(thread.id, now)
  const instance = curatorInstance()
  if (!instance) return
  const { curatorModel } = useMemory.getState()
  const request: CurateRequest = {
    threadId: thread.id,
    account: refOf(instance),
    model: curatorModel.trim() === '' ? null : curatorModel.trim(),
    project: projectOf(thread),
    transcript: transcriptOf(thread.items)
  }
  const changes = await ipc.memoryCurate(request)
  if (changes.length === 0) return
  const lines: Array<ChatItem> = changes.map((change) => ({ id: newId(), kind: 'memory', change, undone: false }))
  useWorkspace.getState().changeThread(thread.id, (current) => ({ ...current, items: [...current.items, ...lines] }))
}

const isDue = (thread: Thread, now: number) => {
  const endedAt = thread.lastTurnEndedAt
  if (endedAt === null || thread.turnStartedAt !== null || !isMemoryOn(thread)) return false
  if (!thread.items.some((item) => item.kind === 'user')) return false
  const checkedAt = useMemory.getState().checkedAt[thread.id]
  if (checkedAt === undefined ? now - endedAt > CURATOR_MAX_AGE_MS : checkedAt >= endedAt) return false
  return thread.settledAt !== null || now - endedAt >= CURATOR_IDLE_MS
}

let curating = false

// One curator run at a time, the longest-idle thread first; a failed run is not retried in the same idle period.
const curateNext = async (now: number) => {
  if (curating) return
  const next = useWorkspace
    .getState()
    .threads.filter((thread) => isDue(thread, now))
    .sort((a, b) => (a.lastTurnEndedAt ?? 0) - (b.lastTurnEndedAt ?? 0))[0]
  if (!next) return
  curating = true
  try {
    await curateThread(next, now)
  } catch (error) {
    console.error('The memory curator failed', error)
  } finally {
    curating = false
  }
}

const configureVault = (vaultDir: string | null) =>
  ipc.memoryConfigure(vaultDir).catch((error: unknown) => {
    const reason = errorText(error)
    toast.error(t`Could not use that vault folder: ${reason}`)
  })

export const watchMemory = () => {
  void configureVault(useMemory.getState().vaultDir)
  const stopVault = useMemory.subscribe((state, previous) => {
    if (state.vaultDir !== previous.vaultDir) void configureVault(state.vaultDir)
  })
  const timer = setInterval(() => void curateNext(Date.now()), CURATOR_POLL_MS)
  const stopSettle = useWorkspace.subscribe((state, previous) => {
    if (state.threads === previous.threads) return
    // Compared by position, which settling keeps; a reorder that hides a settle waits for the next poll.
    const settled = state.threads.some((thread, index) => {
      const before = previous.threads[index]
      return thread.settledAt !== null && before?.id === thread.id && before.settledAt === null
    })
    if (settled) void curateNext(Date.now())
  })
  return () => {
    clearInterval(timer)
    stopVault()
    stopSettle()
  }
}

export const undoMemoryChange = async (threadId: string, itemId: string) => {
  const item = findThread(threadId)?.items.find((candidate) => candidate.id === itemId)
  if (item?.kind !== 'memory' || item.undone) return
  try {
    await ipc.memoryUndo(item.change.undo)
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not undo: ${reason}`)
    return
  }
  useWorkspace.getState().changeThread(threadId, (thread) => ({
    ...thread,
    items: thread.items.map((candidate) =>
      candidate.id === itemId && candidate.kind === 'memory' ? { ...candidate, undone: true } : candidate
    )
  }))
}

export const chooseVaultFolder = async (current: string | null) => {
  const selected = await open({
    directory: true,
    multiple: false,
    title: t`Memory vault folder`,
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
    const { label } = note
    toast(t`Deleted “${label}”`, {
      // The open dialog sets pointer-events: none on <body>, which the toaster inherits.
      className: 'pointer-events-auto',
      action: {
        label: t`Undo`,
        onClick: () =>
          void ipc
            .memoryUndo(change.undo)
            .then(onChanged)
            .catch((error: unknown) => {
              const reason = errorText(error)
              toast.error(t`Could not undo: ${reason}`)
            })
      }
    })
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not delete the note: ${reason}`)
  }
}

export const scopeLabel = (scope: string, projectNames: ReadonlyMap<string, string>) =>
  scope === 'me' || scope === 'notes' ? translate(SCOPE_LABELS[scope]) : (projectNames.get(scope) ?? scope)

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
    const { name } = project
    if (!folder) toast.info(t`No notes for ${name} yet`)
    useMemory.getState().setNoteQuery(folder ? `${folder}/` : '')
    useSettingsDialog.getState().open('memory')
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not open the project's notes: ${reason}`)
  }
}

export const groupNotes = (notes: ReadonlyArray<MemoryNote>, query: string) => {
  const needle = query.trim().toLowerCase()
  const matching = needle ? notes.filter((note) => `${note.label} ${note.path}`.toLowerCase().includes(needle)) : notes
  const groups = new Map<string, Array<MemoryNote>>()
  for (const note of matching) groups.set(note.scope, [...(groups.get(note.scope) ?? []), note])
  const rank = (scope: string) => (scope === 'me' ? 0 : scope === 'notes' ? 1 : 2)
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
}
