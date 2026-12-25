import {
  type ApprovalView,
  CAPABILITY_ARCHIVE,
  CAPABILITY_FILES,
  CAPABILITY_GIT,
  CAPABILITY_INBOX,
  CAPABILITY_NEW_THREAD,
  CAPABILITY_PROMPT_IMAGES,
  CAPABILITY_PULL_REQUESTS,
  CAPABILITY_RUNS_ON,
  CAPABILITY_SCHEDULES,
  CAPABILITY_SERVER_SETTINGS,
  CAPABILITY_TERMINAL,
  CAPABILITY_THREADS,
  CAPABILITY_UNREAD,
  CAPABILITY_USAGE,
  CAPABILITY_WORKTREE,
  CLOSE_CODES,
  type ChatItemView,
  type Command,
  type CommandResult,
  type Envelope,
  type EnvironmentChoice,
  type Event,
  type InboxView,
  MAX_FILE_READ_BYTES,
  PROTOCOL_VERSION,
  type ProtocolError,
  type ProviderLimitsView,
  type ProviderView,
  type ServerSettingsView,
  type SettingChange,
  type SnoozeOption,
  type SubThreadView,
  type TerminalView,
  type ThreadSummary,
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
  MOCK_APPROVALS,
  MOCK_MACHINE,
  MOCK_PROJECTS,
  MOCK_SUBTHREADS,
  STREAM_TEXT,
  mockThreads,
  mockTranscripts
} from '@/dev/mock-data'
import { mockList, mockRead } from '@/dev/mock-files'
import { answerGit } from '@/dev/mock-git'
import { answerPullRequests } from '@/dev/mock-pull-requests'
import { type MockSchedule, mockInbox, mockRunThread, mockSchedules, scheduleView } from '@/dev/mock-schedules'
import { type MockShell, createMockShell } from '@/dev/mock-shell'
import { randomBytes } from '@/lib/random'

const LAN_HOST = '192.168.1.20'
const TAILSCALE_HOST = '100.101.102.103'
const PORT = 47321
const PAIR_APPROVAL_DELAY_MS = 3500

type Answer = { result: CommandResult } | { error: ProtocolError } | null

type Connection = { send: (event: Event) => void; watching: Set<string> }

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
const subThreads = new Map<string, SubThreadView[]>()
const queues = new Map<string, string[]>()
const turns = new Map<string, Turn>()
const terminals = new Map<string, Terminal>()
let schedules: MockSchedule[] = []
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
  schedules = mockSchedules(now)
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
  }
  for (const [id, items] of Object.entries(mockTranscripts())) transcripts.set(id, items)
  for (const [id, list] of Object.entries(MOCK_APPROVALS)) approvals.set(id, list)
  for (const [id, list] of Object.entries(MOCK_SUBTHREADS)) subThreads.set(id, list)
  const shell = createMockShell('mood-code')
  terminals.set('term-1', { terminalId: 'term-1', title: 'Terminal 1', cols: 80, rows: 24, projectId: 'p-mood', shell })
}

const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++counter}`

function broadcast(event: Event, threadId?: string) {
  for (const connection of connections) {
    if (!threadId || connection.watching.has(threadId)) connection.send(event)
  }
  if (event.type === 'threadCreated' || event.type === 'threadUpdated' || event.type === 'threadRemoved') syncInbox()
}

function syncInbox() {
  const next = mockInbox(threads.values())
  if (inbox !== null && JSON.stringify(inbox) === JSON.stringify(next)) return
  inbox = next
  broadcast({ type: 'inboxChanged', inbox: next })
}

function changeSchedule(id: string, change: (schedule: MockSchedule) => MockSchedule) {
  schedules = schedules.map((schedule) => (schedule.id === id ? change(schedule) : schedule))
  broadcast({ type: 'schedulesChanged', schedules: schedules.map(scheduleView) })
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

function endTurn(threadId: string, status: 'done' | 'stopped', preview: string) {
  const turn = turns.get(threadId)
  for (const timer of turn?.timers ?? []) clearTimeout(timer)
  turns.delete(threadId)
  const thread = threads.get(threadId)
  const durationMs = thread?.turnStartedAt ? Date.now() - thread.turnStartedAt : null
  broadcast({ type: 'turnEnded', threadId, status, durationMs, costUsd: 0.04 }, threadId)
  if (thread?.turnSubThreads) {
    const { turnSubThreads: _ended, ...rest } = thread
    threads.set(threadId, rest)
  }
  const queue = queues.get(threadId) ?? []
  const next = queue.shift()
  updateThread(threadId, {
    status: 'idle',
    turnStartedAt: null,
    lastActivityAt: Date.now(),
    queued: queue.length,
    preview
  })
  if (next !== undefined) setTimeout(() => runTurn(threadId, next), 400)
}

function reply(text: string) {
  const lower = text.toLowerCase()
  if (lower.includes('test')) return 'Ran the tests: **41 files, 342 tests, all passing**. Nothing else changed.'
  if (lower.includes('why') || lower.includes('?'))
    return 'Because the store hydrates after the first render, the panels read the defaults once. Hydrating before mount fixes it.'
  return `On it. I read the relevant files and made the change.\n\n- Updated \`src/features/workspace/store.ts\`\n- Added a migration for the old shape\n\nRun \`pnpm check-types\` to confirm.`
}

