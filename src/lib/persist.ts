import { formatterSnapshot, hydrateFormatter, useFormatter } from '@/features/formatter/store'
import { accountsSnapshot, hydrateAccounts, initAccounts, useAccounts } from '@/features/models/store'
import { parseChoice } from '@/features/models/utils'
import { ACCESS_OPTIONS, AGENT_OPTIONS, FONT_SIZES } from '@/features/settings/constants'
import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { DEFAULT_TERMINAL_HEIGHT, DEFAULT_TERMINAL_WIDTH } from '@/features/shell/constants'
import { useLayout } from '@/features/shell/store'
import { hydrateShortcuts, shortcutsSnapshot, useShortcuts } from '@/features/shortcuts/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useProjectIcons, useWorkspace } from '@/features/workspace/store'
import type {
  ChatItem,
  FileSnapshot,
  Project,
  ProjectId,
  PromptImage,
  QueuedPrompt,
  Session,
  SidebarView,
  SubSession,
  TurnStatus
} from '@/features/workspace/types'

import { type Access, type AgentKind, ipc, type PendingStart, type SubagentStatus } from './ipc'

const STATE_VERSION = 3

type WorkspaceState = ReturnType<typeof useWorkspace.getState>
type LayoutState = ReturnType<typeof useLayout.getState>

type PersistedState = {
  version: typeof STATE_VERSION
  settings: Settings
  workspace: Pick<WorkspaceState, 'projects' | 'sessions' | 'sidebarView' | 'projectFilter' | 'lastSessionId'>
  layout: Pick<
    LayoutState,
    | 'sidebarOpen'
    | 'editorOpen'
    | 'terminalOpen'
    | 'terminalPosition'
    | 'terminalHeight'
    | 'terminalWidth'
    | 'sidebarWidth'
    | 'editorWidth'
  >
  accounts: ReturnType<typeof accountsSnapshot>
  formatter: ReturnType<typeof formatterSnapshot>
  shortcuts: ReturnType<typeof shortcutsSnapshot>
}

// The accounts, formatter and shortcuts slices are validated by their own stores when hydrated.
type LoadedState = Omit<PersistedState, 'accounts' | 'formatter' | 'shortcuts'> & {
  accounts: unknown
  formatter: unknown
  shortcuts: unknown
}

type Parsed = { kind: 'empty' } | { kind: 'loaded'; state: LoadedState } | { kind: 'unreadable'; reason: string }

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const stringOr = <T>(value: unknown, fallback: T) => (typeof value === 'string' ? value : fallback)
const numberOr = <T>(value: unknown, fallback: T) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback
const oneOf = <T extends string, F>(value: unknown, options: ReadonlyArray<T>, fallback: F): T | F =>
  options.includes(value as T) ? (value as T) : fallback
const nearest = (value: unknown, options: ReadonlyArray<number>, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? options.reduce((best, option) => (Math.abs(option - value) < Math.abs(best - value) ? option : best), fallback)
    : fallback

const SIDEBAR_VIEWS: ReadonlyArray<SidebarView> = ['sessions', 'files', 'git']
const TURN_STATUSES: ReadonlyArray<TurnStatus> = ['done', 'failed', 'stopped']
const SUBAGENT_STATUSES: ReadonlyArray<SubagentStatus> = ['running', 'done', 'failed', 'stopped']
const ACCESS_LEVELS: ReadonlyArray<Access> = ACCESS_OPTIONS.map((option) => option.id)
const AGENT_KINDS: ReadonlyArray<AgentKind> = AGENT_OPTIONS.map((option) => option.id)

const parseProject = (raw: unknown): Project | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.path !== 'string') return null
  return {
    id: raw.id as ProjectId,
    path: raw.path,
    name: stringOr(raw.name, raw.path),
    image: stringOr(raw.image, null),
    imageCheckedAt: numberOr(raw.imageCheckedAt, null),
    pinned: raw.pinned === true,
    lastUsedAt: numberOr(raw.lastUsedAt, null)
  }
}

