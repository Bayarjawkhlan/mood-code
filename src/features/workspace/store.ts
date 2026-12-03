import { create } from 'zustand'

import type { AgentKind } from '@/lib/ipc'

import type { ChatItem, Project, Session, SessionFilter, SidebarView } from './types'

type WorkspaceStore = {
  projects: Array<Project>
  sessions: Array<Session>
  activeProjectId: string | null
  sidebarView: SidebarView
  sessionFilter: SessionFilter
  search: string
  runningRuns: Record<string, string>
  addProject: (path: string) => Project
  removeProject: (id: string) => void
  setActiveProject: (id: string | null) => void
  setSidebarView: (view: SidebarView) => void
  setSessionFilter: (filter: SessionFilter) => void
  setSearch: (search: string) => void
  createSession: (projectId: string, agent: AgentKind) => Session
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

export const useWorkspace = create<WorkspaceStore>()((set, get) => ({
  projects: [],
  sessions: [],
  activeProjectId: null,
  sidebarView: 'sessions',
  sessionFilter: 'active',
  search: '',
  runningRuns: {},
  addProject: (path) => {
    const existing = get().projects.find((project) => project.path === path)
    if (existing) {
      set({ activeProjectId: existing.id })
      return existing
    }
    const project = { id: newId(), name: baseName(path), path }
    set((state) => ({ projects: [...state.projects, project], activeProjectId: project.id }))
    return project
  },
  removeProject: (id) =>
    set((state) => ({
      projects: state.projects.filter((project) => project.id !== id),
      sessions: state.sessions.filter((session) => session.projectId !== id),
      activeProjectId: state.activeProjectId === id ? null : state.activeProjectId
    })),
  setActiveProject: (activeProjectId) => set({ activeProjectId }),
  setSidebarView: (sidebarView) => set({ sidebarView }),
  setSessionFilter: (sessionFilter) => set({ sessionFilter }),
  setSearch: (search) => set({ search }),
  createSession: (projectId, agent) => {
    const now = Date.now()
    const session: Session = {
      id: newId(),
      projectId,
      title: 'New session',
      agent,
      externalId: null,
      createdAt: now,
      updatedAt: now,
      settledAt: null,
      snoozedUntil: null,
      items: []
    }
    set((state) => ({ sessions: [session, ...state.sessions], activeProjectId: projectId }))
    return session
  },
  updateSession: (id, patch) =>
    set((state) => ({ sessions: touch(state.sessions, id, (session) => ({ ...session, ...patch })) })),
  deleteSession: (id) => set((state) => ({ sessions: state.sessions.filter((session) => session.id !== id) })),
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