function runTurn(threadId: string, text: string, imageCount = 0) {
  updateThread(threadId, {
    status: 'running',
    turnStartedAt: Date.now(),
    lastActivityAt: Date.now(),
    preview: text.slice(0, 80)
  })
  append(threadId, { kind: 'user', id: nextId('user'), text, imageCount })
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
  stream(threadId, assistantId, answer, 1600, () => endTurn(threadId, 'done', answer.slice(0, 90)))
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
    }
  ],
  toggles: MOCK_TOGGLES.map((key) => ({ key, value: key !== 'commitEditFirst' && key !== 'autoSettle' }))
}

function changeSetting(change: SettingChange): ServerSettingsView | null {
  switch (change.setting) {
    case 'access':
      return { ...serverSettings, access: change.access }
    case 'defaultModel':
      return { ...serverSettings, defaultModel: change.pick ?? null }
    case 'toggle':
      if (!MOCK_TOGGLES.includes(change.key)) return null
      return {
        ...serverSettings,
        toggles: serverSettings.toggles.map((toggle) =>
          toggle.key === change.key ? { ...toggle, value: change.value } : toggle
        )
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

function answer(command: Command, connection: Connection): Answer {
  switch (command.type) {
    case 'hello':
      return null
    case 'ping':
      return { result: { type: 'ping', serverTime: Date.now() } }
    case 'listProjects':
      return { result: { type: 'listProjects', projects: MOCK_PROJECTS } }
    case 'listThreads': {
      const list = [...threads.values()].filter(
        (thread) =>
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
      const end = command.before ? items.findIndex((item) => item.id === command.before) : items.length
      if (end === -1) return { error: { code: 'staleCursor', message: 'cursor not found', retryable: false } }
      const start = Math.max(0, end - limit)
      return { result: { type: 'getTranscript', items: items.slice(start, end), hasMore: start > 0, epoch: 'mock-1' } }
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
      if (thread.status === 'running' || thread.status === 'waitingApproval') {
        const queue = queues.get(thread.id) ?? []
        queue.push(command.text)
        queues.set(thread.id, queue)
        updateThread(thread.id, { queued: queue.length })
        return { result: { type: 'sendPrompt', disposition: 'queued' } }
      }
      setTimeout(() => runTurn(thread.id, command.text, command.images?.length ?? 0))
      return { result: { type: 'sendPrompt', disposition: 'sent' } }
    }
    case 'newThreadOptions': {
      const project = MOCK_PROJECTS.find((candidate) => candidate.id === command.projectId)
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
      const project = MOCK_PROJECTS.find((candidate) => candidate.id === command.projectId)
      if (command.projectId !== undefined && !project) return notFound(`project ${command.projectId}`)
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
        preview: command.text.slice(0, 80)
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
          output:
            'Your keypair was generated successfully\nPrivate: ~/.tauri/mood-code.key (keep it secret)\nPublic: dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk=',
          outputTruncated: false,
          isError: false
        })
      )
      const assistantId = nextId('assistant')
      later(threadId, 1800, () => append(threadId, { kind: 'assistant', id: assistantId, text: '' }))
      const text =
        'Generated the new key. Next, replace `TAURI_SIGNING_PRIVATE_KEY` in the GitHub secrets with the contents of `~/.tauri/mood-code.key`, and the public key in `tauri.conf.json` is already updated.'
      stream(threadId, assistantId, text, 1900, () => endTurn(threadId, 'done', 'Generated the new signing key.'))
      return { result: { type: 'answerApproval' } }
    }
    case 'answerQuestion':
      return { error: { code: 'notFound', message: 'The mock desktop asks no questions.', retryable: false } }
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
      if (!next) return { error: { code: 'badRequest', message: 'not allowed', retryable: false } }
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
      return { result: { type: 'getInbox', inbox: inbox ?? mockInbox(threads.values()) } }
    case 'listSchedules':
      return { result: { type: 'listSchedules', schedules: schedules.map(scheduleView) } }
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
      const project = MOCK_PROJECTS.find((candidate) => candidate.id === command.projectId)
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
    case 'editQueued':
    case 'forkThread':
    case 'getChangePatch':
    case 'getChanges':
    case 'getSuggestedPrompts':
    case 'getThreadChoice':
    case 'listComposerCommands':
    case 'listQueued':
    case 'moveQueued':
    case 'pinThread':
    case 'readComposerCommand':
    case 'removeQueued':
    case 'renameThread':
    case 'rewindThread':
    case 'searchFiles':
    case 'sendQueuedNow':
    case 'sendReviewNotes':
    case 'setThreadChoice':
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
  const connection: Connection = {
    send: (event) => send({ protocolVersion: PROTOCOL_VERSION, kind: 'event', event }),
    watching: new Set()
  }
  end.onClose(() => {
    closed = true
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
                CAPABILITY_SCHEDULES
              ],
              desktopReady: true,
              serverTime: Date.now()
            }
          }
        })
        return
      }
      const outcome = answer(envelope.command, connection)
      if (!outcome) return
      const id = envelope.id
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
