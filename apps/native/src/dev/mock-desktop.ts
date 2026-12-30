import {
  type ApprovalView,
  type AutomationBotTrigger,
  CAPABILITY_AGENT_SETTINGS,
  CAPABILITY_ARCHIVE,
  CAPABILITY_AUTOMATIONS,
  CAPABILITY_BOTS,
  CAPABILITY_COMPOSER,
  CAPABILITY_FILES,
  CAPABILITY_FILE_PIECES,
  CAPABILITY_GIT,
  CAPABILITY_INBOX,
  CAPABILITY_ISSUES,
  CAPABILITY_JOBS,
  CAPABILITY_NEW_THREAD,
  CAPABILITY_PROJECTS,
  CAPABILITY_PROMPT_IMAGES,
  CAPABILITY_PULL_REQUESTS,
  CAPABILITY_PUSH,
  CAPABILITY_REVIEW_NOTES,
  CAPABILITY_RUNS_ON,
  CAPABILITY_SCHEDULES,
  CAPABILITY_SEARCH,
  CAPABILITY_SERVER_SETTINGS,
  CAPABILITY_SESSIONS,
  CAPABILITY_SIMULATORS,
  CAPABILITY_TERMINAL,
  CAPABILITY_THREADS,
  CAPABILITY_THREAD_ACTIONS,
  CAPABILITY_THREAD_CHOICE,
  CAPABILITY_TURN_CHANGES,
  CAPABILITY_UNREAD,
  CAPABILITY_USAGE,
  CAPABILITY_WORKTREE,
  CAPABILITY_WORKTREES,
  CLOSE_CODES,
  type ChatItemView,
  type Command,
  type CommandResult,
  DEFAULT_FILE_SEARCH_LIMIT,
  type Envelope,
  type EnvironmentChoice,
  type Event,
  type InboxView,
  MAX_FILE_PIECE_BYTES,
  MAX_FILE_READ_BYTES,
  PROTOCOL_VERSION,
  type PromptImage,
  type PromptRequestView,
  type ProtocolError,
  type ProviderLimitsView,
  type ProviderView,
  type QuestionView,
  type QueuedPromptView,
  type ServerSettingsView,
  type SettingChange,
  type SnoozeOption,
  type SubThreadView,
  type TerminalView,
  type ThreadChoice,
  type ThreadSummary,
  type TurnStatus,
  type UsageRange,
  type UsageView
} from '@mood-code/protocol'
import {
  type Acceptance,
  desktopCiphers,
  encodePairLink,
  generateKeyPair,
  hsErrorFrame,
  isSupportedVersion,
  keyPairFromSecret,
  openHs1,
  parseHs1,
  sha512,
  toBase64Url,
  unsupportedVersionFrame,
  utf8Decode,
  utf8Encode
} from '@mood-code/protocol/client'

import { setSocketFactory } from '@/connection/socket'
import { type DesktopEnd, memorySocketPair, unreachableSocket } from '@/dev/memory-socket'
import {
  AGENT_TOGGLES,
  MORE_ACCOUNTS,
  agentSettings,
  answerModels,
  changeAgentSetting
} from '@/dev/mock-agent-settings'
import { PROPOSAL_NOTICES, createMockAutomations, moreSchedules } from '@/dev/mock-automations'
import { botThreadRefusal, createMockBots } from '@/dev/mock-bots'
import { answerChanges, nextTurn, turnTotals } from '@/dev/mock-changes'
import {
  BUG_REPORT,
  LATE_SUGGESTION,
  MOCK_COMMANDS,
  MOCK_SUGGESTIONS,
  refusedSlash,
  searchPaths,
  threadActionsOf
} from '@/dev/mock-composer'
import {
  ALL_ACTIONS,
  MOCK_APPROVALS,
  MOCK_MACHINE,
  MOCK_PROJECTS,
  MOCK_QUEUES,
  MOCK_SUBTHREADS,
  STREAM_TEXT,
  mockThreads,
  mockTranscripts
} from '@/dev/mock-data'
import { mockList, mockPiece, mockRead, mockRows, mockTables } from '@/dev/mock-files'
import { answerGit } from '@/dev/mock-git'
import { createMockIssues } from '@/dev/mock-issues'
import { createMockJobs } from '@/dev/mock-jobs'
import { createMockProjects } from '@/dev/mock-projects'
import { answerPullRequests } from '@/dev/mock-pull-requests'
import { answerPush } from '@/dev/mock-push'
import { type MockSchedule, mockInbox, mockRunThread, mockSchedules, scheduleView } from '@/dev/mock-schedules'
import { createMockSearch } from '@/dev/mock-search'
import { type MockShell, createMockShell } from '@/dev/mock-shell'
import { createMockSimulators } from '@/dev/mock-simulators'
import { randomBytes } from '@/lib/random'
import { isOnBotPage } from '@/stores/threads'

const LAN_HOST = '192.168.1.20'
const TAILSCALE_HOST = '100.101.102.103'
const PORT = 47321
const PAIR_APPROVAL_DELAY_MS = 3500

type Answer = { result: CommandResult } | { error: ProtocolError } | null

const simulators = createMockSimulators()

type Connection = {
  send: (event: Event) => void
  watching: Set<string>
  simulators: ReturnType<typeof simulators.connect>
}

type Turn = { timers: ReturnType<typeof setTimeout>[]; assistantId: string | null }

type Terminal = TerminalView & { projectId: string; shell: MockShell }

// A fixed key keeps a mock pairing valid across reloads. Dev only: never ship a desktop key in an app.
const desktopKey = keyPairFromSecret(sha512(utf8Encode('mood-code mock desktop')).slice(0, 32))
const pairTokens = new Map<string, Uint8Array>()
const connections = new Set<Connection>()
const threads = new Map<string, ThreadSummary>()
const archived = new Map<string, ThreadSummary>()
const transcripts = new Map<string, ChatItemView[]>()
const approvals = new Map<string, ApprovalView[]>()
const questions = new Map<string, QuestionView[]>()
const subThreads = new Map<string, SubThreadView[]>()
const queues = new Map<string, QueuedPromptView[]>()
const promptImages = new Map<string, PromptImage[]>()
const choices = new Map<string, ThreadChoice>()
// A new epoch tells the phone that items it already has are gone.
const epochs = new Map<string, string>()
const turns = new Map<string, Turn>()
const terminals = new Map<string, Terminal>()
const NO_REPO_PROJECT = 'p-ledger'
let bots: ReturnType<typeof createMockBots> | null = null
let jobs: ReturnType<typeof createMockJobs> | null = null
let issues: ReturnType<typeof createMockIssues> | null = null
let automations: ReturnType<typeof createMockAutomations> | null = null
let projectDesk: ReturnType<typeof createMockProjects> | null = null
let search: ReturnType<typeof createMockSearch> | null = null
let projects = MOCK_PROJECTS
let schedules: MockSchedule[] = []
let schedulesPaused = false
let inbox: InboxView | null = null
let counter = 0
let seeded = false

