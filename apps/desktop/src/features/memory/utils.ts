import { plural, t } from '@lingui/core/macro'
import { open } from '@tauri-apps/plugin-dialog'
import type { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { isFromOutside, mayBecomeNotes, worksFor } from '@/features/bots/caps'
import { useBots } from '@/features/bots/store'
import { useProviders } from '@/features/models/store'
import { refOf } from '@/features/models/utils'
import { openPage } from '@/features/shell/utils'
import { questionsSummary } from '@/features/threads/questions'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Project, ProjectId, Thread } from '@/features/workspace/types'
import { localProjects, projectColor } from '@/features/workspace/utils'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type {
  ClosedFolders,
  CurateRequest,
  MemoryAccess,
  MemoryChange,
  MemoryChangeKind,
  MemoryFolder,
  MemoryNote,
  MemoryNoteInput,
  MemoryReason,
  MemoryRecentChange,
  MemoryRequest,
  MemorySaved,
  MemoryUndo
} from '@/lib/ipc'
import {
  CURATOR_IDLE_MS,
  CURATOR_KINDS,
  CURATOR_MAX_AGE_MS,
  CURATOR_POLL_MS,
  FOLDER_LABELS,
  GRAPH_CANVAS_ID,
  TRANSCRIPT_LIMIT
} from './constants'
import { folderColors } from './graph'
import { rewriteOpenEditor } from './open-editor'
import type { Rewritten } from './open-editor'
import { useMemory } from './store'
import { folderOf, soulFolder } from './tree'
import type { CuratorKind, FolderId, FolderOption, VaultView } from './types'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const isCuratorKind = (kind: string): kind is CuratorKind => CURATOR_KINDS.some((option) => option === kind)

const isMemoryOn = (thread: Pick<Thread, 'projectId' | 'helper' | 'asks'>) => {
  if (thread.helper || thread.asks) return false
  const { enabled, disabledProjects } = useMemory.getState()
  return enabled && (thread.projectId === null || !disabledProjects.includes(thread.projectId))
}

const projectOf = (thread: Thread) => {
  if (thread.projectId === null) return null
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === thread.projectId)
  return project ? { name: project.name, path: project.path } : null
}

// A bot's thread asks before each use of the notes. Any other thread that works for someone else gets none.
export const memoryRequestFor = (thread: Thread): MemoryRequest | null =>
  isMemoryOn(thread) && (thread.bot !== undefined || !isFromOutside(worksFor(thread)))
    ? { project: projectOf(thread) }
    : null

const curatorChoice = (): Pick<CurateRequest, 'account' | 'model'> | null => {
  const { instances, defaultInstance } = useProviders.getState()
  const { curatorInstanceId, curatorModel } = useMemory.getState()
  const chosen = instances.find((instance) => instance.id === curatorInstanceId && isCuratorKind(instance.kind))
  const instance = chosen ?? defaultInstance('claude')
  if (!instance) return null
  const model = curatorModel.trim()
  return { account: refOf(instance), model: model === '' ? null : model }
}

const isSoulOn = (project: Project) => project.environmentId === undefined && isMemoryOn({ projectId: project.id })

const soulProjectOf = (thread: Thread) => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === thread.projectId)
  return project && thread.environmentId === undefined && isSoulOn(project) ? project : null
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
        case 'threadResult':
          return [`(sub-thread result)\n${item.text}`]
        case 'threadQuestion':
          return [`(sub-thread question)\n${item.question}${item.answer ? `\nAnswer: ${item.answer.text}` : ''}`]
        case 'notice':
        case 'thinking':
        case 'subThread':
        case 'memory':
        case 'handoff':
        case 'threadHandoff':
        case 'automationProposal':
          return []
      }
    })
    .join('\n\n')
  return text.length > TRANSCRIPT_LIMIT ? text.slice(-TRANSCRIPT_LIMIT) : text
}

export const memoryLine = (change: MemoryChange, projectName: string | undefined) => {
  const { label } = change
  const folder = soulFolder(change.path)
  if (folder !== null) {
    const name = projectName ?? folder
    return change.kind === 'added' ? t`Wrote ${name}’s soul: ${label}` : t`Updated ${name}’s soul: ${label}`
  }
  switch (change.kind) {
    case 'added':
      return t`Saved to memory: ${label}`
    case 'updated':
      return t`Updated memory: ${label}`
    case 'removed':
      return t`Removed from memory: ${label}`
  }
}

const botProjects = (thread: Thread) => {
  const bot = thread.bot && useBots.getState().bots.find((candidate) => candidate.id === thread.bot?.botId)
  const ids = new Set(bot?.projects.map(({ id }) => id))
  return useWorkspace.getState().projects.flatMap(({ id, path }) => (ids.has(id) ? [path] : []))
}

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

