import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { isGrantableDir } from '@/features/composer/utils'
import { revealInFinder } from '@/features/files/utils'
import {
  PERSISTED_MEMORY_KEYS,
  hydrateMemory,
  memorySnapshot,
  parseMemoryChange,
  useMemory
} from '@/features/memory/store'
import { hydrateProviders, initProviders, providersSnapshot, useProviders } from '@/features/models/store'
import { parseChoice } from '@/features/models/utils'
import { parseThreadParent } from '@/features/orchestration/views'
import { hydratePlugins, pluginsSnapshot, usePlugins } from '@/features/plugins/store'
import { hydrateReviewNotes, reviewNotesSnapshot, useReviewNotes } from '@/features/review-notes/store'
import { RIGHT_SIDEBAR_TABS } from '@/features/right-sidebar/constants'
import type { RightSidebarTabId } from '@/features/right-sidebar/types'
import { hydrateSchedules, schedulesSnapshot, useSchedules } from '@/features/schedules/store'
import { migrateScheduleThreads } from '@/features/schedules/utils'
import { parseScript } from '@/features/scripts/utils'
import { AGENT_OPTIONS, COMMIT_AGENT_OPTIONS, FONT_SIZES } from '@/features/settings/constants'
import { migrateFallbackChain } from '@/features/settings/fallback-chain'
import {
  parseLegacySavedPrompts,
  savedPromptsMarkdown,
  unreadableSavedPrompts
} from '@/features/settings/saved-prompts'
import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { parseAccess, parseSettingsAdditions } from '@/features/settings/utils'
import { ZOOM_MAX, ZOOM_MIN } from '@/features/shell/constants'
import { useLayout } from '@/features/shell/store'
import { hydrateShortcuts, shortcutsSnapshot, useShortcuts } from '@/features/shortcuts/store'
import { hydrateSplits, splitsSnapshot, useSplits } from '@/features/splits/store'
import { isKnownTheme } from '@/features/themes/utils'
import { NO_PROJECT, PROJECT_COLORS, PROJECT_ICONS } from '@/features/workspace/constants'
import { locationKeyOf, useProjectIcons, useWorkspace } from '@/features/workspace/store'
import type {
  ChatItem,
  FileSnapshot,
  LinkedPullRequest,
  Project,
  ProjectId,
  PromptImage,
  QueuedPrompt,
  ScheduleLink,
  SubThread,
  SyncConflict,
  Thread,
  ThreadFallback,
  ThreadLimit,
  ThreadWorktree,
  TurnRecord,
  TurnStatus
} from '@/features/workspace/types'
import { assignMissingColors, cleanInitials } from '@/features/workspace/utils'
import { migrateWorktreeSettings } from '@/features/worktrees/migrate'
import { ipc } from './ipc'
import type { AgentKind, PendingStart, PrState, SubagentStatus, ToolEdit } from './ipc'

const STATE_VERSION = 7

type WorkspaceState = ReturnType<typeof useWorkspace.getState>
type LayoutState = ReturnType<typeof useLayout.getState>

type PersistedState = {
  version: typeof STATE_VERSION
  // `savedPrompts` stays until they are written to saved-prompts.md, so a failed export never loses them.
  settings: Settings & { savedPrompts?: unknown }
  workspace: Pick<WorkspaceState, 'projects' | 'threads' | 'projectFilter' | 'lastThreadId' | 'activeProjectKey'>
  layout: Pick<
    LayoutState,
    | 'sidebarOpen'
    | 'rightSidebarOpen'
    | 'rightSidebarTab'
    | 'terminalOpen'
    | 'terminalHeight'
    | 'sidebarWidth'
    | 'editorWidth'
    | 'rightSidebarWidth'
    | 'zoom'
  >
  providers: ReturnType<typeof providersSnapshot>
  plugins: ReturnType<typeof pluginsSnapshot>
  // Kept as saved before plugins, so an older Mood Code still finds its formatter prompts.
  formatter?: unknown
  shortcuts: ReturnType<typeof shortcutsSnapshot>
  splits: ReturnType<typeof splitsSnapshot>
  schedules: ReturnType<typeof schedulesSnapshot>
  memory: ReturnType<typeof memorySnapshot>
  reviewNotes: ReturnType<typeof reviewNotesSnapshot>
}

// The providers, plugins, shortcuts, splits, schedules, memory and review notes slices are validated by their own
// stores when hydrated.
type LoadedState = Omit<
  PersistedState,
  'settings' | 'providers' | 'plugins' | 'formatter' | 'shortcuts' | 'splits' | 'schedules' | 'memory' | 'reviewNotes'
