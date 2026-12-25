import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { parseRequest, worksForOf } from '@/features/bots/caps'
import { BOT_SOURCE_IDS } from '@/features/bots/constants'
import { hydrateBots } from '@/features/bots/hydrate'
import { PERSISTED_BOTS_KEYS, botsSnapshot, useBots } from '@/features/bots/store'
import { isGrantableDir } from '@/features/composer/utils'
import { revealInFinder } from '@/features/files/utils'
import { PERSISTED_JOB_KEYS, hydrateJobs, jobsSnapshot, useJobs } from '@/features/jobs/store'
import {
  PERSISTED_MEMORY_KEYS,
  hydrateMemory,
  memorySnapshot,
  parseMemoryChange,
  useMemory
} from '@/features/memory/store'
import { hydrateProviders, initProviders, providersSnapshot, useProviders } from '@/features/models/store'
import { parseChoice } from '@/features/models/utils'
import {
  parseAsks,
  parsePromptSender,
  parseReport,
  parseResultFields,
  parseThreadHandoff,
  parseThreadParent,
  parseThreadQuestion
} from '@/features/orchestration/views'
import { hydratePlugins, pluginsSnapshot, usePlugins } from '@/features/plugins/store'
import { hydratePages, pagesSnapshot, usePages } from '@/features/previews/store'
import { hydrateReviewNotes, reviewNotesSnapshot, useReviewNotes } from '@/features/review-notes/store'
import { RIGHT_SIDEBAR_TABS } from '@/features/right-sidebar/constants'
import { parseAutomationProposal } from '@/features/schedules/proposals'
import { PERSISTED_SCHEDULE_KEYS, hydrateSchedules, schedulesSnapshot, useSchedules } from '@/features/schedules/store'
import { migrateScheduleThreads } from '@/features/schedules/utils'
import { parseScript } from '@/features/scripts/utils'
import { PERSISTED_SEARCH_KEYS, hydrateSearch, searchSnapshot, useSearch } from '@/features/search/store'
import { AGENT_OPTIONS } from '@/features/settings/constants'
import { migrateFallbackChain } from '@/features/settings/fallback-chain'
import { parseSettings } from '@/features/settings/parse'
import {
  parseLegacySavedPrompts,
  savedPromptsMarkdown,
  unreadableSavedPrompts
} from '@/features/settings/saved-prompts'
import { useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { PERSISTED_SETUP_KEYS, hydrateSetup, setupSnapshot, startFirstSetup, useSetup } from '@/features/setup/store'
import { ZOOM_MAX, ZOOM_MIN } from '@/features/shell/constants'
import { parseRailWidth } from '@/features/shell/rail-width'
import { useLayout } from '@/features/shell/store'
import { hydrateShortcuts, shortcutsSnapshot, useShortcuts } from '@/features/shortcuts/store'
import { PERSISTED_RAIL_KEYS, hydrateRail, railSnapshot, useRail } from '@/features/sidebar/store'
import { hydrateSplits, splitsSnapshot, useSplits } from '@/features/splits/store'
import { hydrateTabs, tabsSnapshot, useTabs } from '@/features/tabs/store'
import { isToolTabId } from '@/features/user-plugins/contributions'
import { NO_PROJECT, PROJECT_COLORS, PROJECT_ICONS } from '@/features/workspace/constants'
import { parseHiddenAt } from '@/features/workspace/hidden'
import { locationKeyOf, useProjectIcons, useWorkspace } from '@/features/workspace/store'
import type {
  ChatItem,
  FileSnapshot,
  LinkedPullRequest,
  Project,
  ProjectId,
  PromptImage,
  QueuedPrompt,
  RemovedWorktree,
  ScheduleLink,
  SubThread,
  SyncConflict,
  Thread,
  ThreadBot,
  ThreadFallback,
  ThreadHelper,
  ThreadImport,
  ThreadLimit,
  ThreadWorktree,
  TurnStatus,
  UserItem
} from '@/features/workspace/types'
import { assignMissingColors, cleanInitials } from '@/features/workspace/utils'
import { migrateSettledRule, migrateWorktreeSettings } from '@/features/worktrees/migrate'
import { CLI_SOURCES, ipc } from './ipc'
import type { AgentKind, PendingStart, PrState, SubagentStatus } from './ipc'
import { isAbsolutePath, isRecord, numberOr, oneOf, parseEditFields, parseList, parseTurn, stringOr } from './parse'
import type { Json } from './parse'

const STATE_VERSION = 8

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
    | 'railWidth'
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
  tabs: ReturnType<typeof tabsSnapshot>
  schedules: ReturnType<typeof schedulesSnapshot>
  bots: ReturnType<typeof botsSnapshot>
  jobs: ReturnType<typeof jobsSnapshot>
  memory: ReturnType<typeof memorySnapshot>
  reviewNotes: ReturnType<typeof reviewNotesSnapshot>
  rail: ReturnType<typeof railSnapshot>
  pages: ReturnType<typeof pagesSnapshot>
  search: ReturnType<typeof searchSnapshot>
  setup: ReturnType<typeof setupSnapshot>
}

