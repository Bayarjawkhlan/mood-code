import { create } from 'zustand'

import type { AgentKind } from '@/lib/ipc'

import type { ChatItem, Project, ProjectChoice, Session, SidebarView } from './types'

type WorkspaceStore = {
  projects: Array<Project>
  sessions: Array<Session>
  sidebarView: SidebarView
  projectFilter: ProjectChoice | null
  lastSessionId: string | null
  draftProject: ProjectChoice | null
  paletteOpen: boolean
  search: string
  runningRuns: Record<string, string>
  addProject: (path: string) => { project: Project; isNew: boolean }
  updateProject: (id: string, patch: Partial<Omit<Project, 'id' | 'path'>>) => void
  removeProject: (id: string) => void
  setSidebarView: (view: SidebarView) => void
  setProjectFilter: (filter: ProjectChoice | null) => void
  openSession: (id: string) => void
  setDraftProject: (choice: ProjectChoice | null) => void
  setPaletteOpen: (open: boolean) => void
  setSearch: (search: string) => void
  createSession: (projectId: string | null, agent: AgentKind) => Session
  updateSession: (id: string, patch: Partial<Session>) => void
  deleteSession: (id: string) => void
  appendItem: (sessionId: string, item: ChatItem) => void
  patchLastTool: (sessionId: string, output: string, isError: boolean) => void
  setRunning: (sessionId: string, runId: string | null) => void
}

export const newId = () => crypto.randomUUID()

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

const touch = (sessions: Array<Session>, id: string, change: (session: Session) => Session) =>
  sessions.map((session) => (session.id === id ? { ...change(session), updatedAt: Date.now() } : session))

const markUsed = (projects: Array<Project>, id: string | null) =>
  id === null
    ? projects
    : projects.map((project) => (project.id === id ? { ...project, lastUsedAt: Date.now() } : project))

export const useWorkspace = create<WorkspaceStore>()((set, get) => ({
  projects: [],
  sessions: [],
  sidebarView: 'sessions',
  projectFilter: null,
  lastSessionId: null,
  draftProject: null,
  paletteOpen: false,
  search: '',
  runningRuns: {},
  addProject: (path) => {
    const existing = get().projects.find((project) => project.path === path)
    if (existing) return { project: existing, isNew: false }
    const project: Project = {
      id: newId(),
      name: baseName(path),
      path,
      image: null,
      imageCheckedAt: null,
      pinned: false,
      lastUsedAt: null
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
        lastSessionId: sessions.some((session) => session.id === state.lastSessionId) ? state.lastSessionId : null
      }
    }),
  setSidebarView: (sidebarView) => set({ sidebarView }),
  setProjectFilter: (projectFilter) => set({ projectFilter }),
  openSession: (id) =>
    set((state) => {
      if (state.lastSessionId === id) return state
      const projectId = state.sessions.find((session) => session.id === id)?.projectId ?? null
      return { lastSessionId: id, projects: markUsed(state.projects, projectId) }
    }),
  setDraftProject: (draftProject) => set({ draftProject }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setSearch: (search) => set({ search }),
  createSession: (projectId, agent) => {
    const now = Date.now()
    const session: Session = {
      id: newId(),
      projectId,
      scratchPath: null,
      title: 'New session',
      agent,
      externalId: null,
      createdAt: now,
      updatedAt: now,
      settledAt: null,
      snoozedUntil: null,
      turnStartedAt: null,
      lastTurnEndedAt: null,
      lastTurnDurationMs: null,
      lastTurnStatus: null,
      items: []
    }
    set((state) => ({
      sessions: [session, ...state.sessions],
      lastSessionId: session.id,
      draftProject: null,
      projects: markUsed(state.projects, projectId)
    }))
    return session
  },
  updateSession: (id, patch) =>
    set((state) => ({ sessions: touch(state.sessions, id, (session) => ({ ...session, ...patch })) })),
  deleteSession: (id) =>
    set((state) => ({
      sessions: state.sessions.filter((session) => session.id !== id),
      lastSessionId: state.lastSessionId === id ? null : state.lastSessionId
    })),
  appendItem: (sessionId, item) =>
    set((state) => ({
      sessions: touch(state.sessions, sessionId, (session) => ({ ...session, items: [...session.items, item] }))
    })),
  patchLastTool: (sessionId, output, isError) =>
    set((state) => ({
      sessions: touch(state.sessions, sessionId, (session) => {
        const index = session.items.findLastIndex((item) => item.kind === 'tool' && item.output === null)
        if (index === -1) return session
        const items = session.items.map((item, position) =>
          position === index && item.kind === 'tool' ? { ...item, output, isError } : item
        )
        return { ...session, items }
      })
    })),
  setRunning: (sessionId, runId) =>
    set((state) => {
      const runningRuns = { ...state.runningRuns }
      if (runId) runningRuns[sessionId] = runId
      else delete runningRuns[sessionId]
      return { runningRuns }
    })
}))