function seed() {
  if (seeded) return
  seeded = true
  const now = Date.now()
  for (const thread of mockThreads(now)) threads.set(thread.id, thread)
  const runThread = mockRunThread(now)
  threads.set(runThread.id, runThread)
  approvals.set(runThread.id, [{ requestId: 'req-audit', kind: 'command', tool: 'Bash', detail: 'pnpm audit --prod' }])
  transcripts.set(runThread.id, [
    { kind: 'user', id: 'audit-u1', text: 'Run the schedule "Weekday repo audit".', imageCount: 0 },
    { kind: 'assistant', id: 'audit-a1', text: 'Checking for dependencies with known advisories first.' }
  ])
  schedules = [...mockSchedules(now), ...moreSchedules(now)]
  const sample = threads.values().next().value
  if (sample) {
    const old = now - 9 * 24 * 60 * 60 * 1000
    archived.set('thr-archived', {
      ...sample,
      id: 'thr-archived',
      title: 'Spike: sync over SQLite',
      status: 'idle',
      pinned: false,
      unread: false,
      turnStartedAt: null,
      lastActivityAt: old,
      settledAt: old
    })
    transcripts.set('thr-archived', [
      { kind: 'user', id: 'arch-u1', text: 'Try to sync two databases over a file on a shared disk.', imageCount: 0 },
      {
        kind: 'assistant',
        id: 'arch-a1',
        text: 'It works for one writer. With two, the lock file is lost on some disks.'
      },
      { kind: 'user', id: 'arch-u2', text: 'Then we drop the spike and go over the relay.', imageCount: 0 }
    ])
  }
  for (const [id, items] of Object.entries(mockTranscripts())) transcripts.set(id, items)
  for (const [id, list] of Object.entries(MOCK_APPROVALS)) approvals.set(id, list)
  for (const [id, list] of Object.entries(MOCK_SUBTHREADS)) subThreads.set(id, list)
  for (const [id, list] of Object.entries(MOCK_QUEUES)) queues.set(id, list)
  bots = createMockBots({
    threads,
    transcripts,
    approvals,
    questions,
    broadcast,
    update: updateThread,
    runTurn: runRequest,
    nextId
  })
  jobs = createMockJobs({ threads, broadcast, transcript: (threadId) => transcripts.get(threadId) ?? [] })
  issues = createMockIssues(jobs)
  for (const { threadId, proposalId, text } of PROPOSAL_NOTICES)
    transcripts.set(threadId, [
      ...(transcripts.get(threadId) ?? []),
      { kind: 'notice', id: `notice-${proposalId}`, tone: 'info', text, proposal: { id: proposalId, status: 'asking' } }
    ])
  automations = createMockAutomations({
    all: () => schedules,
    put: putSchedules,
    run: runSchedule,
    isPaused: () => schedulesPaused,
    setPaused: (paused) => {
      schedulesPaused = paused
      putSchedules(schedules)
    },
    environments: MOCK_ENVIRONMENTS,
    nextId,
    botTriggers,
    proposalChanged: (threadId, proposalId, status) => {
      const item = transcripts.get(threadId)?.find(({ id }) => id === `notice-${proposalId}`)
      if (item?.kind === 'notice') replace(threadId, { ...item, proposal: { id: proposalId, status } })
    }
  })
  projectDesk = createMockProjects({
    projects: () => projects,
    put: (next) => {
      projects = next
      broadcast({ type: 'projectsChanged', projects })
    },
    threads,
    updateThread,
    broadcast,
    environments: MOCK_ENVIRONMENTS,
    nextId
  })
  search = createMockSearch({
    threads,
    archived,
    transcripts,
    subThreads,
    addThread: (seed, items) => {
      const id = nextId('t')
      const thread: ThreadSummary = {
        projectId: null,
        status: 'idle',
        turnStartedAt: null,
        lastActivityAt: Date.now(),
        unread: false,
        pinned: false,
        snoozedUntil: null,
        settledAt: null,
        pendingApprovals: 0,
        queued: 0,
        subThreadsRunning: 0,
        limit: null,
        preview: 'Imported.',
        actions: threadActionsOf(seed.agent, false),
        ...seed,
        id
      }
      threads.set(id, thread)
      transcripts.set(id, items)
      broadcast({ type: 'threadCreated', thread })
      return id
    }
  })
  const shell = createMockShell('mood-code')
  terminals.set('term-1', { terminalId: 'term-1', title: 'Terminal 1', cols: 80, rows: 24, projectId: 'p-mood', shell })
}

const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++counter}`

function broadcast(event: Event, threadId?: string) {
  for (const connection of connections) {
    if (!threadId || connection.watching.has(threadId)) connection.send(event)
  }
  if (event.type === 'jobsChanged') syncInbox()
  if (event.type === 'threadCreated' || event.type === 'threadUpdated' || event.type === 'threadRemoved') {
    syncInbox()
    bots?.sync()
  }
}

function syncInbox() {
  const next = mockInbox(threads.values(), jobs?.needsYou())
  if (inbox !== null && JSON.stringify(inbox) === JSON.stringify(next)) return
  inbox = next
  broadcast({ type: 'inboxChanged', inbox: next })
}

function putSchedules(next: MockSchedule[]) {
  schedules = next
  broadcast({
    type: 'schedulesChanged',
    schedules: schedules.map(scheduleView),
    ...(schedulesPaused && { allPaused: true })
  })
}

function changeSchedule(id: string, change: (schedule: MockSchedule) => MockSchedule) {
  putSchedules(schedules.map((schedule) => (schedule.id === id ? change(schedule) : schedule)))
}

function botTriggers(): AutomationBotTrigger[] {
  const listed = bots?.answer({ type: 'listBots' })
  if (!listed || !('result' in listed) || listed.result.type !== 'listBots') return []
  return listed.result.bots.flatMap(({ id, name }) => {
    const home = bots?.answer({ type: 'getBotHome', botId: id })
    if (!home || !('result' in home) || home.result.type !== 'getBotHome') return []
    return home.result.home.triggers.map((trigger) => ({ botId: id, botName: name, trigger }))
  })
}

function runSchedule(schedule: MockSchedule) {
  const now = Date.now()
  const threadId = nextId('t-run')
  const runId = nextId('r')
  const sample = mockRunThread(now)
  const thread: ThreadSummary = {
    ...sample,
    id: threadId,
    title: schedule.name,
    status: 'idle',
    turnStartedAt: null,
    pendingApprovals: 0,
    unread: false,
    preview: '',
    scheduleId: schedule.id
  }
  threads.set(threadId, thread)
  transcripts.set(threadId, [])
  broadcast({ type: 'threadCreated', thread })
  changeSchedule(schedule.id, (current) => ({
    ...current,
    runs: [
      {
        id: runId,
        threadId,
        startedAt: now,
        endedAt: null,
        status: 'running',
        late: false,
        needsYou: false,
        reason: null
      },
      ...current.runs
    ]
  }))
  runTurn(threadId, `Run the schedule "${schedule.name}".`)
  later(threadId, 6000, () =>
    changeSchedule(schedule.id, (current) => ({
      ...current,
      unread: true,
      runs: current.runs.map((run) => (run.id === runId ? { ...run, status: 'done', endedAt: Date.now() } : run))
    }))
  )
  return threadId
}

function updateThread(id: string, patch: Partial<ThreadSummary>) {
  const thread = threads.get(id)
  if (!thread) return
  const next = { ...thread, ...patch }
  threads.set(id, next)
  broadcast({ type: 'threadUpdated', thread: next })
}

function append(threadId: string, item: ChatItemView) {
  transcripts.set(threadId, [...(transcripts.get(threadId) ?? []), item])
  broadcast({ type: 'chatItemAppended', threadId, item }, threadId)
}

function replace(threadId: string, item: ChatItemView) {
  transcripts.set(
    threadId,
    (transcripts.get(threadId) ?? []).map((existing) => (existing.id === item.id ? item : existing))
  )
  broadcast({ type: 'chatItemUpdated', threadId, item }, threadId)
}

function turnFor(threadId: string): Turn {
  const turn = turns.get(threadId) ?? { timers: [], assistantId: null }
  turns.set(threadId, turn)
  return turn
}

function later(threadId: string, delayMs: number, run: () => void) {
  turnFor(threadId).timers.push(setTimeout(run, delayMs))
}

function stream(threadId: string, itemId: string, text: string, startMs: number, onDone: () => void) {
  const words = text.split(/(?<= )/)
  let at = startMs
  for (let index = 0; index < words.length; index += 2) {
    const chunk = words.slice(index, index + 2).join('')
    later(threadId, at, () => {
      const items = transcripts.get(threadId) ?? []
      transcripts.set(
        threadId,
        items.map((item) =>
          item.id === itemId && item.kind === 'assistant' ? { ...item, text: item.text + chunk } : item
        )
      )
      broadcast({ type: 'chatItemStreaming', threadId, itemId, append: chunk }, threadId)
    })
    at += 150
  }
  later(threadId, at + 100, onDone)
  return at + 100
}

function endTurn(threadId: string, status: TurnStatus, preview: string, isLimit = false) {
  const turn = turns.get(threadId)
  for (const timer of turn?.timers ?? []) clearTimeout(timer)
  turns.delete(threadId)
  const thread = threads.get(threadId)
  const durationMs = thread?.turnStartedAt ? Date.now() - thread.turnStartedAt : null
  if (thread?.turnSubThreads) {
    const { turnSubThreads: _ended, ...rest } = thread
    threads.set(threadId, rest)
  }
  const [next, ...queue] = queues.get(threadId) ?? []
  setQueue(threadId, queue)
  const prompt = transcripts.get(threadId)?.findLast((item) => item.kind === 'user')
  if (prompt?.kind === 'user') {
    const isRepo = thread?.projectId !== NO_REPO_PROJECT
    setTimeout(
      () =>
        replace(threadId, {
          ...prompt,
          actions: ALL_ACTIONS,
          ...(isRepo && { turnChanges: turnTotals(nextTurn()) })
        }),
      700
    )
  }
  updateThread(threadId, {
    status: 'idle',
    turnStartedAt: null,
    lastActivityAt: Date.now(),
    queued: queue.length,
    preview,
    limit: isLimit ? { resetsAt: Date.now() + 95 * 60_000 } : null
  })
  broadcast({ type: 'turnEnded', threadId, status, durationMs, costUsd: 0.04 })
  if (next) setTimeout(() => runTurn(threadId, next.text, next.imageCount), 1200)
}

function setQueue(threadId: string, queue: QueuedPromptView[]) {
  queues.set(threadId, queue)
  broadcast({ type: 'queueChanged', threadId, queue }, threadId)
}

function changeQueue(threadId: string, queue: QueuedPromptView[]) {
  setQueue(threadId, queue)
  updateThread(threadId, { queued: queue.length })
}

const BOT_CHOICE: ThreadChoice = {
  providerId: 'claude:default',
  model: 'claude-opus-5-5',
  effort: 'high',
  access: 'auto'
}

function choiceOf(thread: ThreadSummary): ThreadChoice {
  if (thread.bot) return choices.get(thread.id) ?? BOT_CHOICE
  const isClaude = thread.agent === 'claude'
  const fallback: ThreadChoice = isClaude
    ? { providerId: 'claude:default', model: 'claude-opus-5-5', effort: 'high', access: 'autoEdits' }
    : { providerId: 'codex:default', model: 'gpt-5.5-codex', effort: null, access: 'supervised' }
  return choices.get(thread.id) ?? fallback
}

function sendPrompt(thread: ThreadSummary, text: string, images: PromptImage[]): 'sent' | 'queued' {
  if (thread.status === 'running' || thread.status === 'waitingApproval') {
    changeQueue(thread.id, [...(queues.get(thread.id) ?? []), { id: nextId('q'), text, imageCount: images.length }])
    return 'queued'
  }
  setTimeout(() => runTurn(thread.id, text, images.length, images))
  return 'sent'
}

const refuse = (message: string): Answer => ({ error: { code: 'invalidState', message, retryable: false } })

function reply(text: string) {
  const lower = text.toLowerCase()
  if (lower.includes('test')) return 'Ran the tests: **41 files, 342 tests, all passing**. Nothing else changed.'
  if (lower.includes('why') || lower.includes('?'))
    return 'Because the store hydrates after the first render, the panels read the defaults once. Hydrating before mount fixes it.'
  return `On it. I read the relevant files and made the change.\n\n- Updated \`src/features/workspace/store.ts\`\n- Added a migration for the old shape\n\nRun \`pnpm check-types\` to confirm.`
}