// The providers, plugins, shortcuts, splits, tabs, schedules, bots, jobs, memory, review notes, rail, pages, search
// and setup slices are validated by their own stores when hydrated.
type LoadedState = Omit<
  PersistedState,
  | 'settings'
  | 'providers'
  | 'plugins'
  | 'formatter'
  | 'shortcuts'
  | 'splits'
  | 'tabs'
  | 'schedules'
  | 'bots'
  | 'jobs'
  | 'memory'
  | 'reviewNotes'
  | 'rail'
  | 'pages'
  | 'search'
  | 'setup'
> & {
  settings: Settings
  savedPrompts: unknown
  providers: unknown
  plugins: unknown
  formatter: unknown
  shortcuts: unknown
  splits: unknown
  tabs: unknown
  schedules: unknown
  bots: unknown
  jobs: unknown
  memory: unknown
  reviewNotes: unknown
  rail: unknown
  pages: unknown
  search: unknown
  setup: unknown
}

type Parsed =
  | { kind: 'empty' }
  | { kind: 'loaded'; state: LoadedState }
  | { kind: 'newer' }
  | { kind: 'unreadable'; reason: string }

const RIGHT_SIDEBAR_TAB_IDS = RIGHT_SIDEBAR_TABS.map((tab) => tab.id)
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
    ...parseHiddenAt(raw.hiddenAt),
    threadDefaults: parseChoice(raw.threadDefaults),
    ...(raw.codeSuggestions === false && { codeSuggestions: false }),
    ...(typeof raw.lastRunsOn === 'string' && { lastRunsOn: raw.lastRunsOn }),
    ...(raw.syncEnvFiles === true && { syncEnvFiles: true }),
    ...(raw.mirror === true && { mirror: true }),
    ...(typeof raw.worktreeByDefault === 'boolean' && { worktreeByDefault: raw.worktreeByDefault }),
    ...(raw.hadWorktree === true && { hadWorktree: true as const }),
    ...(typeof raw.worktreeSetup === 'string' &&
      raw.worktreeSetup.trim() !== '' && { worktreeSetup: raw.worktreeSetup })
  }
}

const isCommit = (raw: unknown): raw is string => typeof raw === 'string' && /^[0-9a-f]{40,64}$/.test(raw)

const parseExact = (raw: unknown): Pick<RemovedWorktree, 'exact'> =>
  isRecord(raw) && isAbsolutePath(raw.root) && isCommit(raw.start)
    ? { exact: { root: raw.root, start: raw.start } }
    : {}

const parseRemovedWorktree = (raw: unknown): { removedWorktree?: RemovedWorktree } =>
  isRecord(raw) && typeof raw.base === 'string' && typeof raw.branch === 'string'
    ? { removedWorktree: { base: raw.base, branch: raw.branch, ...parseExact(raw.exact) } }
    : {}