> & {
  settings: Settings
  savedPrompts: unknown
  providers: unknown
  plugins: unknown
  formatter: unknown
  shortcuts: unknown
  splits: unknown
  schedules: unknown
  memory: unknown
  reviewNotes: unknown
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

const RIGHT_SIDEBAR_TAB_IDS: ReadonlyArray<RightSidebarTabId> = RIGHT_SIDEBAR_TABS.map((tab) => tab.id)
const TURN_STATUSES: ReadonlyArray<TurnStatus> = ['done', 'failed', 'stopped']
const SUBAGENT_STATUSES: ReadonlyArray<SubagentStatus> = ['running', 'done', 'failed', 'stopped']
const AGENT_KINDS: ReadonlyArray<AgentKind> = AGENT_OPTIONS.map((option) => option.id)
const PR_STATES: ReadonlyArray<PrState> = ['open', 'draft', 'merged', 'closed']

const parseProject = (raw: unknown): Project | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.path !== 'string') return null
  const initials = cleanInitials(stringOr(raw.initials, ''))
  return {
    id: raw.id as ProjectId,
    path: raw.path,
    name: stringOr(raw.name, raw.path),
    image: stringOr(raw.image, null),
    imageCheckedAt: numberOr(raw.imageCheckedAt, null),
    pinned: raw.pinned === true,
    lastUsedAt: numberOr(raw.lastUsedAt, null),
    scripts: parseList(raw.scripts, parseScript),
    icon: oneOf(
      raw.icon,
      PROJECT_ICONS.map((icon) => icon.id),
      null
    ),
    initials: initials === '' ? null : initials,
    color: oneOf(
      raw.color,
      PROJECT_COLORS.map((color) => color.id),
      null
    ),
    archived: raw.archived === true,
    threadDefaults: parseChoice(raw.threadDefaults),
    ...(typeof raw.lastRunsOn === 'string' && { lastRunsOn: raw.lastRunsOn }),
    ...(raw.syncEnvFiles === true && { syncEnvFiles: true }),
    ...(raw.mirror === true && { mirror: true }),
    ...(typeof raw.worktreeByDefault === 'boolean' && { worktreeByDefault: raw.worktreeByDefault }),
    ...(typeof raw.worktreeSetup === 'string' &&
      raw.worktreeSetup.trim() !== '' && { worktreeSetup: raw.worktreeSetup })
  }
}