const runRequest = (threadId: string, text: string, request?: PromptRequestView) =>
  setTimeout(() => runTurn(threadId, text, 0, [], request), 300)

function runTurn(
  threadId: string,
  text: string,
  imageCount = 0,
  images: PromptImage[] = [],
  request?: PromptRequestView
) {
  const promptId = nextId('user')
  const unnamed = threads.get(threadId)
  if (unnamed?.bot?.role === 'chat' && unnamed.title === '') {
    const named = { ...unnamed, title: text.split(/\s+/).slice(0, 7).join(' ') }
    threads.set(threadId, named)
    broadcast({ type: 'threadCreated', thread: named })
  }
  if (images.length > 0) promptImages.set(promptId, images)
  updateThread(threadId, {
    status: 'running',
    turnStartedAt: Date.now(),
    lastActivityAt: Date.now(),
    preview: text.slice(0, 80)
  })
  append(threadId, { kind: 'user', id: promptId, text, imageCount, ...(request && { request }) })
  const toolId = nextId('tool')
  later(threadId, 700, () =>
    append(threadId, {
      kind: 'tool',
      id: toolId,
      name: 'Read',
      detail: 'src/features/workspace/store.ts',
      output: null,
      outputTruncated: false,
      isError: false
    })
  )
  later(threadId, 1300, () =>
    replace(threadId, {
      kind: 'tool',
      id: toolId,
      name: 'Read',
      detail: 'src/features/workspace/store.ts',
      output: "import { create } from 'zustand'\n\nexport const useLayout = create(() => ({ sizes: {} }))\n",
      outputTruncated: false,
      isError: false
    })
  )
  const assistantId = nextId('assistant')
  turnFor(threadId).assistantId = assistantId
  later(threadId, 1500, () => append(threadId, { kind: 'assistant', id: assistantId, text: '' }))
  const answer = reply(text)
  const isLimit = /\blimit\b/i.test(text)
  const status = isLimit || /\bfail\b/i.test(text) ? 'failed' : 'done'
  stream(threadId, assistantId, answer, 1600, () => endTurn(threadId, status, answer.slice(0, 90), isLimit))
}

function runSeededStream(threadId: string) {
  if (turns.has(threadId)) return
  const thread = threads.get(threadId)
  if (thread?.status !== 'running') return
  const end = stream(threadId, 'layout-a1', STREAM_TEXT, 400, () => undefined)
  const toolId = 'layout-t3'
  later(threadId, end + 200, () =>
    append(threadId, {
      kind: 'tool',
      id: toolId,
      name: 'Bash',
      detail: 'pnpm vitest run workspace',
      output: null,
      outputTruncated: false,
      isError: false
    })
  )
  later(threadId, end + 4200, () =>
    replace(threadId, {
      kind: 'tool',
      id: toolId,
      name: 'Bash',
      detail: 'pnpm vitest run workspace',
      output:
        ' ✓ src/features/workspace/store.test.ts (14 tests) 38ms\n\n Test Files  1 passed (1)\n      Tests  14 passed (14)',
      outputTruncated: false,
      isError: false
    })
  )
  const finalId = 'layout-a2'
  later(threadId, end + 4500, () => append(threadId, { kind: 'assistant', id: finalId, text: '' }))
  const finalText = 'All **14 workspace tests** pass now, and panel sizes survive a restart.'
  stream(threadId, finalId, finalText, end + 4600, () => endTurn(threadId, 'done', finalText))
}

function snoozeOptions(): SnoozeOption[] {
  const now = new Date()
  const at = (days: number, hour: number) => {
    const date = new Date(now)
    date.setDate(date.getDate() + days)
    date.setHours(hour, 0, 0, 0)
    return date.getTime()
  }
  const monday = (8 - now.getDay()) % 7 || 7
  return [
    { id: 'later', label: 'Later today', until: Date.now() + 3 * 3_600_000 },
    { id: 'evening', label: 'This evening', until: now.getHours() < 18 ? at(0, 18) : at(1, 18) },
    { id: 'tomorrow', label: 'Tomorrow morning', until: at(1, 9) },
    { id: 'monday', label: 'Next week', until: at(monday, 9) }
  ]
}