const parseImage = (raw: unknown): PromptImage | null => {
  if (!isRecord(raw) || typeof raw.mediaType !== 'string' || typeof raw.dataBase64 !== 'string') return null
  return { name: stringOr(raw.name, 'image'), mediaType: raw.mediaType, dataBase64: raw.dataBase64 }
}

const parseFileSnapshot = (raw: Json): FileSnapshot => {
  const snapshot = raw.fileSnapshot
  if (!isRecord(snapshot)) {
    // Items saved before `fileSnapshot` kept only the turn id of a snapshot that was taken.
    return typeof raw.checkpointTurnId === 'string' ? { kind: 'taken', turnId: raw.checkpointTurnId } : { kind: 'none' }
  }
  if (snapshot.kind === 'taken' && typeof snapshot.turnId === 'string')
    return { kind: 'taken', turnId: snapshot.turnId }
  return snapshot.kind === 'notGitRepo' ? { kind: 'notGitRepo' } : { kind: 'none' }
}

// Version 2 items had no message ids, checkpoints, images or tool ids; those default to "none".
const parseItem = (raw: unknown): ChatItem | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const { id } = raw
  switch (raw.kind) {
    case 'user':
      return {
        id,
        kind: 'user',
        text: stringOr(raw.text, ''),
        images: parseList(raw.images, parseImage),
        messageId: stringOr(raw.messageId, null),
        fileSnapshot: parseFileSnapshot(raw)
      }
    case 'assistant':
      return { id, kind: 'assistant', text: stringOr(raw.text, '') }
    case 'tool':
      return {
        id,
        kind: 'tool',
        toolId: stringOr(raw.toolId, null),
        name: stringOr(raw.name, 'tool'),
        detail: stringOr(raw.detail, ''),
        // A tool still running when the app quit never gets its result.
        output: stringOr(raw.output, ''),
        isError: raw.isError === true
      }
    case 'subSession':
      return typeof raw.subSessionId === 'string' ? { id, kind: 'subSession', subSessionId: raw.subSessionId } : null
    case 'notice':
      return { id, kind: 'notice', text: stringOr(raw.text, ''), tone: oneOf(raw.tone, ['info', 'error'], 'info') }
    default:
      return null
  }
}

const parseSubSession = (raw: unknown): SubSession | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const status = oneOf(raw.status, SUBAGENT_STATUSES, 'done')
  return {
    id: raw.id,
    kind: oneOf(raw.kind, ['subagent', 'side'], 'subagent'),
    title: stringOr(raw.title, 'Subagent'),
    description: stringOr(raw.description, ''),
    status: status === 'running' ? 'stopped' : status,
    createdAt: numberOr(raw.createdAt, Date.now()),
    items: parseList(raw.items, parseItem)
  }
}

const parseQueued = (raw: unknown): QueuedPrompt | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string') return null
  return { id: raw.id, text: raw.text, images: parseList(raw.images, parseImage) }
}

// A turn cannot outlive the app, so a session saved mid-run is restored as stopped.
const parseSession = (raw: unknown, projectIds: ReadonlyMap<string, ProjectId>): Session | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const createdAt = numberOr(raw.createdAt, Date.now())
  const updatedAt = numberOr(raw.updatedAt, createdAt)
  const interruptedAt = numberOr(raw.turnStartedAt, null)
  return {
    id: raw.id,
    projectId: projectIds.get(stringOr(raw.projectId, '')) ?? null,
    scratchPath: stringOr(raw.scratchPath, null),
    title: stringOr(raw.title, 'New session'),
    agent: oneOf(raw.agent, AGENT_KINDS, 'claude'),
    externalId: stringOr(raw.externalId, null),
    pendingStart: parsePendingStart(raw.pendingStart),
    createdAt,
    updatedAt,
    settledAt: numberOr(raw.settledAt, null),
    snoozedUntil: numberOr(raw.snoozedUntil, null),
    turnStartedAt: null,
    lastTurnEndedAt: interruptedAt === null ? numberOr(raw.lastTurnEndedAt, null) : updatedAt,
    lastTurnDurationMs: interruptedAt === null ? numberOr(raw.lastTurnDurationMs, null) : updatedAt - interruptedAt,
    lastTurnStatus: interruptedAt === null ? oneOf(raw.lastTurnStatus, TURN_STATUSES, null) : 'stopped',
    choice: parseChoice(raw.choice),
    queue: parseList(raw.queue, parseQueued),
    unread: raw.unread === true,
    items: parseList(raw.items, parseItem),
    subSessions: parseList(raw.subSessions, parseSubSession)
  }
}