const parseWorktree = (raw: unknown): { worktree?: ThreadWorktree } => {
  if (!isRecord(raw) || typeof raw.base !== 'string' || typeof raw.branch !== 'string') return {}
  const path = stringOr(raw.path, null)
  const isAbsolute = path?.startsWith('/') === true
  return {
    worktree: {
      base: raw.base,
      branch: raw.branch,
      path: isAbsolute ? path : null,
      root: isAbsolute ? (stringOr(raw.root, null) ?? path) : null
    }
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
  if (
    snapshot.kind === 'turn' &&
    typeof snapshot.turn === 'number' &&
    Number.isInteger(snapshot.turn) &&
    snapshot.turn >= 0
  )
    return { kind: 'turn', turn: snapshot.turn }
  if (snapshot.kind === 'taken' && typeof snapshot.turnId === 'string')
    return { kind: 'taken', turnId: snapshot.turnId }
  return snapshot.kind === 'notGitRepo' ? { kind: 'notGitRepo' } : { kind: 'none' }
}

const parseConflict = (raw: unknown): SyncConflict | null => {
  if (!isRecord(raw) || typeof raw.path !== 'string') return null
  const kind = oneOf(raw.kind, ['changed', 'deleted', 'unsafe'], null)
  return kind ? { path: raw.path, kind, copy: stringOr(raw.copy, null) } : null
}

const parseToolEdit = (raw: unknown): ToolEdit | null => {
  if (!isRecord(raw) || typeof raw.path !== 'string') return null
  return { path: raw.path, oldText: stringOr(raw.oldText, null), newText: stringOr(raw.newText, null) }
}

const parseTurn = (raw: unknown): TurnRecord | null => {
  if (!isRecord(raw) || typeof raw.durationMs !== 'number') return null
  const status = oneOf(raw.status, ['done', 'failed', 'stopped'], null)
  return status ? { durationMs: raw.durationMs, status, costUsd: numberOr(raw.costUsd, null) } : null
}

const count = (raw: unknown) => (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null)

// Version 2 items had no message ids, checkpoints, images or tool ids; those default to "none".
const parseItem = (raw: unknown): ChatItem | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const { id } = raw
  switch (raw.kind) {
    case 'user': {
      const turn = parseTurn(raw.turn)
      return {
        id,
        kind: 'user',
        text: stringOr(raw.text, ''),
        images: parseList(raw.images, parseImage),
        messageId: stringOr(raw.messageId, null),
        fileSnapshot: parseFileSnapshot(raw),
        ...(raw.handoff === true && { handoff: true }),
        ...(raw.beforeHandoff === true && { beforeHandoff: true }),
        ...(raw.wake === true && { wake: true }),
        ...(turn && { turn })
      }
    }
    case 'assistant':
      return { id, kind: 'assistant', text: stringOr(raw.text, '') }
    case 'tool': {
      const added = count(raw.added)
      const removed = count(raw.removed)
      return {
        id,
        kind: 'tool',
        toolId: stringOr(raw.toolId, null),
        name: stringOr(raw.name, 'tool'),
        detail: stringOr(raw.detail, ''),
        // A tool still running when the app quit never gets its result.
        output: stringOr(raw.output, ''),
        isError: raw.isError === true,
        ...(Array.isArray(raw.edits) && { edits: parseList(raw.edits, parseToolEdit) }),
        ...(added !== null && { added }),
        ...(removed !== null && { removed })
      }
    }
    case 'thinking':
      return { id, kind: 'thinking', text: stringOr(raw.text, '') }
    case 'subThread':
      return typeof raw.subThreadId === 'string' ? { id, kind: 'subThread', subThreadId: raw.subThreadId } : null
    case 'notice': {
      const conflicts = parseList(raw.conflicts, parseConflict)
      return {
        id,
        kind: 'notice',
        text: stringOr(raw.text, ''),
        tone: oneOf(raw.tone, ['info', 'error'], 'info'),
        ...(isRecord(raw.action) && raw.action.kind === 'runHere' && { action: { kind: 'runHere' } }),
        ...(isRecord(raw.action) && raw.action.kind === 'switchBack' && { action: { kind: 'switchBack' } }),
        ...(conflicts.length > 0 && { conflicts }),
        ...(typeof raw.root === 'string' && { root: raw.root })
      }
    }
    case 'handoff':
      return typeof raw.text === 'string'
        ? { id, kind: 'handoff', text: raw.text, target: stringOr(raw.target, ''), sendAt: numberOr(raw.sendAt, null) }
        : null
    case 'threadResult':
      return typeof raw.threadId === 'string' && typeof raw.text === 'string'
        ? {
            id,
            kind: 'threadResult',
            threadId: raw.threadId,
            title: stringOr(raw.title, ''),
            text: raw.text,
            delivered: raw.delivered !== false
          }
        : null
    case 'memory': {
      const change = parseMemoryChange(raw.change)
      return change ? { id, kind: 'memory', change, undone: raw.undone === true } : null
    }
    case 'questions': {
      if (!Array.isArray(raw.questions)) return null
      const questions = raw.questions
        .filter(isRecord)
        .map((question) => ({ header: stringOr(question.header, ''), question: stringOr(question.question, '') }))
      const answers = Array.isArray(raw.answers) ? raw.answers.map((answer) => stringOr(answer, '')) : null
      return { id, kind: 'questions', questions, answers }
    }
    default:
      return null
  }
}

const parseSubThread = (raw: unknown): SubThread | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const status = oneOf(raw.status, SUBAGENT_STATUSES, 'done')
  return {
    id: raw.id,
    kind: oneOf(raw.kind, ['subagent', 'side'], 'subagent'),
    title: stringOr(raw.title, 'Subagent'),
    description: stringOr(raw.description, ''),
    status: status === 'running' ? 'stopped' : status,
    createdAt: numberOr(raw.createdAt, Date.now()),
    ...(typeof raw.endedAt === 'number' ? { endedAt: raw.endedAt } : {}),
    items: parseList(raw.items, parseItem)
  }
}

const parseQueued = (raw: unknown): QueuedPrompt | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string') return null
  return { id: raw.id, text: raw.text, images: parseList(raw.images, parseImage) }
}

