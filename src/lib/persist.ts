import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { useLayout } from '@/features/shell/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Project, Session, SidebarView, TurnStatus } from '@/features/workspace/types'

import { ipc } from './ipc'

const STATE_VERSION = 2

type WorkspaceState = ReturnType<typeof useWorkspace.getState>
type LayoutState = ReturnType<typeof useLayout.getState>

type PersistedState = {
  version: typeof STATE_VERSION
  settings: Settings
  workspace: Pick<WorkspaceState, 'projects' | 'sessions' | 'sidebarView' | 'projectFilter' | 'lastSessionId'>
  layout: Pick<
    LayoutState,
    'sidebarOpen' | 'editorOpen' | 'terminalOpen' | 'terminalPosition' | 'sidebarWidth' | 'editorWidth'
  >
}

type Parsed = { kind: 'empty' } | { kind: 'loaded'; state: PersistedState } | { kind: 'unreadable'; reason: string }

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const stringOr = <T>(value: unknown, fallback: T) => (typeof value === 'string' ? value : fallback)
const numberOr = <T>(value: unknown, fallback: T) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback
const oneOf = <T extends string, F>(value: unknown, options: ReadonlyArray<T>, fallback: F): T | F =>
  options.includes(value as T) ? (value as T) : fallback

const SIDEBAR_VIEWS: ReadonlyArray<SidebarView> = ['sessions', 'files', 'git']
const TURN_STATUSES: ReadonlyArray<TurnStatus> = ['done', 'failed', 'stopped']

const parseProject = (raw: unknown): Project | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.path !== 'string') return null
  return {
    id: raw.id,
    path: raw.path,
    name: stringOr(raw.name, raw.path),
    image: stringOr(raw.image, null),
    imageCheckedAt: numberOr(raw.imageCheckedAt, null),
    pinned: raw.pinned === true,
    lastUsedAt: numberOr(raw.lastUsedAt, null)
  }
}

// A turn cannot outlive the app, so a session saved mid-run is restored as stopped.
const parseSession = (raw: unknown): Session | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const createdAt = numberOr(raw.createdAt, Date.now())
  const updatedAt = numberOr(raw.updatedAt, createdAt)
  const interruptedAt = numberOr(raw.turnStartedAt, null)
  return {
    id: raw.id,
    projectId: stringOr(raw.projectId, null),
    scratchPath: stringOr(raw.scratchPath, null),
    title: stringOr(raw.title, 'New session'),
    agent: oneOf(raw.agent, ['claude', 'codex'], 'claude'),
    externalId: stringOr(raw.externalId, null),
    createdAt,
    updatedAt,
    settledAt: numberOr(raw.settledAt, null),
    snoozedUntil: numberOr(raw.snoozedUntil, null),
    turnStartedAt: null,
    lastTurnEndedAt: interruptedAt === null ? numberOr(raw.lastTurnEndedAt, null) : updatedAt,
    lastTurnDurationMs: interruptedAt === null ? numberOr(raw.lastTurnDurationMs, null) : updatedAt - interruptedAt,
    lastTurnStatus: interruptedAt === null ? oneOf(raw.lastTurnStatus, TURN_STATUSES, null) : 'stopped',
    items: Array.isArray(raw.items) ? (raw.items as Array<ChatItem>) : []
  }
}

const parseList = <T>(raw: unknown, parse: (item: unknown) => T | null) =>
  Array.isArray(raw) ? raw.map(parse).filter((item): item is T => item !== null) : []

const parseSettings = (raw: unknown): Settings => {
  const stored = isRecord(raw) ? raw : {}
  const settings: Json = { ...DEFAULT_SETTINGS }
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (typeof stored[key] === typeof fallback) settings[key] = stored[key]
  }
  return settings as Settings
}