const parsePendingStart = (raw: unknown): PendingStart | null => {
  if (!isRecord(raw) || typeof raw.sessionId !== 'string') return null
  const { sessionId } = raw
  switch (raw.kind) {
    case 'new':
    case 'resume':
      return { kind: raw.kind, sessionId }
    case 'resumeAt':
      return typeof raw.at === 'string' ? { kind: 'resumeAt', sessionId, at: raw.at } : null
    case 'fork':
      return typeof raw.from === 'string' && (raw.at === null || typeof raw.at === 'string')
        ? { kind: 'fork', from: raw.from, at: raw.at, sessionId }
        : null
    default:
      return null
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
  return {
    ...(settings as Settings),
    defaultAgent: oneOf(stored.defaultAgent, AGENT_KINDS, DEFAULT_SETTINGS.defaultAgent),
    access: oneOf(stored.access, ACCESS_LEVELS, DEFAULT_SETTINGS.access),
    editorFontSize: nearest(stored.editorFontSize, FONT_SIZES, DEFAULT_SETTINGS.editorFontSize),
    terminalFontSize: nearest(stored.terminalFontSize, FONT_SIZES, DEFAULT_SETTINGS.terminalFontSize)
  }
}

const parseLayout = (raw: unknown): PersistedState['layout'] => {
  const stored = isRecord(raw) ? raw : {}
  const defaults = useLayout.getState()
  return {
    sidebarOpen: typeof stored.sidebarOpen === 'boolean' ? stored.sidebarOpen : defaults.sidebarOpen,
    editorOpen: oneOf(stored.editorOpen, ['auto', 'shown', 'hidden'], defaults.editorOpen),
    terminalOpen: typeof stored.terminalOpen === 'boolean' ? stored.terminalOpen : defaults.terminalOpen,
    terminalPosition: oneOf(stored.terminalPosition, ['bottom', 'right'], defaults.terminalPosition),
    terminalHeight: numberOr(stored.terminalHeight, DEFAULT_TERMINAL_HEIGHT),
    terminalWidth: numberOr(stored.terminalWidth, DEFAULT_TERMINAL_WIDTH),
    sidebarWidth: numberOr(stored.sidebarWidth, defaults.sidebarWidth),
    editorWidth: numberOr(stored.editorWidth, defaults.editorWidth)
  }
}

const parseWorkspace = (raw: Json, version: 1 | 2 | 3): PersistedState['workspace'] => {
  const projects = parseList(raw.projects, parseProject)
  const projectIds = new Map(projects.map((project) => [project.id as string, project.id]))
  const sessions = parseList(raw.sessions, (session) => parseSession(session, projectIds))
  const sidebarView = oneOf(raw.sidebarView, SIDEBAR_VIEWS, 'sessions')
  if (version === 1) {
    // Version 1 had a picked active project; its newest session keeps Files and Source control on that project.
    const activeProjectId = stringOr(raw.activeProjectId, null)
    const lastSession = sessions
      .filter((session) => session.projectId === activeProjectId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    return { projects, sessions, sidebarView, projectFilter: null, lastSessionId: lastSession?.id ?? null }
  }
  const filter = stringOr(raw.projectFilter, '')
  const projectFilter = filter === NO_PROJECT ? NO_PROJECT : (projectIds.get(filter) ?? null)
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
  if (raw.version !== 1 && raw.version !== 2 && raw.version !== 3)
    return { kind: 'unreadable', reason: `unknown version ${String(raw.version)}` }
  return {
    kind: 'loaded',
    state: {
      version: STATE_VERSION,
      settings: parseSettings(raw.settings),
      workspace: parseWorkspace(isRecord(raw.workspace) ? raw.workspace : {}, raw.version),
      layout: parseLayout(raw.layout),
      accounts: raw.accounts,
      formatter: raw.formatter,
      shortcuts: raw.shortcuts
    }
  }
}

const snapshot = (): PersistedState => {
  const { update: _update, ...settings } = useSettings.getState()
  const { projects, sessions, sidebarView, projectFilter, lastSessionId } = useWorkspace.getState()
  const layout = useLayout.getState()
  return {
    version: STATE_VERSION,
    settings,
    workspace: { projects, sessions, sidebarView, projectFilter, lastSessionId },
    layout: {
      sidebarOpen: layout.sidebarOpen,
      editorOpen: layout.editorOpen,
      terminalOpen: layout.terminalOpen,
      terminalPosition: layout.terminalPosition,
      terminalHeight: layout.terminalHeight,
      terminalWidth: layout.terminalWidth,
      sidebarWidth: layout.sidebarWidth,
      editorWidth: layout.editorWidth
    },
    accounts: accountsSnapshot(),
    formatter: formatterSnapshot(),
    shortcuts: shortcutsSnapshot()
  }
}

const PERSISTED_WORKSPACE_KEYS = ['projects', 'sessions', 'sidebarView', 'projectFilter', 'lastSessionId'] as const
const PERSISTED_ACCOUNT_KEYS = ['accounts', 'usage', 'favorites', 'lastChoice'] as const

// Older states kept project images as data URLs; each is written out once and replaced by its file path.
const moveImageToFile = async (project: Project): Promise<Project> => {
  if (!project.image?.startsWith('data:')) return project
  try {
    const path = await ipc.saveProjectIcon(project.id, project.image)
    useProjectIcons.getState().remember(path, project.image)
    return { ...project, image: path }
  } catch (error) {
    console.error(`Could not move the image of ${project.name} to a file`, error)
    return project
  }
}

export const hydrate = async (): Promise<string | null> => {
  let parsed: Parsed
  try {
    parsed = parseState(await ipc.loadState())
  } catch (error) {
    parsed = { kind: 'unreadable', reason: String(error) }
  }

  let notice: string | null = null
  if (parsed.kind === 'unreadable') {
    console.error('Could not load saved state:', parsed.reason)
    try {
      const backup = await ipc.backupState()
      notice = backup
        ? `Your saved state could not be read, so Mood Code started fresh. The old file is kept as ${backup}.`
        : 'Your saved state could not be read, so Mood Code started fresh.'
    } catch (error) {
      void initAccounts()
      // Saving now would overwrite the unreadable file with defaults, so this run does not persist.
      return `Your saved state could not be read or moved aside, so changes in this run are not saved. ${String(error)}`
    }
  }
  let movedImages = false
  if (parsed.kind === 'loaded') {
    const { workspace } = parsed.state
    const projects = await Promise.all(workspace.projects.map(moveImageToFile))
    movedImages = projects.some((project, index) => project !== workspace.projects[index])
    useSettings.setState(parsed.state.settings)
    useWorkspace.setState({ ...workspace, projects })
    useLayout.setState(parsed.state.layout)
    hydrateAccounts(parsed.state.accounts)
    hydrateFormatter(parsed.state.formatter)
    hydrateShortcuts(parsed.state.shortcuts)
  }
  void initAccounts()

  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      ipc.saveState(snapshot()).catch((error: unknown) => console.error('Could not save state', error))
    }, 400)
  }
  useSettings.subscribe(save)
  useLayout.subscribe(save)
  useFormatter.subscribe(save)
  useShortcuts.subscribe((state, previous) => {
    if (state.overrides !== previous.overrides) save()
  })
  useAccounts.subscribe((state, previous) => {
    if (PERSISTED_ACCOUNT_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useWorkspace.subscribe((state, previous) => {
    if (PERSISTED_WORKSPACE_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  if (movedImages) save()
  return notice
}