const curateThread = async (thread: Thread, now: number) => {
  useMemory.getState().markChecked(thread.id, now)
  const choice = curatorChoice()
  if (!choice) return
  const soulProject = soulProjectOf(thread)
  const request: CurateRequest = {
    threadId: thread.id,
    ...choice,
    project: projectOf(thread),
    worksIn: botProjects(thread),
    folder: soulProject && (thread.cwd ?? thread.worktree?.path ?? soulProject.path),
    transcript: transcriptOf(thread.items)
  }
  showChanges(thread.id, await ipc.memoryCurate(request))
}

const showChanges = (threadId: string, changes: ReadonlyArray<MemoryChange>) => {
  if (changes.length === 0) return
  useMemory.getState().bumpRevision()
  const lines: Array<ChatItem> = changes.map((change) => ({ id: newId(), kind: 'memory', change, undone: false }))
  useWorkspace.getState().changeThread(threadId, (current) => ({ ...current, items: [...current.items, ...lines] }))
}

const draftSoul = async ({ id, name, path }: Project, threadId: string | null, isFirst: boolean) => {
  const choice = curatorChoice()
  if (!choice) throw new Error(t`Add a Claude or Codex account in Settings → Providers first.`)
  const { setSoulDrafting, markSoulDrafted } = useMemory.getState()
  // A model that fails would otherwise run again after every thread; Write it stays for another try.
  markSoulDrafted(id)
  setSoulDrafting(id, true)
  try {
    return await ipc.memoryDraftSoul({ threadId, ...choice, project: { name, path }, isFirst })
  } finally {
    setSoulDrafting(id, false)
  }
}

const draftFirstSoul = async (thread: Thread) => {
  const project = soulProjectOf(thread)
  const { soulsDrafted, draftingSouls } = useMemory.getState()
  if (!project || soulsDrafted.includes(project.id) || draftingSouls.includes(project.id)) return
  const change = await draftSoul(project, thread.id, true)
  if (change) showChanges(thread.id, [change])
}

export const writeSoul = async (project: Project, isFirst: boolean) => {
  if (!isSoulOn(project) || useMemory.getState().draftingSouls.includes(project.id)) return
  try {
    const change = await draftSoul(project, null, isFirst)
    await loadVault()
    if (!change || isFirst) return
    const { name } = project
    toast(t`Wrote ${name}’s soul again`, {
      action: { label: t`Undo`, onClick: () => void undoFrom(change.undo)() }
    })
  } catch (error) {
    errorMessage((reason) => t`Could not write the soul: ${reason}`)(error)
  }
}

const isDue = (thread: Thread, now: number) => {
  const endedAt = thread.lastTurnEndedAt
  if (endedAt === null || thread.turnStartedAt !== null || !isMemoryOn(thread)) return false
  // Its project was removed. Without one, what it learned there would go to the notes every project reads.
  if (thread.projectId !== null && projectOf(thread) === null) return false
  if (!thread.items.some((item) => item.kind === 'user') || !mayBecomeNotes(thread)) return false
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
  }
  try {
    await draftFirstSoul(next)
  } catch (error) {
    console.error('Could not write the first soul of a project', error)
  } finally {
    curating = false
  }
}

const configureVault = (vaultDir: string | null) =>
  ipc.memoryConfigure(vaultDir).catch((error: unknown) => {
    const reason = errorText(error)
    toast.error(t`Could not use that vault folder: ${reason}`)
  })

const accessNow = (): MemoryAccess => {
  const { enabled, disabledProjects, privateProjects } = useMemory.getState()
  return {
    enabled,
    projects: localProjects(useWorkspace.getState().projects)
      .sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))
      .map(({ id, name, path, archived }) => ({
        name,
        path,
        on: !disabledProjects.includes(id),
        shared: !privateProjects.includes(id),
        archived: archived === true
      }))
  }
}

const closedNow = (): ClosedFolders => {
  const { disabledProjects, privateProjects, closedPaths } = useMemory.getState()
  const placesOf = (ids: ReadonlyArray<ProjectId>) => [...new Set(ids.flatMap((id) => closedPaths[id] ?? []))]
  return { private: placesOf(privateProjects), off: placesOf(disabledProjects) }
}

