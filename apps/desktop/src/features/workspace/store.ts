import { t } from '@lingui/core/macro'
import { create } from 'zustand'
import type { ModelChoice } from '@/features/models/types'
import type { AgentKind } from '@/lib/ipc'
import type { LocationKey, Project, ProjectChoice, ProjectColorId, ProjectId, Thread, ThreadWorktree } from './types'

type WorkspaceStore = {
  projects: Array<Project>
  threads: Array<Thread>
  projectFilter: ProjectChoice | null
  lastThreadId: string | null
  activeProjectKey: LocationKey | null
  locationPinned: boolean
  draftProject: ProjectChoice | null
  draftOpen: boolean
  paletteOpen: boolean
  search: string
  viewingThreadId: string | null
  addProject: (path: string, color: ProjectColorId) => { project: Project; isNew: boolean }
  updateProject: (id: string, patch: Partial<Omit<Project, 'id' | 'path'>>) => void
  removeProject: (id: string) => void
  setProjectFilter: (filter: ProjectChoice | null) => void
  setActiveProjectKey: (key: LocationKey | null) => void
  pinLocation: (key: LocationKey) => void
  followThread: (id: string) => void
  openThread: (id: string, options?: { keepActiveProject?: boolean }) => void
  setDraftProject: (choice: ProjectChoice | null) => void
  setDraftOpen: (draftOpen: boolean) => void
  setPaletteOpen: (open: boolean) => void
  setSearch: (search: string) => void
  setViewingThread: (id: string | null) => void
  createThread: (
    projectId: ProjectId | null,
    agent: AgentKind,
    choice: ModelChoice | null,
    worktree?: ThreadWorktree
  ) => Thread
  addThread: (thread: Thread) => void
  updateThread: (id: string, patch: Partial<Thread>) => void
  changeThread: (id: string, change: (thread: Thread) => Thread) => void
  deleteThread: (id: string) => void
  settleThreads: (ids: ReadonlySet<string>, at: number) => void
  placeThread: (id: string, patch: Partial<Pick<Thread, PlacementField>>) => void
}

type PlacementField = 'pinnedAt' | 'archivedAt' | 'settledAt' | 'snoozedUntil' | 'unread'

export const newId = () => crypto.randomUUID()

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

const touch = (threads: Array<Thread>, id: string, change: (thread: Thread) => Thread) =>
  threads.map((thread) => (thread.id === id ? { ...change(thread), updatedAt: Date.now() } : thread))

export const locationKeyOf = (thread: Pick<Thread, 'projectId' | 'scratchPath' | 'worktree'>): LocationKey | null =>
  thread.worktree?.path ?? thread.projectId ?? thread.scratchPath

// A worktree's location key is its folder, so the project behind it is found through the thread that made it.
export const worktreeOfKey = (threads: Array<Thread>, key: LocationKey | null) =>
  key === null ? null : (threads.find((thread) => thread.worktree?.path === key) ?? null)

export const projectIdOfKey = (state: Pick<WorkspaceStore, 'projects' | 'threads'>, key: LocationKey | null) =>
  state.projects.some((project) => project.id === key)
    ? (key as ProjectId)
    : (worktreeOfKey(state.threads, key)?.projectId ?? null)

const markUsed = (projects: Array<Project>, id: string | null) =>
  id === null
    ? projects
    : projects.map((project) => (project.id === id ? { ...project, lastUsedAt: Date.now() } : project))