const MOCK_PROVIDERS: ProviderView[] = [
  {
    id: 'claude:default',
    name: 'Claude',
    agent: 'claude',
    models: [
      {
        id: 'claude-opus-5-5',
        name: 'Claude Opus 5.5',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        defaultEffort: 'high'
      },
      {
        id: 'claude-sonnet-5-5',
        name: 'Claude Sonnet 5.5',
        efforts: ['low', 'medium', 'high'],
        defaultEffort: 'medium'
      },
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts: [], defaultEffort: null }
    ]
  },
  {
    id: 'codex:default',
    name: 'Codex',
    agent: 'codex',
    models: [
      { id: 'gpt-5.5-codex', name: 'GPT-5.5 Codex', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }
    ]
  }
]

const MOCK_ENVIRONMENTS: EnvironmentChoice[] = [
  { environmentId: null, name: MOCK_MACHINE, connected: true, canRun: true },
  { environmentId: 'env-linux', name: 'Linux box', connected: true, canRun: true },
  { environmentId: 'env-laptop', name: 'Old laptop', connected: false, canRun: false }
]

const MOCK_TOGGLES = [
  'commitAskDefaultBranch',
  'commitEditFirst',
  'prDraft',
  'prUseTemplate',
  'prFillWithAgent',
  'prOpenInBrowser',
  'keepMainUpToDate',
  'worktreeFromRemote',
  'worktreeDeleteWithThread',
  'worktreeDeleteMerged',
  'worktreeDeleteInactive',
  'snoozeUntilLimitReset',
  'autoSettle',
  'autoSettleKeepUnread',
  'settleScheduleRuns',
  'agentsUseSimulators',
  'resumeAfterLimit',
  'autoCheckUpdates'
]

let serverSettings: ServerSettingsView = {
  access: 'autoEdits',
  defaultModel: { providerId: 'claude:default', model: 'claude-opus-5-5', effort: null },
  accounts: [
    {
      id: 'claude:default',
      name: 'Claude',
      agent: 'claude',
      state: 'authenticated',
      email: 'd•••@e•••.com',
      plan: 'max',
      canSignIn: false,
      canSignOut: true
    },
    {
      id: 'codex:default',
      name: 'Codex',
      agent: 'codex',
      state: 'notSignedIn',
      email: null,
      plan: null,
      canSignIn: true,
      canSignOut: false
    },
    ...MORE_ACCOUNTS
  ],
  toggles: [
    ...MOCK_TOGGLES.map((key) => ({ key, value: key !== 'commitEditFirst' && key !== 'autoSettle' })),
    ...Object.entries(AGENT_TOGGLES).map(([key, value]) => ({ key, value }))
  ],
  agents: agentSettings()
}

function changeSetting(change: SettingChange): ServerSettingsView | Answer {
  switch (change.setting) {
    case 'access':
      return { ...serverSettings, access: change.access }
    case 'defaultModel':
      return { ...serverSettings, defaultModel: change.pick ?? null }
    case 'toggle':
      if (!serverSettings.toggles.some(({ key }) => key === change.key))
        return refuse('That setting is not known here.')
      return {
        ...serverSettings,
        toggles: serverSettings.toggles.map((toggle) =>
          toggle.key === change.key ? { ...toggle, value: change.value } : toggle
        )
      }
    default: {
      const refused = changeAgentSetting(change)
      serverSettings = { ...serverSettings, agents: agentSettings() }
      return refused ?? serverSettings
    }
  }
}

function mockUsage(range: UsageRange): UsageView {
  const hourly = range === '24h'
  const count = { '24h': 24, '7d': 7, '30d': 30, '90d': 90 }[range]
  const step = hourly ? 3_600_000 : 86_400_000
  const start = Math.floor(Date.now() / step) * step - (count - 1) * step
  const series = Array.from({ length: count }, (_, index) => {
    const wave = Math.abs(Math.sin(index * 1.7)) * (index % 5 === 0 ? 3 : 1)
    const tokens = Math.round(wave * (hourly ? 12_000_000 : 180_000_000))
    return { start: start + index * step, cost: Math.round(tokens * 0.0004) / 100, tokens }
  })
  const tokens = series.reduce((sum, point) => sum + point.tokens, 0)
  const cost = series.reduce((sum, point) => sum + (point.cost ?? 0), 0)
  return {
    range,
    hourly,
    total: { cost, tokens },
    series,
    providers: [
      { agent: 'claude', name: 'Claude', cost: cost * 0.92, tokens: Math.round(tokens * 0.9) },
      { agent: 'codex', name: 'Codex', cost: cost * 0.08, tokens: Math.round(tokens * 0.1) }
    ],
    scannedAt: Date.now()
  }
}

function mockLimits(): ProviderLimitsView[] {
  const now = Date.now()
  return [
    {
      id: 'claude:default',
      name: 'Claude',
      agent: 'claude',
      status: 'fresh',
      windows: [
        { kind: 'session', label: null, usedFraction: 0.54, resetsAt: now + 54 * 60_000 },
        { kind: 'weekly', label: null, usedFraction: 0.74, resetsAt: now + (15 * 60 + 14) * 60_000 },
        { kind: 'weeklyModel', label: 'Opus', usedFraction: 0, resetsAt: null }
      ],
      fetchedAt: now
    }
  ]
}

function notFound(what: string): Answer {
  return { error: { code: 'notFound', message: `no ${what}`, retryable: false } }
}

function cleanPath(path: string): string | null {
  const parts = path.split('/').filter((part) => part && part !== '.')
  return parts.includes('..') ? null : parts.join('/')
}