// A turn cannot outlive the app, so a thread saved mid-run is restored as stopped.
// `home` null (unreadable) drops every saved extra folder: none can be checked against the grant rules.
const parseThread = (raw: unknown, projectIds: ReadonlyMap<string, ProjectId>, home: string | null): Thread | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const createdAt = numberOr(raw.createdAt, Date.now())
  const updatedAt = numberOr(raw.updatedAt, createdAt)
  const interruptedAt = numberOr(raw.turnStartedAt, null)
  return {
    id: raw.id,
    projectId: projectIds.get(stringOr(raw.projectId, '')) ?? null,
    scratchPath: stringOr(raw.scratchPath, null),
    title: stringOr(raw.title, 'New thread'),
    agent: oneOf(raw.agent, AGENT_KINDS, 'claude'),
    externalId: stringOr(raw.externalId, null),
    pendingStart: parsePendingStart(raw.pendingStart),
    createdAt,
    updatedAt,
    settledAt: numberOr(raw.settledAt, null),
    snoozedUntil: numberOr(raw.snoozedUntil, null),
    pinnedAt: numberOr(raw.pinnedAt, null),
    archivedAt: numberOr(raw.archivedAt, isScheduleChat(raw.schedule) ? updatedAt : null),
    turnStartedAt: null,
    lastTurnEndedAt: interruptedAt === null ? numberOr(raw.lastTurnEndedAt, null) : updatedAt,
    lastTurnDurationMs: interruptedAt === null ? numberOr(raw.lastTurnDurationMs, null) : updatedAt - interruptedAt,
    lastTurnStatus: interruptedAt === null ? oneOf(raw.lastTurnStatus, TURN_STATUSES, null) : 'stopped',
    choice: parseChoice(raw.choice),
    extraDirs: parseList(raw.extraDirs, (dir) => (typeof dir === 'string' && isGrantableDir(dir, home) ? dir : null)),
    ...(typeof raw.cwd === 'string' && raw.cwd.startsWith('/') ? { cwd: raw.cwd } : {}),
    ...parseWorktree(raw.worktree),
    ...(typeof raw.runsOn === 'string' && { runsOn: raw.runsOn }),
    ...parseComputeThreads(raw.computeThreads),
    ...parseScheduleLink(raw.schedule),
    ...parseLimit(raw.limit),
    ...parseFallback(raw.fallback),
    ...parsePullRequests(raw.pullRequests),
    ...parseThreadParent(raw.parent),
    ...(raw.wakeOnResults === false && { wakeOnResults: false }),
    queue: parseList(raw.queue, parseQueued),
    unread: raw.unread === true,
    items: parseList(raw.items, parseItem),
    subThreads: parseList(raw.subThreads, parseSubThread)
  }
}

const parseComputeThreads = (raw: unknown): { computeThreads?: Record<string, string> } => {
  if (!isRecord(raw)) return {}
  const entries = Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  return entries.length > 0 ? { computeThreads: Object.fromEntries(entries) } : {}
}

const parseFallback = (raw: unknown): { fallback?: ThreadFallback } => {
  if (!isRecord(raw) || !isRecord(raw.limits)) return {}
  const home = parseChoice(raw.home)
  const homeAgent = oneOf(raw.homeAgent, AGENT_KINDS, null)
  if (!home || !homeAgent) return {}
  const limits = Object.fromEntries(
    Object.entries(raw.limits).flatMap(([id, resetsAt]) =>
      resetsAt === null || (typeof resetsAt === 'number' && Number.isFinite(resetsAt)) ? [[id, resetsAt]] : []
    )
  )
  return { fallback: { home, homeAgent, limits } }
}

const parseLimit = (raw: unknown): { limit?: ThreadLimit } => {
  if (!isRecord(raw) || typeof raw.hitAt !== 'number') return {}
  return {
    limit: { hitAt: raw.hitAt, resetsAt: numberOr(raw.resetsAt, null), resumeAt: numberOr(raw.resumeAt, null) }
  }
}

const parseLinkedPullRequest = (raw: unknown): LinkedPullRequest | null => {
  if (!isRecord(raw) || typeof raw.repo !== 'string' || typeof raw.url !== 'string') return null
  const number = numberOr(raw.number, null)
  if (number === null || !Number.isInteger(number) || number < 1) return null
  return {
    repo: raw.repo,
    number,
    url: raw.url,
    itemId: stringOr(raw.itemId, null),
    linkedAt: numberOr(raw.linkedAt, 0),
    title: stringOr(raw.title, null),
    state: oneOf(raw.state, PR_STATES, null),
    author: stringOr(raw.author, null),
    createdAt: stringOr(raw.createdAt, null)
  }
}