const parseWorktree = (raw: unknown): { worktree?: ThreadWorktree } => {
  if (!isRecord(raw) || typeof raw.base !== 'string' || typeof raw.branch !== 'string') return {}
  const path = isAbsolutePath(raw.path) ? raw.path : null
  return {
    worktree: {
      base: raw.base,
      branch: raw.branch,
      path,
      root: path === null ? null : stringOr(raw.root, path),
      ...(typeof raw.remadeAt === 'number' && { remadeAt: raw.remadeAt }),
      ...(isCommit(raw.start) && { start: raw.start, ...(raw.unused === true && { unused: true as const }) })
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
        ...(raw.imported === true && { imported: true }),
        ...(raw.wake === true && { wake: true }),
        ...parseMark(raw),
        ...parseTyped(raw),
        ...parsePromptSender(raw.from),
        ...(typeof raw.sentAt === 'number' && { sentAt: raw.sentAt }),
        ...(turn && { turn })
      }
    }
    case 'assistant':
      return { id, kind: 'assistant', text: stringOr(raw.text, '') }
    case 'tool': {
      return {
        id,
        kind: 'tool',
        toolId: stringOr(raw.toolId, null),
        name: stringOr(raw.name, 'tool'),
        detail: stringOr(raw.detail, ''),
        // A tool still running when the app quit never gets its result.
        output: stringOr(raw.output, ''),
        isError: raw.isError === true,
        ...parseEditFields(raw)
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
        ...(isRecord(raw.action) && raw.action.kind === 'projectFolder' && { action: { kind: 'projectFolder' } }),
        ...(conflicts.length > 0 && { conflicts }),
        ...(typeof raw.root === 'string' && { root: raw.root })
      }
    }
    case 'handoff':
      return typeof raw.text === 'string'
        ? {
            id,
            kind: 'handoff',
            text: raw.text,
            target: stringOr(raw.target, ''),
            sendAt: numberOr(raw.sendAt, null),
            ...parseMark(raw)
          }
        : null
    case 'threadResult':
      return typeof raw.threadId === 'string' && typeof raw.text === 'string'
        ? {
            id,
            kind: 'threadResult',
            threadId: raw.threadId,
            title: stringOr(raw.title, ''),
            text: raw.text,
            delivered: raw.delivered !== false,
            ...parseResultFields(raw)
          }
        : null
    case 'threadQuestion':
      return parseThreadQuestion(id, raw)
    case 'threadHandoff':
      return parseThreadHandoff(id, raw)
    case 'automationProposal':
      return parseAutomationProposal(id, raw)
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

const parseTyped = (raw: Record<string, unknown>): { typed?: true } => (raw.typed === true ? { typed: true } : {})

const parseMark = (raw: Record<string, unknown>): Pick<UserItem, 'by' | 'request'> => {
  const request = parseRequest(raw.request)
  if (request) return { request }
  return raw.by === 'owner' ? { by: 'owner' } : {}
}

const parseQueued = (raw: unknown, bot: ThreadBot | undefined): QueuedPrompt | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string') return null
  return {
    id: raw.id,
    text: raw.text,
    images: parseList(raw.images, parseImage),
    ...worksForOf(bot, parseMark(raw)),
    ...parseTyped(raw),
    ...parsePromptSender(raw.from)
  }
}