function answer(command: Command, connection: Connection): Answer | Promise<Answer> {
  const refusal = 'threadId' in command ? botThreadRefusal(command, threads.get(command.threadId ?? '')) : null
  if (refusal) return refusal
  switch (command.type) {
    case 'hello':
      return null
    case 'ping':
      return { result: { type: 'ping', serverTime: Date.now() } }
    case 'listProjects':
      return { result: { type: 'listProjects', projects } }
    case 'listThreads': {
      const list = [...threads.values()].filter(
        (thread) =>
          !isOnBotPage(thread) &&
          (!command.projectId || thread.projectId === command.projectId) &&
          (!command.statuses || command.statuses.includes(thread.status))
      )
      return { result: { type: 'listThreads', threads: list } }
    }
    case 'listEnvironments':
      return { result: { type: 'listEnvironments', environments: MOCK_ENVIRONMENTS } }
    case 'setRunsOn': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      const target = MOCK_ENVIRONMENTS.find((choice) => choice.environmentId === command.environmentId)
      if (!target?.canRun)
        return { error: { code: 'invalidState', message: 'That computer is offline.', retryable: false } }
      const { runsOn: _previous, ...rest } = thread
      const runsOn =
        command.environmentId === null ? {} : { runsOn: { environmentId: command.environmentId, name: target.name } }
      threads.set(thread.id, { ...rest, ...runsOn })
      broadcast({ type: 'threadUpdated', thread: { ...rest, ...runsOn } })
      return { result: { type: 'setRunsOn' } }
    }
    case 'getThread': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      return {
        result: {
          type: 'getThread',
          thread,
          approvals: approvals.get(thread.id) ?? [],
          questions: questions.get(thread.id) ?? [],
          queued: thread.queued,
          subThreads: subThreads.get(thread.id) ?? []
        }
      }
    }
    case 'getTranscript': {
      const key = command.subThreadId ?? command.threadId
      const items = transcripts.get(key)
      if (!items) return notFound(`transcript ${key}`)
      const limit = Math.min(command.limit ?? 50, 200)
      const from = command.around ?? command.after ?? command.before
      const at = items.findIndex((item) => item.id === from)
      if (from !== undefined && at === -1)
        return { error: { code: 'staleCursor', message: 'cursor not found', retryable: false } }
      const start =
        from === undefined
          ? Math.max(0, items.length - limit)
          : command.around !== undefined
            ? Math.max(0, at - Math.floor(limit / 2))
            : command.after !== undefined
              ? at + 1
              : Math.max(0, at - limit)
      const end = command.before !== undefined ? at : Math.min(items.length, start + limit)
      return {
        result: {
          type: 'getTranscript',
          items: items.slice(start, end),
          hasMore: start > 0,
          ...(end < items.length && command.before === undefined && { hasNewer: true }),
          epoch: epochs.get(key) ?? 'mock-1'
        }
      }
    }
    case 'watchThread':
      connection.watching.add(command.threadId)
      setTimeout(() => runSeededStream(command.threadId), 300)
      return { result: { type: 'watchThread' } }
    case 'unwatchThread':
      connection.watching.delete(command.threadId)
      return { result: { type: 'unwatchThread' } }
    case 'sendPrompt': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      const refused = refusedSlash(command.text)
      if (refused !== null) return { error: { code: 'badRequest', message: refused, retryable: false } }
      return {
        result: { type: 'sendPrompt', disposition: sendPrompt(thread, command.text, command.images ?? []) }
      }
    }
    case 'newThreadOptions': {
      const project = projects.find((candidate) => candidate.id === command.projectId)
      if (command.projectId !== undefined && !project) return notFound(`project ${command.projectId}`)
      return {
        result: {
          type: 'newThreadOptions',
          providers: MOCK_PROVIDERS,
          choice: { providerId: 'claude:default', model: 'claude-opus-5-5', effort: null },
          branch: project ? 'main' : null
        }
      }
    }
    case 'startThread': {
      const project = projects.find((candidate) => candidate.id === command.projectId)
      if (command.projectId !== undefined && !project) return notFound(`project ${command.projectId}`)
      const refused = refusedSlash(command.text)
      if (refused !== null) return { error: { code: 'badRequest', message: refused, retryable: false } }
      const agent = MOCK_PROVIDERS.find((provider) => provider.id === command.choice?.providerId)?.agent ?? 'claude'
      const id = nextId('t')
      const words = command.text.split(/\s+/).slice(0, 6)
      const thread: ThreadSummary = {
        id,
        projectId: project?.id ?? null,
        title: words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || 'New thread',
        agent,
        status: 'idle',
        turnStartedAt: null,
        lastActivityAt: Date.now(),
        unread: false,
        pinned: false,
        snoozedUntil: null,
        settledAt: null,
        pendingApprovals: 0,
        queued: 0,
        subThreadsRunning: 0,
        limit: null,
        preview: command.text.slice(0, 80),
        actions: threadActionsOf(agent, false)
      }
      threads.set(id, thread)
      transcripts.set(id, [])
      broadcast({ type: 'threadCreated', thread })
      setTimeout(() => runTurn(id, command.text, command.images?.length ?? 0), 300)
      return { result: { type: 'startThread', threadId: id } }
    }
    case 'interrupt': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      if (thread.status !== 'running') return { result: { type: 'interrupt' } }
      for (const timer of turns.get(thread.id)?.timers ?? []) clearTimeout(timer)
      append(thread.id, { kind: 'notice', id: nextId('notice'), text: 'Stopped by you.', tone: 'info' })
      endTurn(thread.id, 'stopped', 'Stopped.')
      return { result: { type: 'interrupt' } }
    }
    case 'answerApproval': {
      const list = approvals.get(command.threadId) ?? []
      const approval = list.find((candidate) => candidate.requestId === command.requestId)
      if (!approval) return { error: { code: 'invalidState', message: 'already answered', retryable: false } }
      approvals.set(
        command.threadId,
        list.filter((candidate) => candidate !== approval)
      )
      broadcast(
        { type: 'permissionResolved', threadId: command.threadId, requestId: command.requestId },
        command.threadId
      )
      const threadId = command.threadId
      if (command.decision === 'deny') {
        append(threadId, { kind: 'notice', id: nextId('notice'), text: `Denied: ${approval.detail}`, tone: 'info' })
        updateThread(threadId, { status: 'idle', pendingApprovals: 0, preview: 'Denied the command.' })
        return { result: { type: 'answerApproval' } }
      }
      updateThread(threadId, { status: 'running', pendingApprovals: 0, turnStartedAt: Date.now() })
      const toolId = nextId('tool')
      append(threadId, {
        kind: 'tool',
        id: toolId,
        name: approval.tool,
        detail: approval.detail,
        output: null,
        outputTruncated: false,
        isError: false
      })
      later(threadId, 1500, () =>
        replace(threadId, {
          kind: 'tool',
          id: toolId,
          name: approval.tool,
          detail: approval.detail,
          output: threads.get(threadId)?.bot
            ? ' Test Files  1 passed (1)\n      Tests  50 passed (50)'
            : 'Your keypair was generated successfully\nPrivate: ~/.tauri/mood-code.key (keep it secret)\nPublic: dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk=',
          outputTruncated: false,
          isError: false
        })
      )
      const assistantId = nextId('assistant')
      later(threadId, 1800, () => append(threadId, { kind: 'assistant', id: assistantId, text: '' }))
      const isBots = threads.get(threadId)?.bot !== undefined
      const text = isBots
        ? 'It passed 50 times in a row, so the fake clock fixes it.'
        : 'Generated the new key. Next, replace `TAURI_SIGNING_PRIVATE_KEY` in the GitHub secrets with the contents of `~/.tauri/mood-code.key`, and the public key in `tauri.conf.json` is already updated.'
      stream(threadId, assistantId, text, 1900, () => endTurn(threadId, 'done', text.slice(0, 90)))
      return { result: { type: 'answerApproval' } }
    }
    case 'answerQuestion': {
      const { threadId, requestId } = command
      const list = questions.get(threadId) ?? []
      if (!list.some((question) => question.requestId === requestId))
        return refuse('That question was already answered.')
      questions.set(
        threadId,
        list.filter((question) => question.requestId !== requestId)
      )
      broadcast({ type: 'questionResolved', threadId, requestId }, threadId)
      updateThread(threadId, { status: 'running', pendingQuestions: 0, turnStartedAt: Date.now() })
      const assistantId = nextId('assistant')
      const text = `Understood: ${command.answers.join(', ')}. Both items are on the board now.`
      later(threadId, 600, () => append(threadId, { kind: 'assistant', id: assistantId, text: '' }))
      stream(threadId, assistantId, text, 700, () => endTurn(threadId, 'done', text))
      return { result: { type: 'answerQuestion' } }
    }
    case 'getSnoozeOptions':
      return { result: { type: 'getSnoozeOptions', options: snoozeOptions() } }
    case 'snooze':
      if (!threads.has(command.threadId)) return notFound(`thread ${command.threadId}`)
      updateThread(
        command.threadId,
        command.until === null
          ? { status: 'idle', snoozedUntil: null }
          : { status: 'snoozed', snoozedUntil: command.until, settledAt: null }
      )
      return { result: { type: 'snooze' } }
    case 'settle':
      if (!threads.has(command.threadId)) return notFound(`thread ${command.threadId}`)
      updateThread(
        command.threadId,
        command.settled
          ? { status: 'settled', settledAt: Date.now(), snoozedUntil: null }
          : { status: 'idle', settledAt: null }
      )
      return { result: { type: 'settle' } }
    case 'listArchivedThreads':
      return { result: { type: 'listArchivedThreads', threads: [...archived.values()] } }
    case 'archive': {
      const from = command.archived ? threads : archived
      const to = command.archived ? archived : threads
      const thread = from.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      from.delete(thread.id)
      to.set(thread.id, thread)
      broadcast(command.archived ? { type: 'threadRemoved', threadId: thread.id } : { type: 'threadCreated', thread })
      return { result: { type: 'archive' } }
    }
    case 'markUnread':
      if (!threads.has(command.threadId)) return notFound(`thread ${command.threadId}`)
      updateThread(command.threadId, { unread: command.unread })
      return { result: { type: 'markUnread' } }
    case 'getServerSettings':
      return { result: { type: 'getServerSettings', settings: serverSettings } }
    case 'setServerSetting': {
      const next = changeSetting(command.change)
      if (next === null || 'error' in next || 'result' in next) return next
      serverSettings = next
      broadcast({ type: 'serverSettingsChanged', settings: next })
      return { result: { type: 'setServerSetting', settings: next } }
    }
    case 'accountAction':
      if (!serverSettings.accounts.some((account) => account.id === command.providerId))
        return notFound(`account ${command.providerId}`)
      return { result: { type: 'accountAction' } }
    case 'getUsage':
      return { result: { type: 'getUsage', usage: mockUsage(command.range) } }
    case 'getUsageLimits':
      return { result: { type: 'getUsageLimits', providers: mockLimits() } }
    case 'listPullRequests':
    case 'listPullRequestRepos':
    case 'getPullRequest':
    case 'actOnPullRequest':
      return answerPullRequests(command)
    case 'getInbox':
      return { result: { type: 'getInbox', inbox: inbox ?? mockInbox(threads.values(), jobs?.needsYou()) } }
    case 'listSchedules':
      return {
        result: {
          type: 'listSchedules',
          schedules: schedules.map(scheduleView),
          ...(schedulesPaused && { allPaused: true })
        }
      }
    case 'getScheduleHistory': {
      const schedule = schedules.find((candidate) => candidate.id === command.scheduleId)
      if (!schedule) return notFound(`schedule ${command.scheduleId}`)
      return { result: { type: 'getScheduleHistory', schedule: scheduleView(schedule), runs: schedule.runs } }
    }
    case 'runSchedule': {
      const schedule = schedules.find((candidate) => candidate.id === command.scheduleId)
      if (!schedule) return notFound(`schedule ${command.scheduleId}`)
      if (schedule.runs.some((run) => run.status === 'running'))
        return { error: { code: 'invalidState', message: 'The previous run is still going.', retryable: false } }
      return { result: { type: 'runSchedule', threadId: runSchedule(schedule) } }
    }
    case 'setScheduleEnabled':
      if (!schedules.some((candidate) => candidate.id === command.scheduleId))
        return notFound(`schedule ${command.scheduleId}`)
      changeSchedule(command.scheduleId, (schedule) => ({
        ...schedule,
        enabled: command.enabled,
        nextRunAt: command.enabled ? Date.now() + 20 * 60 * 60_000 : null
      }))
      return { result: { type: 'setScheduleEnabled' } }
    case 'markScheduleRead':
      if (!schedules.some((candidate) => candidate.id === command.scheduleId))
        return notFound(`schedule ${command.scheduleId}`)
      changeSchedule(command.scheduleId, (schedule) => ({ ...schedule, unread: false }))
      return { result: { type: 'markScheduleRead' } }
    case 'gitStatus':
    case 'gitDiff':
    case 'gitBranches':
    case 'gitGenerateMessage':
    case 'gitCommit':
    case 'gitPush':
    case 'gitDiscard':
    case 'gitSwitchBranch': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      return answerGit(command, thread.status === 'running')
    }
    case 'terminalList':
      return {
        result: {
          type: 'terminalList',
          terminals: [...terminals.values()]
            .filter((terminal) => terminal.projectId === command.projectId)
            .map(({ terminalId, title, cols, rows }) => ({ terminalId, title, cols, rows }))
        }
      }
    case 'terminalOpen': {
      const project = projects.find((candidate) => candidate.id === command.projectId)
      if (!project) return notFound(`project ${command.projectId}`)
      const terminalId = nextId('term')
      const count = [...terminals.values()].filter((terminal) => terminal.projectId === project.id).length
      const shell = createMockShell(project.name)
      terminals.set(terminalId, {
        terminalId,
        title: `Terminal ${count + 1}`,
        cols: command.cols,
        rows: command.rows,
        projectId: project.id,
        shell
      })
      setTimeout(() => broadcast({ type: 'terminalOutput', terminalId, data: shell.greet() }), 150)
      return { result: { type: 'terminalOpen', terminalId } }
    }
    case 'terminalInput': {
      const terminal = terminals.get(command.terminalId)
      if (!terminal) return notFound(`terminal ${command.terminalId}`)
      const output = command.data === '\f' ? terminal.shell.greet() : terminal.shell.input(command.data)
      if (output)
        setTimeout(() => broadcast({ type: 'terminalOutput', terminalId: terminal.terminalId, data: output }), 20)
      return { result: { type: 'terminalInput' } }
    }
    case 'terminalResize': {
      const terminal = terminals.get(command.terminalId)
      if (!terminal) return notFound(`terminal ${command.terminalId}`)
      terminal.cols = command.cols
      terminal.rows = command.rows
      return { result: { type: 'terminalResize' } }
    }
    case 'terminalClose':
      if (!terminals.delete(command.terminalId)) return notFound(`terminal ${command.terminalId}`)
      setTimeout(() => broadcast({ type: 'terminalExited', terminalId: command.terminalId, code: 0 }))
      return { result: { type: 'terminalClose' } }
    case 'fileList': {
      const path = cleanPath(command.path)
      if (path === null) return { error: { code: 'forbiddenPath', message: 'outside the project', retryable: false } }
      const entries = mockList(path)
      if (!entries) return notFound(`folder ${path}`)
      return { result: { type: 'fileList', path, entries } }
    }
    case 'fileRead': {
      const path = cleanPath(command.path)
      if (path === null) return { error: { code: 'forbiddenPath', message: 'outside the project', retryable: false } }
      const file = mockRead(path, Math.min(command.maxBytes ?? MAX_FILE_READ_BYTES, MAX_FILE_READ_BYTES))
      if (!file) return notFound(`file ${path}`)
      return { result: { type: 'fileRead', path, ...file } }
    }
    case 'filePiece': {
      const path = cleanPath(command.path)
      const piece = path === null ? null : mockPiece(path, command.offset, command.maxBytes ?? MAX_FILE_PIECE_BYTES)
      return piece ? { result: { type: 'filePiece', path: command.path, ...piece } } : notFound(`file ${command.path}`)
    }
    case 'databaseTables':
      return { result: { type: 'databaseTables', tables: mockTables() } }
    case 'databaseRows':
      return { result: { type: 'databaseRows', page: mockRows(command.query) } }
    case 'desktopSync':
    case 'desktopThread':
    case 'desktopSend':
    case 'desktopStart':
    case 'desktopSetChoice':
    case 'desktopAnswerQuestion':
    case 'desktopTerminalOpen':
    case 'fileWrite':
    case 'fileCreate':
    case 'fileRename':
    case 'fileTrash':
    case 'projectSearch':
    case 'fileTransfer':
    case 'fileWatch':
    case 'fileUnwatch':
    case 'desktopFolderList':
    case 'desktopProjectAdd':
    case 'desktopMirror':
    case 'desktopLoad':
    case 'appUpdate':
    case 'desktopUnpair':
      return { error: { code: 'badRequest', message: 'Only a paired desktop can do that.', retryable: false } }
    case 'listComposerCommands':
      return { result: { type: 'listComposerCommands', commands: MOCK_COMMANDS } }
    case 'readComposerCommand':
      return { result: { type: 'readComposerCommand', text: BUG_REPORT } }
    case 'searchFiles': {
      const isNoProject = command.target.type === 'newThread' && command.target.projectId === undefined
      const found = isNoProject
        ? { files: [], hasMore: false }
        : searchPaths(command.query, command.limit ?? DEFAULT_FILE_SEARCH_LIMIT)
      return { result: { type: 'searchFiles', ...found } }
    }
    case 'getSuggestedPrompts': {
      const { threadId } = command
      if (threads.get(threadId)?.agent !== 'claude' || !transcripts.get(threadId)?.length)
        return { result: { type: 'getSuggestedPrompts', prompts: [] } }
      setTimeout(
        () =>
          broadcast(
            { type: 'suggestedPromptsChanged', threadId, prompts: [LATE_SUGGESTION, ...MOCK_SUGGESTIONS] },
            threadId
          ),
        2500
      )
      return { result: { type: 'getSuggestedPrompts', prompts: MOCK_SUGGESTIONS } }
    }
    case 'listQueued':
      return { result: { type: 'listQueued', queue: queues.get(command.threadId) ?? [] } }
    case 'editQueued':
    case 'removeQueued':
    case 'moveQueued':
    case 'sendQueuedNow': {
      const { threadId, queuedId } = command
      const queue = queues.get(threadId) ?? []
      const item = queue.find((candidate) => candidate.id === queuedId)
      if (!item)
        return {
          error: { code: 'notFound', message: 'That prompt was already sent or removed.', retryable: false }
        }
      const others = queue.filter((candidate) => candidate !== item)
      if (command.type === 'editQueued') {
        const refused = refusedSlash(command.text)
        if (refused !== null) return { error: { code: 'badRequest', message: refused, retryable: false } }
        changeQueue(
          threadId,
          queue.map((candidate) => (candidate === item ? { ...item, text: command.text } : candidate))
        )
        return { result: { type: 'editQueued' } }
      }
      if (command.type === 'removeQueued') {
        changeQueue(threadId, others)
        return { result: { type: 'removeQueued' } }
      }
      if (command.type === 'moveQueued') {
        const at = others.findIndex((candidate) => candidate.id === command.beforeId)
        changeQueue(threadId, at === -1 ? [...others, item] : others.toSpliced(at, 0, item))
        return { result: { type: 'moveQueued' } }
      }
      changeQueue(threadId, [item, ...others])
      append(threadId, { kind: 'notice', id: nextId('notice'), text: 'Stopped by you.', tone: 'info' })
      endTurn(threadId, 'stopped', 'Stopped.')
      return { result: { type: 'sendQueuedNow' } }
    }
    case 'getThreadChoice': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      return {
        result: {
          type: 'getThreadChoice',
          choice: choiceOf(thread),
          providers: MOCK_PROVIDERS.filter((provider) => provider.agent === thread.agent),
          canChangeAccess: thread.scheduleId === undefined
        }
      }
    }
    case 'setThreadChoice': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      const choice = { ...choiceOf(thread), ...command.model, ...(command.access && { access: command.access }) }
      choices.set(thread.id, choice)
      broadcast({ type: 'threadChoiceChanged', threadId: thread.id, choice }, thread.id)
      return { result: { type: 'setThreadChoice', choice } }
    }
    case 'getChanges':
    case 'getChangePatch': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      return answerChanges(command, thread.projectId !== NO_REPO_PROJECT)
    }
    case 'sendReviewNotes': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      const text = command.notes
        .map((note) => {
          const lines = note.from === note.to ? `${note.from}` : `${note.from}-${note.to}`
          return `${note.path}:${lines}\n${note.quote.map((line) => `> ${line}`).join('\n')}\n${note.text}`
        })
        .join('\n\n')
      return { result: { type: 'sendReviewNotes', disposition: sendPrompt(thread, text, []) } }
    }
    case 'renameThread':
      if (!threads.has(command.threadId)) return notFound(`thread ${command.threadId}`)
      updateThread(command.threadId, { title: command.title })
      return { result: { type: 'renameThread', title: command.title } }
    case 'pinThread':
      if (!threads.has(command.threadId)) return notFound(`thread ${command.threadId}`)
      updateThread(command.threadId, { pinned: command.pinned })
      return { result: { type: 'pinThread' } }
    case 'forkThread': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      const items = transcripts.get(thread.id) ?? []
      const start = items.findIndex((item) => item.id === command.itemId)
      const next = items.findIndex((item, index) => index > start && item.kind === 'user')
      const kept = start === -1 || next === -1 ? items : items.slice(0, next)
      const { turnSubThreads: _running, ...rest } = thread
      const id = nextId('t-fork')
      const copy: ThreadSummary = {
        ...rest,
        id,
        title: `${thread.title} (fork)`,
        status: 'idle',
        turnStartedAt: null,
        lastActivityAt: Date.now(),
        pinned: false,
        queued: 0,
        subThreadsRunning: 0,
        pendingApprovals: 0
      }
      threads.set(id, copy)
      transcripts.set(id, kept)
      broadcast({ type: 'threadCreated', thread: copy })
      return { result: { type: 'forkThread', threadId: id } }
    }
    case 'rewindThread': {
      const thread = threads.get(command.threadId)
      if (!thread) return notFound(`thread ${command.threadId}`)
      if (thread.status === 'running') return refuse('Stop the current turn to rewind.')
      const items = transcripts.get(thread.id) ?? []
      const at = items.findIndex((item) => item.id === command.itemId)
      const item = items[at]
      if (item?.kind !== 'user') return notFound(`prompt ${command.itemId}`)
      if (thread.agent !== 'claude')
        return { result: { type: 'rewindThread', prompt: null, filesRestored: true, filesProblem: null } }
      transcripts.set(thread.id, items.slice(0, at))
      const epoch = nextId('epoch')
      epochs.set(thread.id, epoch)
      setTimeout(() => {
        broadcast({ type: 'transcriptReset', threadId: thread.id, epoch }, thread.id)
        updateThread(thread.id, { lastActivityAt: Date.now() })
      })
      const images = promptImages.get(item.id) ?? []
      const filesProblem =
        command.restoreFiles && thread.id === 't-branch' ? 'src/branch.ts changed while it was restored.' : null
      return {
        result: {
          type: 'rewindThread',
          prompt: item.request ? null : { text: item.text, images, imagesOmitted: item.imageCount - images.length },
          filesRestored: command.restoreFiles && filesProblem === null,
          filesProblem
        }
      }
    }
    case 'listBots':
    case 'listBotThreads':
    case 'getBotHome':
    case 'getBotPicture':
    case 'openBotChat':
    case 'setBotPaused':
    case 'setBotMuted':
    case 'markBotUnread':
    case 'startBotSuggestion':
    case 'dismissBotSuggestion':
    case 'lookAroundNow':
    case 'answerBotTrigger':
    case 'setBotTriggerEnabled':
    case 'setBotItemDone':
    case 'handOverBotItem':
      return bots?.answer(command) ?? notFound('bots')
    case 'getJobBoard':
    case 'listFinishedJobs':
    case 'searchJobs':
    case 'getJob':
    case 'getJobReport':
    case 'getJobChanges':
    case 'getJobChangePatch':
    case 'getJobOptions':
    case 'readJobList':
    case 'addJobs':
    case 'addJobFromThread':
    case 'addJobFollowUps':
    case 'copyJob':
    case 'editJob':
    case 'getJobWhen':
    case 'queueJob':
    case 'previewJob':
    case 'actOnJob':
    case 'undoJobMove':
    case 'previewJobsMerge':
    case 'mergeJobs':
    case 'cancelJobsMerge':
    case 'undoJobsMerge':
    case 'keepJobsMerge':
    case 'setJobFactory':
    case 'dismissJobsAway':
      return jobs?.answer(command) ?? notFound('jobs')
    case 'getIssueSources':
    case 'listIssues':
    case 'listIssueLabels':
    case 'getIssue':
    case 'addJobsFromIssues':
      return issues?.answer(command) ?? notFound('issues')
    case 'listAutomationTemplates':
    case 'newAutomationDraft':
    case 'createAutomation':
    case 'testAutomation':
    case 'reviewAutomation':
    case 'getAutomation':
    case 'saveAutomation':
    case 'duplicateAutomation':
    case 'deleteAutomation':
    case 'setSchedulesPaused':
    case 'listBotTriggers':
    case 'answerAutomationImprovement':
    case 'setAutomationSuggests':
    case 'getAutomationProposal':
    case 'answerAutomationProposal':
      return automations?.answer(command) ?? notFound('automations')
    case 'getProject':
    case 'getProjectPicture':
    case 'listFolders':
    case 'addProject':
    case 'changeProject':
    case 'previewProjectRemoval':
    case 'removeProject':
    case 'listWorktrees':
    case 'previewWorktreeRemoval':
    case 'removeWorktree':
    case 'keepWorktree':
    case 'previewWorktreeMerge':
    case 'mergeWorktree':
    case 'mergeIntoParent':
    case 'bringBackWorktree':
      return projectDesk?.answer(command) ?? notFound('projects')
    case 'searchThreads':
    case 'searchInFiles':
    case 'cancelSearchInFiles':
    case 'searchSessions':
    case 'getSession':
    case 'importSession':
      return search?.answer(command) ?? notFound('search')
    case 'listAccountModels':
    case 'setAccountModel':
      return answerModels(command)
    case 'listSimulators':
    case 'openSimulator':
    case 'shutDownSimulator':
    case 'watchSimulator':
    case 'unwatchSimulator':
    case 'sendSimulatorInput':
      return connection.simulators.answer(command)
    case 'registerPush':
    case 'unregisterPush':
    case 'getPush':
    case 'openPush':
    case 'setAppActive':
      return answerPush(command, jobs?.needsYou()[0]?.id)
    default:
      return { error: { code: 'unknownCommand', message: 'The demo desktop does not do that yet.', retryable: false } }
  }
}