// Remembers where the closed projects really are, and closes one that was added again in such a place.
const keepClosed = (places: ReadonlyArray<{ path: string; real: string }>) => {
  const { disabledProjects, privateProjects, closedPaths } = useMemory.getState()
  const reals = new Map(places.map(({ path, real }) => [path, real]))
  const projects = localProjects(useWorkspace.getState().projects)
  const paths = { ...closedPaths }
  const withReturned = (ids: Array<ProjectId>) => {
    const closed = new Set(ids.flatMap((id) => closedPaths[id] ?? []))
    const added = projects.flatMap(({ id, path }) => {
      const real = reals.get(path)
      return real !== undefined && !ids.includes(id) && closed.has(real) ? [id] : []
    })
    return added.length === 0 ? ids : [...ids, ...added]
  }
  const next = { disabledProjects: withReturned(disabledProjects), privateProjects: withReturned(privateProjects) }
  const listed = new Set([...next.disabledProjects, ...next.privateProjects])
  for (const { id, path } of projects) {
    const real = reals.get(path)
    if (real !== undefined && listed.has(id)) paths[id] = real
  }
  const kept = Object.fromEntries(Object.entries(paths).filter(([id]) => listed.has(id as ProjectId)))
  if (JSON.stringify([kept, next]) !== JSON.stringify([closedPaths, { disabledProjects, privateProjects }]))
    useMemory.setState({ ...next, closedPaths: kept })
}

let sentAccess = ''

let savingAccess = Promise.resolve(true)

// The memory servers read this list on every call. One save after the other, or an older list could land last.
const saveAccess = () => {
  const access = accessNow()
  const closed = closedNow()
  const text = JSON.stringify([access, closed])
  if (text === sentAccess) return
  sentAccess = text
  savingAccess = savingAccess
    .then(() => ipc.memorySetAccess(access, closed))
    .then((places) => {
      if (sentAccess === text) keepClosed(places)
      return true
    })
    .catch((error: unknown) => {
      sentAccess = ''
      console.error('Could not save which projects use memory', error)
      return false
    })
}

// False when what is on the disk may still be an older list.
export const accessSaved = () => {
  saveAccess()
  return savingAccess
}