const parsePullRequests = (raw: unknown): { pullRequests?: Array<LinkedPullRequest> } => {
  const pullRequests = parseList(raw, parseLinkedPullRequest)
  return pullRequests.length > 0 ? { pullRequests } : {}
}

// The schedule chat is gone: its thread is kept in the archive as a plain thread.
const isScheduleChat = (raw: unknown) => isRecord(raw) && raw.role === 'chat'

const parseScheduleLink = (raw: unknown): { schedule?: ScheduleLink } => {
  if (!isRecord(raw) || typeof raw.scheduleId !== 'string') return {}
  const role = oneOf(raw.role, ['run', 'improve'], null)
  return role ? { schedule: { scheduleId: raw.scheduleId, role } } : {}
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
  const additions = parseSettingsAdditions(stored)
  return {
    ...(settings as Settings),
    ...additions,
    defaultAgent: oneOf(stored.defaultAgent, AGENT_KINDS, DEFAULT_SETTINGS.defaultAgent),
    commitAgent: oneOf(
      stored.commitAgent,
      COMMIT_AGENT_OPTIONS.map((option) => option.id),
      DEFAULT_SETTINGS.commitAgent
    ),
    access: parseAccess(stored.access) ?? DEFAULT_SETTINGS.access,
    theme: isKnownTheme(stored.theme, additions.userThemes) ? stored.theme : DEFAULT_SETTINGS.theme,
    editorFontSize: nearest(stored.editorFontSize, FONT_SIZES, DEFAULT_SETTINGS.editorFontSize),
    terminalFontSize: nearest(stored.terminalFontSize, FONT_SIZES, DEFAULT_SETTINGS.terminalFontSize)
  }
}

// Layouts before version 4 also kept `editorOpen`, `terminalPosition` and `terminalWidth`, and spec 0035 kept
// `ideView`; they are dropped here, so the main window always shows the threads again.
const parseLayout = (raw: unknown): PersistedState['layout'] => {
  const stored = isRecord(raw) ? raw : {}
  const defaults = useLayout.getState()
  const zoom = numberOr(stored.zoom, defaults.zoom)
  const terminalOpen = typeof stored.terminalOpen === 'boolean' ? stored.terminalOpen : defaults.terminalOpen
  const rightSidebarOpen =
    typeof stored.rightSidebarOpen === 'boolean' ? stored.rightSidebarOpen : defaults.rightSidebarOpen
  return {
    sidebarOpen: typeof stored.sidebarOpen === 'boolean' ? stored.sidebarOpen : defaults.sidebarOpen,
    // The bottom panel opening at launch opens the right sidebar with it, as opening it any other way does.
    rightSidebarOpen: rightSidebarOpen || terminalOpen,
    rightSidebarTab: oneOf(stored.rightSidebarTab, RIGHT_SIDEBAR_TAB_IDS, defaults.rightSidebarTab),
    terminalOpen,
    terminalHeight: numberOr(stored.terminalHeight, defaults.terminalHeight),
    sidebarWidth: numberOr(stored.sidebarWidth, defaults.sidebarWidth),
    editorWidth: numberOr(stored.editorWidth, defaults.editorWidth),
    rightSidebarWidth: numberOr(stored.rightSidebarWidth, defaults.rightSidebarWidth),
    zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * 10) / 10))
  }
}

// A state without `activeProjectKey` (before version 4) starts on the last thread's project.
const parseActiveProjectKey = (
  raw: Json,
  projects: Array<Project>,
  threads: Array<Thread>,
  lastThreadId: string | null
) => {
  const key = stringOr(raw.activeProjectKey, null)
  const isKnown =
    projects.some((project) => project.id === key) ||
    threads.some((thread) => thread.scratchPath === key || thread.worktree?.path === key)
  if (key !== null && isKnown) return key
  const lastThread = threads.find((thread) => thread.id === lastThreadId)
  return lastThread ? locationKeyOf(lastThread) : null
}