function serve(end: DesktopEnd) {
  let ciphers: ReturnType<typeof desktopCiphers> | null = null
  let greeted = false
  let closed = false

  const send = (envelope: Envelope) => {
    if (ciphers && !closed) end.send(ciphers.sealer.seal(utf8Encode(JSON.stringify(envelope))))
  }
  const sendEvent = (event: Event) => send({ protocolVersion: PROTOCOL_VERSION, kind: 'event', event })
  const connection: Connection = {
    send: sendEvent,
    watching: new Set(),
    simulators: simulators.connect(sendEvent)
  }
  end.onClose(() => {
    closed = true
    connection.simulators.stop()
    connections.delete(connection)
  })

  const accept = (raw: string) => {
    const received = parseHs1(raw)
    if (!isSupportedVersion(received.frame.protocolVersion)) {
      end.send(unsupportedVersionFrame(received.frame.protocolVersion))
      end.close(CLOSE_CODES.unsupportedVersion)
      return
    }
    let pairSecret: Uint8Array | null = null
    if (received.tokenId) {
      const token = toBase64Url(received.tokenId)
      pairSecret = pairTokens.get(token) ?? null
      pairTokens.delete(token)
      if (!pairSecret) {
        end.send(hsErrorFrame('notFound', 'unknown pairing token'))
        end.close(CLOSE_CODES.revoked)
        return
      }
    }
    const opened = openHs1(received, desktopKey, pairSecret)
    // Dev only: the mock forgets paired devices on reload, so it trusts the key a connecting phone presents.
    const acceptance: Acceptance =
      opened.payload.mode === 'pair'
        ? { mode: 'pair', deviceId: nextId('phone') }
        : { mode: 'connect', storedPublicKey: opened.devicePublicKey }
    const finish = () => {
      if (closed) return
      const accepted = opened.accept(desktopKey, generateKeyPair(randomBytes), acceptance)
      ciphers = desktopCiphers(accepted.keys)
      end.send(accepted.hs2)
      connections.add(connection)
    }
    if (acceptance.mode === 'pair') setTimeout(finish, PAIR_APPROVAL_DELAY_MS)
    else finish()
  }

  end.onFrame((frame) => {
    try {
      if (!ciphers) {
        if (typeof frame !== 'string') throw new Error('expected hs1 text')
        accept(frame)
        return
      }
      if (typeof frame === 'string') throw new Error('expected a binary frame')
      const envelope = JSON.parse(utf8Decode(ciphers.opener.open(frame))) as Envelope
      if (envelope.kind !== 'request') return
      if (!greeted && envelope.command.type !== 'hello') throw new Error('first frame must be hello')
      if (envelope.command.type === 'hello') {
        greeted = true
        send({
          protocolVersion: PROTOCOL_VERSION,
          kind: 'reply',
          id: envelope.id,
          outcome: {
            status: 'ok',
            result: {
              type: 'hello',
              appVersion: '0.1.0',
              machineName: MOCK_MACHINE,
              protocolVersion: PROTOCOL_VERSION,
              capabilities: [
                CAPABILITY_THREADS,
                CAPABILITY_TERMINAL,
                CAPABILITY_FILES,
                CAPABILITY_FILE_PIECES,
                CAPABILITY_NEW_THREAD,
                CAPABILITY_PROMPT_IMAGES,
                CAPABILITY_ARCHIVE,
                CAPABILITY_RUNS_ON,
                CAPABILITY_UNREAD,
                CAPABILITY_SERVER_SETTINGS,
                CAPABILITY_USAGE,
                CAPABILITY_WORKTREE,
                CAPABILITY_PULL_REQUESTS,
                CAPABILITY_GIT,
                CAPABILITY_INBOX,
                CAPABILITY_SCHEDULES,
                CAPABILITY_COMPOSER,
                CAPABILITY_THREAD_CHOICE,
                CAPABILITY_TURN_CHANGES,
                CAPABILITY_REVIEW_NOTES,
                CAPABILITY_THREAD_ACTIONS,
                CAPABILITY_BOTS,
                CAPABILITY_JOBS,
                CAPABILITY_ISSUES,
                CAPABILITY_AUTOMATIONS,
                CAPABILITY_PROJECTS,
                CAPABILITY_WORKTREES,
                CAPABILITY_SEARCH,
                CAPABILITY_SESSIONS,
                CAPABILITY_SIMULATORS,
                CAPABILITY_AGENT_SETTINGS,
                CAPABILITY_PUSH
              ],
              desktopReady: true,
              serverTime: Date.now()
            }
          }
        })
        return
      }
      const id = envelope.id
      void Promise.resolve(answer(envelope.command, connection)).then((outcome) => {
        if (!outcome) return
        setTimeout(
          () =>
            send({
              protocolVersion: PROTOCOL_VERSION,
              kind: 'reply',
              id,
              outcome: 'result' in outcome ? { status: 'ok', ...outcome } : { status: 'error', ...outcome }
            }),
          40 + Math.floor(randomBytes(1)[0] ?? 0) / 4
        )
      })
    } catch {
      end.close(CLOSE_CODES.badFrame)
    }
  })
}

export function installMockDesktop() {
  seed()
  setSocketFactory((url) => {
    const host = url.replace(/^ws:\/\/\[?/, '').replace(/\]?:\d+.*$/, '')
    if (host !== LAN_HOST && host !== TAILSCALE_HOST) return unreachableSocket(400)
    const { device, desktop } = memorySocketPair(host === LAN_HOST ? 120 : 500)
    serve(desktop)
    return device
  })
}

export function mockPairLink(): string {
  const tokenId = randomBytes(16)
  const pairSecret = randomBytes(32)
  pairTokens.set(toBase64Url(tokenId), pairSecret)
  return encodePairLink({
    v: 1,
    n: MOCK_MACHINE,
    a: [LAN_HOST, TAILSCALE_HOST],
    p: PORT,
    k: toBase64Url(desktopKey.publicKey),
    t: toBase64Url(tokenId),
    s: toBase64Url(pairSecret),
    x: Date.now() + 5 * 60 * 1000
  })
}