export const watchMemory = () => {
  void configureVault(useMemory.getState().vaultDir)
  sentAccess = ''
  saveAccess()
  const stopVault = useMemory.subscribe((state, previous) => {
    if (state.vaultDir !== previous.vaultDir) void configureVault(state.vaultDir)
    saveAccess()
  })
  const stopProjects = useWorkspace.subscribe((state, previous) => {
    if (state.projects !== previous.projects) saveAccess()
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
    stopProjects()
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
  useMemory.getState().bumpRevision()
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

const sameUndo = (a: MemoryUndo, b: MemoryUndo) =>
  a.path === b.path &&
  a.index === b.index &&
  a.previous === b.previous &&
  a.lineBefore === b.lineBefore &&
  a.lineAfter === b.lineAfter

const markLinesUndone = (undo: MemoryUndo) => {
  const { threads, changeThread } = useWorkspace.getState()
  for (const thread of threads) {
    const isListed = thread.items.some(
      (item) => item.kind === 'memory' && !item.undone && sameUndo(item.change.undo, undo)
    )
    if (!isListed) continue
    changeThread(thread.id, (current) => ({
      ...current,
      items: current.items.map((item) =>
        item.kind === 'memory' && sameUndo(item.change.undo, undo) ? { ...item, undone: true } : item
      )
    }))
  }
}

// Folder slug → the project that owns it; Rust keeps the map, since two projects can share a folder name.
const loadFolderProjects = async () => {
  const projects = localProjects(useWorkspace.getState().projects)
  const folders = await ipc.memoryProjectFolders(projects.map((project) => project.path))
  return Object.fromEntries(
    projects.flatMap((project) => {
      const folder = folders[project.path]
      return folder ? [[folder, project] as const] : []
    })
  )
}

type Renamed = { from: string; to: string }

// A renamed or moved note swaps its path in the same update as the vault, so its editor never sees it missing.
export const loadVault = async (renamed?: Renamed) => {
  try {
    const [notes, changes, projects, graph] = await Promise.all([
      ipc.memoryNotes(),
      ipc.memoryChanges(),
      loadFolderProjects(),
      ipc.memoryGraph()
    ])
    useMemory.setState((state) => {
      const vault = { notes, changes, projects, graph }
      if (!renamed || renamed.from === renamed.to) return { vault }
      const { from, to } = renamed
      const place = state.positions[from]
      return {
        vault,
        positions: place ? { ...state.positions, [to]: place } : state.positions,
        selectedPath: state.selectedPath === from ? to : state.selectedPath,
        selectedFolder: state.selectedPath === from ? folderOf(to) : state.selectedFolder,
        draft: state.draft?.kind === 'edit' && state.draft.path === from ? { kind: 'edit', path: to } : state.draft
      }
    })
  } catch (error) {
    console.error('Could not read the memory vault', error)
  }
}

export const folderName = (id: FolderId, vault: VaultView | null) =>
  id === 'me' || id === 'notes' ? translate(FOLDER_LABELS[id]) : (vault?.projects[id]?.name ?? id)

// The graph also shows files at the vault's top, which are in no folder.
export const graphFolderName = (id: FolderId, vault: VaultView) => (id === '' ? t`Other files` : folderName(id, vault))

export const vaultColors = (vault: VaultView) =>
  folderColors(
    vault.graph.notes.map((note) => note.folder),
    Object.fromEntries(Object.entries(vault.projects).map(([folder, project]) => [folder, projectColor(project).id]))
  )

export const reasonText = (reason: MemoryReason, path: string) => {
  switch (reason.type) {
    case 'tags': {
      const tags = reason.tags.join(', ')
      return t`Both tagged ${tags}`
    }
    case 'mention':
      return reason.by === path ? t`Named in this note` : t`Names this note`
    case 'words': {
      const words = reason.words.join(', ')
      return t`Both about ${words}`
    }
  }
}

const PROJECT_PREFIX = 'project:'

export const folderOptions = (vault: VaultView | null, projects: ReadonlyArray<Project>): Array<FolderOption> => {
  const owned = new Map(Object.entries(vault?.projects ?? {}).map(([slug, project]) => [project.id, slug]))
  const named = [...projects]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((project) => ({ id: owned.get(project.id) ?? `${PROJECT_PREFIX}${project.id}`, name: project.name, project }))
  const orphans = [...new Set((vault?.notes ?? []).map((note) => note.scope))]
    .filter((scope) => scope !== 'me' && scope !== 'notes' && !(scope in (vault?.projects ?? {})))
    .sort()
    .map((slug) => ({ id: slug, name: slug, project: null }))
  return [
    { id: 'me', name: translate(FOLDER_LABELS.me), project: null },
    { id: 'notes', name: translate(FOLDER_LABELS.notes), project: null },
    ...named,
    ...orphans
  ]
}

const folderInput = (option: FolderOption): MemoryFolder => {
  if (option.id === 'me') return { type: 'me' }
  if (option.id === 'notes') return { type: 'notes' }
  if (option.project) return { type: 'project', name: option.project.name, path: option.project.path }
  return { type: 'folder', slug: option.id }
}

export const changeSummary = (kind: MemoryChangeKind, when: string) => {
  switch (kind) {
    case 'added':
      return t`Saved ${when}`
    case 'updated':
      return t`Updated ${when}`
    case 'removed':
      return t`Removed ${when}`
  }
}

const errorMessage = (prefix: (reason: string) => string) => (error: unknown) => {
  toast.error(prefix(errorText(error)))
}

const undoFrom = (undo: MemoryUndo, renamed?: Renamed) => async () => {
  try {
    await ipc.memoryUndo(undo)
  } catch (error) {
    errorMessage((reason) => t`Could not undo: ${reason}`)(error)
    return false
  }
  await loadVault(renamed)
  return true
}

// The open editor holds its own copy of a note, and saving it would write the old links back.
const relinkOpenEditor = async (rewrite: Parameters<typeof rewriteOpenEditor>[0]) => {
  try {
    return await rewriteOpenEditor(rewrite)
  } catch (error) {
    errorMessage((reason) => t`Could not update the links in the open note: ${reason}`)(error)
    return null
  }
}

const turnOpenEditorBack = (undo: MemoryUndo, followed: Rewritten | null) =>
  relinkOpenEditor(async (path, texts) => {
    const edits = [undo.renamed?.links.find((edit) => edit.path === path), followed?.path === path ? followed : null]
    const known = edits.filter((edit) => !!edit)
    if (known.length === 0) return texts
    const joined = (side: 'before' | 'after') => known.map((edit) => edit[side]).join('\n')
    return ipc.memoryTurnBack(joined('before'), joined('after'), texts)
  })

const finishRename = async (from: string, saved: MemorySaved) => {
  const to = saved.path
  await loadVault({ from, to })
  if (from === to) return
  const followed = await relinkOpenEditor((path, texts) =>
    ipc.memoryFollowRename(path === to ? from : path, from, to, texts)
  )
  showUpdatedLinks(saved, followed)
}

const showUpdatedLinks = ({ path, undo }: MemorySaved, followed: Rewritten | null) => {
  const count = undo?.renamed?.links.filter((edit) => !/(^|\/)index$/.test(edit.path)).length ?? 0
  if (!undo || count === 0) return
  const restore = undoFrom(undo, { from: path, to: undo.path })
  toast(plural(count, { one: 'Updated the links in # note', other: 'Updated the links in # notes' }), {
    action: {
      label: t`Undo`,
      onClick: () =>
        void restore().then((isUndone) => {
          if (!isUndone) return
          const { draft, setDraft } = useMemory.getState()
          if (draft?.kind === 'edit' && draft.path === undo.path) setDraft(null)
          else return turnOpenEditorBack(undo, followed)
        })
    }
  })
}

export const focusGraph = () => document.getElementById(GRAPH_CANVAS_ID)?.focus()

export const openNote = (path: string) => useMemory.getState().selectNote(path, folderOf(path))

export const openMemoryLink = (path: string) => {
  const { vault, selectFolder } = useMemory.getState()
  if (vault?.notes.some((note) => note.path === path)) {
    openNote(path)
    return
  }
  // An index link (`me/index`, `slug/notes/index`) stands for its folder.
  if (path.endsWith('/index') || path === 'index') {
    selectFolder(folderOf(path))
    return
  }
  toast.info(t`There is no note at ${path}`)
}

// Rust owns how a link finds its note, so the page and the graph always agree.
export const followLink = async (from: string, target: string, wiki: boolean) => {
  try {
    openMemoryLink((await ipc.memoryResolve(from, target, wiki)) ?? target)
  } catch (error) {
    console.error('Could not look up a memory link', error)
  }
}

export const linkMemoryNote = async (path: string, related: string) => {
  try {
    const change = await ipc.memoryLink(path, related)
    await loadVault()
    toast(t`Link added`, { action: { label: t`Undo`, onClick: () => void undoFrom(change.undo)() } })
  } catch (error) {
    errorMessage((reason) => t`Could not add the link: ${reason}`)(error)
  }
}

export const editMemoryNote = (path: string) => {
  const { selectNote, setDraft } = useMemory.getState()
  selectNote(path, folderOf(path))
  setDraft({ kind: 'edit', path })
}

export const createMemoryNote = async (folder: FolderOption, note: MemoryNoteInput) => {
  try {
    const path = await ipc.memoryCreate(folderInput(folder), note)
    await loadVault()
    useMemory.getState().selectNote(path, folderOf(path))
    return path
  } catch (error) {
    errorMessage((reason) => t`Could not save the note: ${reason}`)(error)
    return null
  }
}

// `base` is the body the editor opened with.
export const saveMemoryNote = async (path: string, note: MemoryNoteInput, base: string) => {
  try {
    if (soulFolder(path) !== null) {
      await ipc.memorySaveSoul(path, base, note.body)
      await loadVault()
      return path
    }
    const saved = await ipc.memorySave(path, note)
    await finishRename(path, saved)
    return saved.path
  } catch (error) {
    errorMessage((reason) => t`Could not save the note: ${reason}`)(error)
    return null
  }
}

export const moveMemoryNote = async (note: MemoryNote, folder: FolderOption) => {
  try {
    const moved = await ipc.memoryMove(note.path, folderInput(folder))
    await finishRename(note.path, moved)
  } catch (error) {
    errorMessage((reason) => t`Could not move the note: ${reason}`)(error)
  }
}

export const deleteMemoryNote = async (note: MemoryNote) => {
  try {
    const change = await ipc.memoryDelete(note.path)
    await loadVault()
    const { title } = note
    toast(t`Moved “${title}” to the Trash`, {
      action: {
        label: t`Undo`,
        onClick: () => void undoFrom(change.undo)()
      }
    })
  } catch (error) {
    errorMessage((reason) => t`Could not delete the note: ${reason}`)(error)
  }
}

export const undoRecentChange = async (change: MemoryRecentChange) => {
  try {
    const undo = await ipc.memoryUndoChange(change.id)
    markLinesUndone(undo)
  } catch (error) {
    errorMessage((reason) => t`Could not undo: ${reason}`)(error)
  }
  await loadVault()
}

export const openProjectMemory = async (project: Project, navigate: ReturnType<typeof useNavigate>) => {
  try {
    const folder = (await ipc.memoryProjectFolders([project.path]))[project.path]
    const { name } = project
    if (folder) useMemory.getState().selectFolder(folder)
    else toast.info(t`No notes for ${name} yet`)
  } catch (error) {
    errorMessage((reason) => t`Could not open the project's notes: ${reason}`)(error)
  }
  openPage('memory', navigate)
}

export const openSoul = (path: string, navigate: ReturnType<typeof useNavigate>) => {
  const { setView } = useMemory.getState()
  setView('notes')
  openNote(path)
  openPage('memory', navigate)
}