// A turn cannot outlive the app, so a thread saved mid-run is restored as stopped.
// `home` null (unreadable) drops every saved extra folder: none can be checked against the grant rules.
const parseThread = (raw: unknown, projectIds: ReadonlyMap<string, ProjectId>, home: string | null): Thread | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const createdAt = numberOr(raw.createdAt, Date.now())
  const updatedAt = numberOr(raw.updatedAt, createdAt)
  const interruptedAt = numberOr(raw.turnStartedAt, null)
  const link = parseBotLink(raw.bot)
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
    ...(typeof raw.autoClosedAt === 'number' && { autoClosedAt: raw.autoClosedAt }),
    snoozedUntil: numberOr(raw.snoozedUntil, null),
    pinnedAt: numberOr(raw.pinnedAt, null),
    archivedAt: numberOr(raw.archivedAt, isScheduleChat(raw.schedule) ? updatedAt : null),
    turnStartedAt: null,
    lastTurnEndedAt: interruptedAt === null ? numberOr(raw.lastTurnEndedAt, null) : updatedAt,
    lastTurnDurationMs: interruptedAt === null ? numberOr(raw.lastTurnDurationMs, null) : updatedAt - interruptedAt,
    lastTurnStatus: interruptedAt === null ? oneOf(raw.lastTurnStatus, TURN_STATUSES, null) : 'stopped',
    choice: parseChoice(raw.choice),
    extraDirs: parseList(raw.extraDirs, (dir) => (typeof dir === 'string' && isGrantableDir(dir, home) ? dir : null)),
    ...(isAbsolutePath(raw.cwd) ? { cwd: raw.cwd } : {}),
    ...(isRecord(raw.worktree) ? parseWorktree(raw.worktree) : parseRemovedWorktree(raw.removedWorktree)),
    ...(typeof raw.runsOn === 'string' && { runsOn: raw.runsOn }),
    ...parseComputeThreads(raw.computeThreads),
    ...parseScheduleLink(raw.schedule),
    ...parseHelper(raw.helper),
    ...parseAsks(raw.asks),
    ...link,
    ...parseLimit(raw.limit),
    ...parseFallback(raw.fallback),
    ...parsePullRequests(raw.pullRequests),
    ...parseThreadParent(raw.parent),
    ...(raw.wakeOnResults === false && { wakeOnResults: false }),
    ...parseReport(raw.report),
    ...((interruptedAt !== null || raw.cutOff === true) && isRecord(raw.parent) && { cutOff: true }),
    ...parseImport(raw.imported),
    queue: parseList(raw.queue, (item) => parseQueued(item, link.bot)),
    unread: raw.unread === true,
    items: parseList(raw.items, parseItem),
    subThreads: parseList(raw.subThreads, parseSubThread)
  }
}