const parseWorkspace = (raw: Json, version: number, home: string | null): PersistedState['workspace'] => {
  const projects = assignMissingColors(parseList(raw.projects, parseProject))
  const projectIds = new Map(projects.map((project) => [project.id as string, project.id]))
  const threads = parseList(raw.threads, (thread) => parseThread(thread, projectIds, home))
  if (version === 1) {
    // Version 1 had a picked active project; its newest thread keeps Files and Source control on that project.
    const activeProjectId = stringOr(raw.activeProjectId, null)
    const lastThread = threads
      .filter((thread) => thread.projectId === activeProjectId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    const lastThreadId = lastThread?.id ?? null
    const activeProjectKey = parseActiveProjectKey(raw, projects, threads, lastThreadId)
    return { projects, threads, projectFilter: null, lastThreadId, activeProjectKey }
  }
  const filter = stringOr(raw.projectFilter, '')
  const projectFilter = filter === NO_PROJECT ? NO_PROJECT : (projectIds.get(filter) ?? null)
  const storedLastThreadId = stringOr(raw.lastThreadId, null)
  const lastThreadId = threads.some((thread) => thread.id === storedLastThreadId) ? storedLastThreadId : null
  const activeProjectKey = parseActiveProjectKey(raw, projects, threads, lastThreadId)
  return { projects, threads, projectFilter, lastThreadId, activeProjectKey }
}

const renameKeys = (raw: unknown, renames: Record<string, string>): unknown => {
  if (!isRecord(raw)) return raw
  const renamed: Json = { ...raw }
  for (const [old, current] of Object.entries(renames)) {
    if (renamed[current] === undefined && old in renamed) renamed[current] = renamed[old]
    delete renamed[old]
  }
  return renamed
}

const mapList = (raw: unknown, map: (item: unknown) => unknown) => (Array.isArray(raw) ? raw.map(map) : raw)

const migrateItem = (raw: unknown) => {
  const item = renameKeys(raw, { subSessionId: 'subThreadId' })
  return isRecord(item) && item.kind === 'subSession' ? { ...item, kind: 'subThread' } : item
}

const migrateThread = (raw: unknown) => {
  const thread = renameKeys(raw, { subSessions: 'subThreads' })
  if (!isRecord(thread)) return thread
  const subThreads = mapList(thread.subThreads, (sub) =>
    isRecord(sub) ? { ...sub, items: mapList(sub.items, migrateItem) } : sub
  )
  return { ...thread, items: mapList(thread.items, migrateItem), subThreads }
}

const migrateSchedule = (raw: unknown) => {
  const schedule = renameKeys(raw, { chatSessionId: 'chatThreadId' })
  if (!isRecord(schedule)) return schedule
  return { ...schedule, history: mapList(schedule.history, (run) => renameKeys(run, { sessionId: 'threadId' })) }
}

const LEGACY_COMMAND_PREFIX = 'session.'

const migrateOverrides = (shortcuts: unknown) => {
  if (!isRecord(shortcuts) || !isRecord(shortcuts.overrides)) return shortcuts
  const legacy = Object.keys(shortcuts.overrides).filter((id) => id.startsWith(LEGACY_COMMAND_PREFIX))
  const renames = Object.fromEntries(legacy.map((id) => [id, `thread.${id.slice(LEGACY_COMMAND_PREFIX.length)}`]))
  return { ...shortcuts, overrides: renameKeys(shortcuts.overrides, renames) }
}

const migrateWorkspace = (raw: unknown) => {
  const workspace = renameKeys(raw, { sessions: 'threads', lastSessionId: 'lastThreadId' })
  if (!isRecord(workspace)) return workspace
  const projects = mapList(workspace.projects, (project) => renameKeys(project, { sessionDefaults: 'threadDefaults' }))
  return { ...workspace, projects, threads: mapList(workspace.threads, migrateThread) }
}

const migrateSplits = (raw: unknown) =>
  isRecord(raw) ? { ...raw, splits: mapList(raw.splits, (split) => renameKeys(split, { sessionId: 'threadId' })) } : raw

// Before version 5 a thread was a session in saved keys and shortcut ids; old keys count only when new ones are absent.
// `pendingStart.sessionId` is the CLI's own id, not a thread's, and keeps its name.
const migrateThreadKeys = (raw: Json): Json => ({
  ...raw,
  settings: renameKeys(raw.settings, {
    confirmDeleteSession: 'confirmDeleteThread',
    newSessionProject: 'newThreadProject'
  }),
  workspace: migrateWorkspace(raw.workspace),
  shortcuts: migrateOverrides(raw.shortcuts),
  splits: migrateSplits(raw.splits),
  schedules: isRecord(raw.schedules)
    ? { ...raw.schedules, schedules: mapList(raw.schedules.schedules, migrateSchedule) }
    : raw.schedules
})

const parseState = (stored: unknown, home: string | null): Parsed => {
  if (stored === null || stored === undefined) return { kind: 'empty' }
  if (!isRecord(stored)) return { kind: 'unreadable', reason: 'state is not an object' }
  const { version } = stored
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > STATE_VERSION)
    return { kind: 'unreadable', reason: `unknown version ${String(version)}` }
  const raw = migrateThreadKeys(stored)
  return {
    kind: 'loaded',
    state: {
      version: STATE_VERSION,
      settings: parseSettings(migrateFallbackChain(migrateWorktreeSettings(raw.settings, version), version)),
      savedPrompts: isRecord(raw.settings) ? raw.settings.savedPrompts : undefined,
      workspace: parseWorkspace(isRecord(raw.workspace) ? raw.workspace : {}, version, home),
      layout: parseLayout(raw.layout),
      // States saved before provider instances kept usage and the last choice under `accounts`.
      providers: raw.providers ?? raw.accounts,
      plugins: raw.plugins,
      formatter: raw.formatter,
      shortcuts: raw.shortcuts,
      splits: raw.splits,
      schedules: raw.schedules,
      memory: raw.memory,
      reviewNotes: raw.reviewNotes
    }
  }
}