const parseLayout = (raw: unknown): PersistedState['layout'] => {
  const stored = isRecord(raw) ? raw : {}
  const defaults = useLayout.getState()
  return {
    sidebarOpen: typeof stored.sidebarOpen === 'boolean' ? stored.sidebarOpen : defaults.sidebarOpen,
    editorOpen: oneOf(stored.editorOpen, ['auto', 'shown', 'hidden'], defaults.editorOpen),
    terminalOpen: typeof stored.terminalOpen === 'boolean' ? stored.terminalOpen : defaults.terminalOpen,
    terminalPosition: oneOf(stored.terminalPosition, ['bottom', 'right'], defaults.terminalPosition),
    sidebarWidth: numberOr(stored.sidebarWidth, defaults.sidebarWidth),
    editorWidth: numberOr(stored.editorWidth, defaults.editorWidth)
  }
}

const parseWorkspace = (raw: Json, version: 1 | 2): PersistedState['workspace'] => {
  const projects = parseList(raw.projects, parseProject)
  const sessions = parseList(raw.sessions, parseSession)
  const sidebarView = oneOf(raw.sidebarView, SIDEBAR_VIEWS, 'sessions')
  if (version === 1) {
    // Version 1 had a picked active project; its newest session keeps Files and Source control on that project.
    const activeProjectId = stringOr(raw.activeProjectId, null)
    const lastSession = sessions
      .filter((session) => session.projectId === activeProjectId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    return { projects, sessions, sidebarView, projectFilter: null, lastSessionId: lastSession?.id ?? null }
  }
  const filter = stringOr(raw.projectFilter, null)
  const projectFilter = filter === NO_PROJECT || projects.some((project) => project.id === filter) ? filter : null
  const lastSessionId = stringOr(raw.lastSessionId, null)
  return {
    projects,
    sessions,
    sidebarView,
    projectFilter,
    lastSessionId: sessions.some((session) => session.id === lastSessionId) ? lastSessionId : null
  }
}

const parseState = (raw: unknown): Parsed => {
  if (raw === null || raw === undefined) return { kind: 'empty' }
  if (!isRecord(raw)) return { kind: 'unreadable', reason: 'state is not an object' }
  if (raw.version !== 1 && raw.version !== 2)
    return { kind: 'unreadable', reason: `unknown version ${String(raw.version)}` }
  return {
    kind: 'loaded',
    state: {
      version: STATE_VERSION,
      settings: parseSettings(raw.settings),
      workspace: parseWorkspace(isRecord(raw.workspace) ? raw.workspace : {}, raw.version),
      layout: parseLayout(raw.layout)
    }
  }
}

const snapshot = (): PersistedState => {
  const { update: _update, ...settings } = useSettings.getState()
  const { projects, sessions, sidebarView, projectFilter, lastSessionId } = useWorkspace.getState()
  const { sidebarOpen, editorOpen, terminalOpen, terminalPosition, sidebarWidth, editorWidth } = useLayout.getState()
  return {
    version: STATE_VERSION,
    settings,
    workspace: { projects, sessions, sidebarView, projectFilter, lastSessionId },
    layout: { sidebarOpen, editorOpen, terminalOpen, terminalPosition, sidebarWidth, editorWidth }
  }
}

const PERSISTED_WORKSPACE_KEYS = ['projects', 'sessions', 'sidebarView', 'projectFilter', 'lastSessionId'] as const

export const hydrate = async () => {
  let parsed: Parsed
  try {
    parsed = parseState(await ipc.loadState())
  } catch (error) {
    parsed = { kind: 'unreadable', reason: String(error) }
  }

  if (parsed.kind === 'unreadable') {
    // Saving now would overwrite the user's file with defaults, so this run does not persist.
    console.error('Could not load saved state; changes will not be saved this run:', parsed.reason)
    return
  }
  if (parsed.kind === 'loaded') {
    useSettings.setState(parsed.state.settings)
    useWorkspace.setState(parsed.state.workspace)
    useLayout.setState(parsed.state.layout)
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      ipc.saveState(snapshot()).catch((error: unknown) => console.error('Could not save state', error))
    }, 400)
  }
  useSettings.subscribe(save)
  useLayout.subscribe(save)
  useWorkspace.subscribe((state, previous) => {
    if (PERSISTED_WORKSPACE_KEYS.some((key) => state[key] !== previous[key])) save()
  })
}
