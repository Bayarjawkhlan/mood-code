import { create } from 'zustand'

import type { ModelChoice } from '@/features/models/types'
import type { AgentKind } from '@/lib/ipc'

import type { LocationKey, Project, ProjectChoice, ProjectColorId, ProjectId, Session } from './types'

type WorkspaceStore = {
  projects: Array<Project>
  sessions: Array<Session>
  projectFilter: ProjectChoice | null
  lastSessionId: string | null
  activeProjectKey: LocationKey | null
  draftProject: ProjectChoice | null
  draftOpen: boolean
  paletteOpen: boolean
  search: string
  viewingSessionId: string | null
  addProject: (path: string, color: ProjectColorId) => { project: Project; isNew: boolean }
  updateProject: (id: string, patch: Partial<Omit<Project, 'id' | 'path'>>) => void
  removeProject: (id: string) => void
  setProjectFilter: (filter: ProjectChoice | null) => void
  setActiveProjectKey: (key: LocationKey | null) => void
  openSession: (id: string, options?: { keepActiveProject?: boolean }) => void
  setDraftProject: (choice: ProjectChoice | null) => void
  setDraftOpen: (draftOpen: boolean) => void
  setPaletteOpen: (open: boolean) => void
  setSearch: (search: string) => void
  setViewingSession: (id: string | null) => void
  createSession: (projectId: ProjectId | null, agent: AgentKind, choice: ModelChoice | null) => Session
  addSession: (session: Session) => void
  updateSession: (id: string, patch: Partial<Session>) => void
  changeSession: (id: string, change: (session: Session) => Session) => void
  deleteSession: (id: string) => void
  settleSessions: (ids: ReadonlySet<string>, at: number) => void
  placeSession: (id: string, patch: Partial<Pick<Session, PlacementField>>) => void
}

type PlacementField = 'pinnedAt' | 'archivedAt' | 'settledAt' | 'snoozedUntil'

export const newId = () => crypto.randomUUID()

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

const touch = (sessions: Array<Session>, id: string, change: (session: Session) => Session) =>
  sessions.map((session) => (session.id === id ? { ...change(session), updatedAt: Date.now() } : session))

export const locationKeyOf = (session: Pick<Session, 'projectId' | 'scratchPath'>): LocationKey | null =>
  session.projectId ?? session.scratchPath

const markUsed = (projects: Array<Project>, id: string | null) =>
  id === null
    ? projects
    : projects.map((project) => (project.id === id ? { ...project, lastUsedAt: Date.now() } : project))

export const useWorkspace = create<WorkspaceStore>()((set, get) => ({
  projects: [],
  sessions: [],
  projectFilter: null,
  lastSessionId: null,
  activeProjectKey: null,
  draftProject: null,
  draftOpen: false,
  paletteOpen: false,
  search: '',
  viewingSessionId: null,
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
      const sessions = state.sessions.filter((session) => session.projectId !== id)
      return {
        projects: state.projects.filter((project) => project.id !== id),
        sessions,
        projectFilter: state.projectFilter === id ? null : state.projectFilter,
        draftProject: state.draftProject === id ? null : state.draftProject,
        activeProjectKey: state.activeProjectKey === id ? null : state.activeProjectKey,
        lastSessionId: sessions.some((session) => session.id === state.lastSessionId) ? state.lastSessionId : null
      }
    }),
  setProjectFilter: (projectFilter) => set({ projectFilter }),
  setActiveProjectKey: (activeProjectKey) => set({ activeProjectKey }),
  openSession: (id, options) =>
    set((state) => {
      const session = state.sessions.find((candidate) => candidate.id === id)
      const sessions = session?.unread
        ? state.sessions.map((candidate) => (candidate.id === id ? { ...candidate, unread: false } : candidate))
        : state.sessions
      const follows = session !== undefined && !options?.keepActiveProject
      const focus = { draftOpen: false, activeProjectKey: follows ? locationKeyOf(session) : state.activeProjectKey }
      if (state.lastSessionId === id) return { sessions, ...focus }
      return { sessions, ...focus, lastSessionId: id, projects: markUsed(state.projects, session?.projectId ?? null) }
    }),
  setDraftProject: (draftProject) => set({ draftProject }),
  setDraftOpen: (draftOpen) => set({ draftOpen }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setSearch: (search) => set({ search }),
  setViewingSession: (viewingSessionId) => set({ viewingSessionId }),
  createSession: (projectId, agent, choice) => {
    const now = Date.now()
    const session: Session = {
      id: newId(),
      projectId,
      scratchPath: null,
      title: 'New session',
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
      subSessions: []
    }
    set((state) => ({
      sessions: [session, ...state.sessions],
      lastSessionId: session.id,
      draftProject: null,
      projects: markUsed(state.projects, projectId)
    }))
    return session
  },
  addSession: (session) =>
    set((state) => ({ sessions: [session, ...state.sessions], projects: markUsed(state.projects, session.projectId) })),
  updateSession: (id, patch) =>
    set((state) => {
      const sessions = touch(state.sessions, id, (session) => ({ ...session, ...patch }))
      const before = state.sessions.find((session) => session.id === id)
      // A no-project session learns its scratch folder after it opens; the active location follows it there.
      const followsScratch =
        patch.scratchPath !== undefined &&
        before?.projectId === null &&
        (state.activeProjectKey === before.scratchPath ||
          (state.activeProjectKey === null && state.viewingSessionId === id))
      return followsScratch ? { sessions, activeProjectKey: patch.scratchPath ?? null } : { sessions }
    }),
  changeSession: (id, change) => set((state) => ({ sessions: touch(state.sessions, id, change) })),
  deleteSession: (id) =>
    set((state) => ({
      sessions: state.sessions.filter((session) => session.id !== id),
      lastSessionId: state.lastSessionId === id ? null : state.lastSessionId
    })),
  // Leaves `updatedAt` alone, unlike updateSession, so settling does not count as activity.
  settleSessions: (ids, at) =>
    set((state) => ({
      sessions: state.sessions.map((session) => (ids.has(session.id) ? { ...session, settledAt: at } : session))
    })),
  // Where a session sits in the list is not activity either, so `updatedAt` stays.
  placeSession: (id, patch) =>
    set((state) => ({
      sessions: state.sessions.map((session) => (session.id === id ? { ...session, ...patch } : session))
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