// Remote environments' projects and threads are mirrored live and never saved here.
const localWorkspace = (state: WorkspaceState): PersistedState['workspace'] => {
  const remoteProjects = new Set(
    state.projects.filter((project) => project.environmentId !== undefined).map((p) => p.id)
  )
  const remoteThreads = new Set(state.threads.filter((thread) => thread.environmentId !== undefined).map((t) => t.id))
  const localOr = <K extends string>(key: K | null, remote: Set<string>) =>
    key !== null && remote.has(key) ? null : key
  return {
    projects: state.projects.filter((project) => !remoteProjects.has(project.id)),
    threads: state.threads.filter((thread) => !remoteThreads.has(thread.id)),
    projectFilter: localOr(state.projectFilter, remoteProjects),
    lastThreadId: localOr(state.lastThreadId, remoteThreads),
    activeProjectKey: localOr(state.activeProjectKey, remoteProjects)
  }
}

const snapshot = (): PersistedState => {
  const { update: _update, ...settings } = useSettings.getState()
  const workspace = useWorkspace.getState()
  const layout = useLayout.getState()
  return {
    version: STATE_VERSION,
    settings: legacySavedPrompts === undefined ? settings : { ...settings, savedPrompts: legacySavedPrompts },
    workspace: localWorkspace(workspace),
    layout: {
      sidebarOpen: layout.sidebarOpen,
      rightSidebarOpen: layout.rightSidebarOpen,
      rightSidebarTab: layout.rightSidebarTab,
      terminalOpen: layout.terminalOpen,
      terminalHeight: layout.terminalHeight,
      sidebarWidth: layout.sidebarWidth,
      editorWidth: layout.editorWidth,
      rightSidebarWidth: layout.rightSidebarWidth,
      zoom: layout.zoom
    },
    providers: providersSnapshot(),
    plugins: pluginsSnapshot(),
    formatter: legacyFormatter,
    shortcuts: shortcutsSnapshot(),
    splits: splitsSnapshot(),
    schedules: schedulesSnapshot(),
    memory: memorySnapshot(),
    reviewNotes: reviewNotesSnapshot()
  }
}

let legacyFormatter: unknown
let legacySavedPrompts: unknown
let saveNow: (() => Promise<void>) | null = null
let savedPromptsExport: Promise<string | null> | null = null

const savedPromptsLabels = () => ({
  title: t`Saved prompts`,
  intro: t`Mood Code no longer has saved prompts. These are the ones you had, kept here so none are lost.`,
  prompt: t`Prompt`,
  command: t`Terminal command`,
  kind: t`Kind`,
  scope: t`Scope`,
  allProjects: t`All projects`,
  unknownProject: t`A removed project`,
  unreadable: t`Entries that could not be read`
})

// The cleared state is written at once: a launch before a debounced save would export the prompts a second time.
const exportSavedPrompts = async (): Promise<string | null> => {
  const prompts = parseLegacySavedPrompts(legacySavedPrompts)
  const unreadable = unreadableSavedPrompts(legacySavedPrompts)
  if (prompts.length === 0 && unreadable.length === 0) {
    legacySavedPrompts = undefined
    return null
  }
  const names = new Map<string, string>(useWorkspace.getState().projects.map((project) => [project.id, project.name]))
  const markdown = savedPromptsMarkdown(prompts, (id) => names.get(id) ?? null, savedPromptsLabels(), unreadable)
  const path = await ipc.savedPromptsExport(markdown)
  legacySavedPrompts = undefined
  await saveNow?.().catch((error: unknown) => console.error('Could not save state', error))
  return path
}