const parseImport = (raw: unknown): { imported?: ThreadImport } => {
  if (!isRecord(raw) || typeof raw.sessionId !== 'string') return {}
  const source = oneOf(raw.source, CLI_SOURCES, null)
  if (source === null) return {}
  return {
    imported: {
      source,
      sessionId: raw.sessionId,
      resumed: raw.resumed === true,
      importedAt: numberOr(raw.importedAt, 0)
    }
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

const parseHelper = (raw: unknown): { helper?: ThreadHelper } => {
  if (!isRecord(raw)) return {}
  const role = oneOf(raw.role, ['review', 'plan'], null)
  return role ? { helper: { role, jobId: stringOr(raw.jobId, null) } } : {}
}

const parseBotLink = (raw: unknown): { bot?: ThreadBot } => {
  if (!isRecord(raw) || typeof raw.botId !== 'string') return {}
  if (raw.role === 'look') return { bot: { botId: raw.botId, role: 'look' } }
  if (raw.role === 'chat') {
    const about = stringOr(raw.about, null)
    return {
      bot: {
        botId: raw.botId,
        role: 'chat',
        ...(raw.side === true && { side: true }),
        ...(about !== null && { about })
      }
    }
  }
  if (raw.role !== 'worker') return {}
  const source = oneOf(raw.source, BOT_SOURCE_IDS, 'chat')
  return { bot: { botId: raw.botId, role: 'worker', source, requester: stringOr(raw.requester, null) } }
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
    rightSidebarTab: isToolTabId(stored.rightSidebarTab)
      ? stored.rightSidebarTab
      : oneOf(stored.rightSidebarTab, RIGHT_SIDEBAR_TAB_IDS, defaults.rightSidebarTab),
    terminalOpen,
    terminalHeight: numberOr(stored.terminalHeight, defaults.terminalHeight),
    sidebarWidth: numberOr(stored.sidebarWidth, defaults.sidebarWidth),
    railWidth: parseRailWidth(stored.railWidth),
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
  if (typeof stored === 'string') return { kind: 'unreadable', reason: stored }
  if (!isRecord(stored)) return { kind: 'unreadable', reason: 'state is not an object' }
  const { version } = stored
  if (typeof version === 'number' && Number.isInteger(version) && version > STATE_VERSION) return { kind: 'newer' }
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return { kind: 'unreadable', reason: `unknown version ${String(version)}` }
  const raw = migrateThreadKeys(stored)
  return {
    kind: 'loaded',
    state: {
      version: STATE_VERSION,
      settings: parseSettings(
        migrateFallbackChain(migrateSettledRule(migrateWorktreeSettings(raw.settings, version)), version)
      ),
      savedPrompts: isRecord(raw.settings) ? raw.settings.savedPrompts : undefined,
      workspace: parseWorkspace(isRecord(raw.workspace) ? raw.workspace : {}, version, home),
      layout: parseLayout(raw.layout),
      // States saved before provider instances kept usage and the last choice under `accounts`.
      providers: raw.providers ?? raw.accounts,
      plugins: raw.plugins,
      formatter: raw.formatter,
      shortcuts: raw.shortcuts,
      splits: raw.splits,
      tabs: raw.tabs,
      schedules: raw.schedules,
      bots: raw.bots,
      jobs: raw.jobs,
      memory: raw.memory,
      reviewNotes: raw.reviewNotes,
      rail: raw.rail,
      pages: raw.pages,
      search: raw.search,
      setup: raw.setup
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
      railWidth: layout.railWidth,
      editorWidth: layout.editorWidth,
      rightSidebarWidth: layout.rightSidebarWidth,
      zoom: layout.zoom
    },
    providers: providersSnapshot(),
    plugins: pluginsSnapshot(),
    formatter: legacyFormatter,
    shortcuts: shortcutsSnapshot(),
    splits: splitsSnapshot(),
    tabs: tabsSnapshot(),
    schedules: schedulesSnapshot(),
    bots: botsSnapshot(),
    jobs: jobsSnapshot(),
    memory: memorySnapshot(),
    reviewNotes: reviewNotesSnapshot(),
    rail: railSnapshot(),
    pages: pagesSnapshot(),
    search: searchSnapshot(),
    setup: setupSnapshot()
  }
}

let legacyFormatter: unknown
let legacySavedPrompts: unknown
let saveNow: (() => Promise<void>) | null = null
let savedPromptsExport: Promise<string | null> | null = null

// Set while an older state on disk has no copy yet. Nothing is saved over it until it has one.
let needsBackup = false
let backingUp: Promise<void> | null = null

const backUpOldState = () => {
  backingUp ??= ipc
    .keepOldState()
    .then(() => {
      needsBackup = false
    })
    .finally(() => {
      backingUp = null
    })
  return backingUp
}

const SAVE_DELAY_MS = 400
// Streamed text changes the state all the time, so a save that only waits for a pause might never come.
const SAVE_AT_LEAST_EVERY_MS = 5000

let lastWrite: Promise<void> = Promise.resolve()

// One at a time: two saves on their way to Rust together could land in the wrong order.
const writeState = () => {
  const write = lastWrite.then(async () => {
    if (needsBackup) await backUpOldState()
    await ipc.saveState(snapshot())
  })
  lastWrite = write.catch(() => undefined)
  return write
}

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

// Rejecting keeps whoever saves before going on, such as an event about to be marked as handled, from losing its work.
const saveNothing = () => {
  saveNow = () => Promise.reject(new Error(t`Changes in this run are not saved.`))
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

// Without state.json and without this check, a crash right after a damaged state was set aside would look like a new
// install. No answer counts as used: the setup must never greet somebody whose work seems to be gone.
const wasUsedBefore = () =>
  ipc.stateWasKept().catch((error: unknown) => {
    console.error('Could not look for an earlier state', error)
    return true
  })

// An IDE window reads the state but never writes it: the main window owns state.json, and settings reach it through
// `state-sync` instead.
export const hydrate = async ({ readOnly = false }: { readOnly?: boolean } = {}): Promise<string | null> => {
  lastWrite = Promise.resolve()
  saveNow = null
  let parsed: Parsed
  let raw: unknown
  try {
    raw = await ipc.loadState()
  } catch (error) {
    console.error('Could not read the saved state', error)
    void initProviders()
    if (!readOnly) saveNothing()
    const reason = String(error)
    return readOnly
      ? null
      : t`Your saved data could not be read this time. It was left as it is, and changes in this run are not saved. Restart Mood Code to try again. ${reason}`
  }
  try {
    const home = await ipc.homeDir().catch(() => null)
    parsed = parseState(raw, home)
    needsBackup = !readOnly && parsed.kind === 'loaded' && isRecord(raw) && raw.version !== STATE_VERSION
  } catch (error) {
    parsed = { kind: 'unreadable', reason: String(error) }
  }

  if (parsed.kind === 'newer') {
    void initProviders()
    if (!readOnly) saveNothing()
    return readOnly
      ? null
      : t`Your data was saved by a newer version of Mood Code. It is safe, but this version can’t open it, and changes in this run are not saved. Update Mood Code to get your projects back.`
  }

  let notice: string | null = null
  if (needsBackup) {
    try {
      await backUpOldState()
    } catch (error) {
      console.error('Could not copy the old state', error)
      const reason = String(error)
      notice = t`Your old state could not be copied before this update, so changes are not saved yet. Mood Code tries again with every change. ${reason}`
    }
  }
  if (parsed.kind === 'unreadable' && !readOnly) {
    console.error('Could not load saved state:', parsed.reason)
    try {
      const backup = await ipc.backupState()
      notice = backup
        ? t`Your saved state could not be read, so Mood Code started fresh. The old file is kept as ${backup}.`
        : t`Your saved state could not be read, so Mood Code started fresh.`
    } catch (error) {
      void initProviders()
      saveNothing()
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
    hydrateBots(parsed.state.bots)
    hydrateJobs(
      parsed.state.jobs,
      workspace.projects.map((project) => project.id),
      workspace.threads
    )
    hydrateSplits(parsed.state.splits, workspace.threads)
    hydrateTabs(
      parsed.state.tabs,
      workspace.threads,
      useSplits.getState().splits.map((split) => split.threadId)
    )
    hydrateMemory(parsed.state.memory, workspace.threads)
    hydrateReviewNotes(parsed.state.reviewNotes)
    hydrateRail(parsed.state.rail, workspace.projects, workspace.threads)
    hydratePages(parsed.state.pages)
    hydrateSearch(parsed.state.search)
    hydrateSetup(parsed.state.setup)
  }
  const isNewInstall = parsed.kind === 'empty' && !readOnly && !(await wasUsedBefore())
  if (isNewInstall) startFirstSetup()
  void initProviders()
  if (readOnly) return null

  let timer: ReturnType<typeof setTimeout> | undefined
  let unsavedSince: number | null = null
  const save = () => {
    clearTimeout(timer)
    unsavedSince ??= Date.now()
    const longest = unsavedSince + SAVE_AT_LEAST_EVERY_MS - Date.now()
    timer = setTimeout(
      () => {
        unsavedSince = null
        writeState().catch((error: unknown) => console.error('Could not save state', error))
      },
      Math.max(0, Math.min(SAVE_DELAY_MS, longest))
    )
  }
  saveNow = async () => {
    clearTimeout(timer)
    unsavedSince = null
    await writeState()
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
    if (PERSISTED_SCHEDULE_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useBots.subscribe((state, previous) => {
    if (PERSISTED_BOTS_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useJobs.subscribe((state, previous) => {
    if (PERSISTED_JOB_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useMemory.subscribe((state, previous) => {
    if (PERSISTED_MEMORY_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useRail.subscribe((state, previous) => {
    if (PERSISTED_RAIL_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  usePages.subscribe(save)
  useSearch.subscribe((state, previous) => {
    if (PERSISTED_SEARCH_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useReviewNotes.subscribe((state, previous) => {
    if (state.reviews !== previous.reviews) save()
  })
  useSplits.subscribe((state, previous) => {
    if (state.splits !== previous.splits || state.focused !== previous.focused) save()
  })
  useTabs.subscribe((state, previous) => {
    if (state.threadIds !== previous.threadIds || state.pages !== previous.pages) save()
  })
  useProviders.subscribe((state, previous) => {
    if (PERSISTED_PROVIDER_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useWorkspace.subscribe((state, previous) => {
    if (PERSISTED_WORKSPACE_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  useSetup.subscribe((state, previous) => {
    if (PERSISTED_SETUP_KEYS.some((key) => state[key] !== previous[key])) save()
  })
  if (movedImages || isNewInstall) save()
  return notice
}