export const useWorkspace = create<WorkspaceStore>()((set, get) => ({
  projects: [],
  threads: [],
  projectFilter: null,
  lastThreadId: null,
  activeProjectKey: null,
  locationPinned: false,
  draftProject: null,
  draftOpen: false,
  paletteOpen: false,
  search: '',
  viewingThreadId: null,
  addProject: (path, color) => {
    const existing = get().projects.find((project) => project.path === path)
    if (existing) return { project: existing, isNew: false }
    const project: Project = {
      id: newId() as ProjectId,
      name: baseName(path),
      path,
      image: null,
      imageCheckedAt: null,
      pinned: false,
      lastUsedAt: null,
      color
    }
    set((state) => ({ projects: [...state.projects, project] }))
    return { project, isNew: true }
  },
  updateProject: (id, patch) =>
    set((state) => ({
      projects: state.projects.map((project) => (project.id === id ? { ...project, ...patch } : project))
    })),
  removeProject: (id) =>
    set((state) => {
      const threads = state.threads.filter((thread) => thread.projectId !== id)
      return {
        projects: state.projects.filter((project) => project.id !== id),
        threads,
        projectFilter: state.projectFilter === id ? null : state.projectFilter,
        draftProject: state.draftProject === id ? null : state.draftProject,
        activeProjectKey: state.activeProjectKey === id ? null : state.activeProjectKey,
        locationPinned: state.activeProjectKey === id ? false : state.locationPinned,
        lastThreadId: threads.some((thread) => thread.id === state.lastThreadId) ? state.lastThreadId : null
      }
    }),
  setProjectFilter: (projectFilter) => set({ projectFilter }),
  setActiveProjectKey: (activeProjectKey) => set({ activeProjectKey }),
  pinLocation: (key) => set({ activeProjectKey: key, locationPinned: true }),
  followThread: (id) =>
    set((state) => {
      const thread = state.threads.find((candidate) => candidate.id === id)
      return { locationPinned: false, activeProjectKey: thread ? locationKeyOf(thread) : state.activeProjectKey }
    }),
  openThread: (id, options) =>
    set((state) => {
      const thread = state.threads.find((candidate) => candidate.id === id)
      const threads = thread?.unread
        ? state.threads.map((candidate) => (candidate.id === id ? { ...candidate, unread: false } : candidate))
        : state.threads
      // A remote thread's project lives on another computer, so the local panels stay where they were.
      const remote = thread?.environmentId !== undefined
      const follows = thread !== undefined && !remote && !options?.keepActiveProject && !state.locationPinned
      const focus = { draftOpen: false, activeProjectKey: follows ? locationKeyOf(thread) : state.activeProjectKey }
      if (state.lastThreadId === id) return { threads, ...focus }
      const projects = remote ? state.projects : markUsed(state.projects, thread?.projectId ?? null)
      return { threads, ...focus, lastThreadId: id, projects }
    }),
  setDraftProject: (draftProject) => set({ draftProject }),
  setDraftOpen: (draftOpen) => set({ draftOpen }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setSearch: (search) => set({ search }),
  setViewingThread: (viewingThreadId) => set({ viewingThreadId }),
  createThread: (projectId, agent, choice, worktree) => {
    const now = Date.now()
    // Environments sync the project folder, not a worktree, so a worktree thread runs on This Mac.
    const runsOn = worktree
      ? undefined
      : get().projects.find((project) => project.id === projectId && project.environmentId === undefined)?.lastRunsOn
    const thread: Thread = {
      id: newId(),
      projectId,
      scratchPath: null,
      title: t`New thread`,
      agent,
      externalId: null,
      pendingStart: null,
      createdAt: now,
      updatedAt: now,
      settledAt: null,
      snoozedUntil: null,
      pinnedAt: null,
      archivedAt: null,
      turnStartedAt: null,
      lastTurnEndedAt: null,
      lastTurnDurationMs: null,
      lastTurnStatus: null,
      choice,
      queue: [],
      unread: false,
      items: [],
      subThreads: [],
      ...(runsOn !== undefined && { runsOn }),
      ...(worktree && { worktree })
    }
    set((state) => ({
      threads: [thread, ...state.threads],
      lastThreadId: thread.id,
      draftProject: null,
      projects: markUsed(state.projects, projectId)
    }))
    return thread
  },
  addThread: (thread) =>
    set((state) => ({ threads: [thread, ...state.threads], projects: markUsed(state.projects, thread.projectId) })),
  updateThread: (id, patch) =>
    set((state) => {
      const threads = touch(state.threads, id, (thread) => ({ ...thread, ...patch }))
      const before = state.threads.find((thread) => thread.id === id)
      // A no-project thread learns its scratch folder after it opens; the active location follows it there.
      const followsScratch =
        patch.scratchPath !== undefined &&
        before?.projectId === null &&
        (state.activeProjectKey === before.scratchPath ||
          (state.activeProjectKey === null && state.viewingThreadId === id))
      if (followsScratch) return { threads, activeProjectKey: patch.scratchPath ?? null }
      // Likewise a worktree thread learns its folder on its first send.
      const worktreePath = patch.worktree?.path ?? null
      const followsWorktree =
        worktreePath !== null &&
        before?.worktree?.path == null &&
        state.viewingThreadId === id &&
        state.activeProjectKey === before?.projectId
      return followsWorktree ? { threads, activeProjectKey: worktreePath } : { threads }
    }),
  changeThread: (id, change) => set((state) => ({ threads: touch(state.threads, id, change) })),
  deleteThread: (id) =>
    set((state) => ({
      threads: state.threads.filter((thread) => thread.id !== id),
      lastThreadId: state.lastThreadId === id ? null : state.lastThreadId
    })),
  // Leaves `updatedAt` alone, unlike updateThread, so settling does not count as activity.
  settleThreads: (ids, at) =>
    set((state) => ({
      threads: state.threads.map((thread) => (ids.has(thread.id) ? { ...thread, settledAt: at } : thread))
    })),
  // Where a thread sits in the list is not activity either, so `updatedAt` stays.
  placeThread: (id, patch) =>
    set((state) => ({
      threads: state.threads.map((thread) => (thread.id === id ? { ...thread, ...patch } : thread))
    }))
}))

type ProjectIconsStore = {
  dataUrls: Record<string, string>
  remember: (path: string, dataUrl: string) => void
}

export const useProjectIcons = create<ProjectIconsStore>()((set) => ({
  dataUrls: {},
  remember: (path, dataUrl) => set((state) => ({ dataUrls: { ...state.dataUrls, [path]: dataUrl } }))
}))