export const saveStateNow = async () => {
  await saveNow?.()
}

// Runs once per launch in the main window; prompts stay in state.json until the file is written.
export const watchSavedPromptsExport = () => {
  if (saveNow === null) return
  savedPromptsExport ??= exportSavedPrompts()
  savedPromptsExport.then(
    (path) => {
      if (path === null) return
      toast(t`Saved prompts were removed`, {
        id: 'saved-prompts-export',
        description: t`Your saved prompts are kept in saved-prompts.md in Mood Code’s data folder.`,
        duration: Infinity,
        closeButton: true,
        action: { label: t`Reveal in Finder`, onClick: () => revealInFinder(path) }
      })
    },
    (error: unknown) => console.error('Could not export the saved prompts; they stay in state.json', error)
  )
}

const PERSISTED_WORKSPACE_KEYS = ['projects', 'threads', 'projectFilter', 'lastThreadId', 'activeProjectKey'] as const
const PERSISTED_PROVIDER_KEYS = ['usage', 'lastChoice'] as const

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

// An IDE window reads the state but never writes it: the main window owns state.json, and settings reach it through
// `state-sync` instead.
export const hydrate = async ({ readOnly = false }: { readOnly?: boolean } = {}): Promise<string | null> => {
  let parsed: Parsed
  try {
    const [raw, home] = await Promise.all([ipc.loadState(), ipc.homeDir().catch(() => null)])
    parsed = parseState(raw, home)
  } catch (error) {
    parsed = { kind: 'unreadable', reason: String(error) }
  }

  let notice: string | null = null
  if (parsed.kind === 'unreadable' && !readOnly) {
    console.error('Could not load saved state:', parsed.reason)
    try {
      const backup = await ipc.backupState()
      notice = backup
        ? t`Your saved state could not be read, so Mood Code started fresh. The old file is kept as ${backup}.`
        : t`Your saved state could not be read, so Mood Code started fresh.`
    } catch (error) {
      void initProviders()
      // Saving now would overwrite the unreadable file with defaults, so this run does not persist.
      const reason = String(error)
      return t`Your saved state could not be read or moved aside, so changes in this run are not saved. ${reason}`
    }
  }
  let movedImages = false
  if (parsed.kind === 'loaded') {
    const { workspace } = parsed.state
    const projects = readOnly ? workspace.projects : await Promise.all(workspace.projects.map(moveImageToFile))
    movedImages = projects.some((project, index) => project !== workspace.projects[index])
    useSettings.setState(parsed.state.settings)
    useWorkspace.setState({ ...workspace, projects })
    useLayout.setState(parsed.state.layout)
    hydrateProviders(parsed.state.providers)
    legacyFormatter = parsed.state.formatter
    if (!readOnly) legacySavedPrompts = parsed.state.savedPrompts
    hydratePlugins(parsed.state.plugins, parsed.state.formatter)
    hydrateShortcuts(parsed.state.shortcuts)
    if (hydrateSchedules(parsed.state.schedules, workspace.threads)) migrateScheduleThreads()
    hydrateSplits(parsed.state.splits, workspace.threads)
    hydrateMemory(parsed.state.memory, workspace.threads)
    hydrateReviewNotes(parsed.state.reviewNotes)
  }
  void initProviders()
  if (readOnly) return null

  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      ipc.saveState(snapshot()).catch((error: unknown) => console.error('Could not save state', error))
    }, 400)
  }
  saveNow = async () => {
    clearTimeout(timer)
    await ipc.saveState(snapshot())
  }
  useSettings.subscribe(save)
  useLayout.subscribe(save)
  usePlugins.subscribe((state, previous) => {
    if (state.installed !== previous.installed || state.declined !== previous.declined) save()
  })
  useShortcuts.subscribe((state, previous) => {
    if (state.overrides !== previous.overrides) save()
  })
  useSchedules.subscribe((state, previous) => {
    if (state.schedules !== previous.schedules) save()
  })
  useMemory.subscribe((state, previous) => {
    if (PERSISTED_MEMORY_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useReviewNotes.subscribe((state, previous) => {
    if (state.reviews !== previous.reviews) save()
  })
  useSplits.subscribe((state, previous) => {
    if (state.splits !== previous.splits || state.focused !== previous.focused) save()
  })
  useProviders.subscribe((state, previous) => {
    if (PERSISTED_PROVIDER_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useWorkspace.subscribe((state, previous) => {
    if (PERSISTED_WORKSPACE_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  if (movedImages) save()
  return notice
}
