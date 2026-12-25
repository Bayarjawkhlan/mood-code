import { t } from '@lingui/core/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'
import type {
  ChatItemView,
  Command,
  ComposerTarget,
  Event,
  InboxView,
  Outcome,
  ProjectView,
  ServerSettingsView,
  SubThreadView,
  ThreadStatus,
  ThreadSummary
} from '@mood-code/protocol'
import { DEFAULT_TRANSCRIPT_LIMIT, MAX_TRANSCRIPT_LIMIT } from '@mood-code/protocol'
import { isOnBotPage, isUnlisted } from '@/features/bots/chats'
import { computeBlocker } from '@/features/environments/compute'
import { parseRemoteKey, remoteKey } from '@/features/environments/mirror'
import { useEnvironments } from '@/features/environments/store'
import {
  fetchRemoteThread,
  isRemoteThread,
  relayToEnvironment,
  relayedTerminalCount,
  releaseRemoteThread,
  retainRemoteThread,
  trackRelayedTerminal
} from '@/features/environments/utils'
import { soulFolder } from '@/features/memory/tree'
import { signInInTerminal, signOutInTerminal, useProviders } from '@/features/models/store'
import { pickerModels, providerLabel } from '@/features/models/utils'
import { childrenOf } from '@/features/orchestration/views'
import { latestPullRequest } from '@/features/pull-requests/utils'
import { useSchedules } from '@/features/schedules/store'
import { answerSearchCall } from '@/features/search/remote-calls'
import { useSettings } from '@/features/settings/store'
import { commitInstanceOf, defaultChoiceOf } from '@/features/settings/utils'
import { onGuess, suggestedPrompts } from '@/features/suggested-prompts/utils'
import { closePtyTerminal, isPtyOpen, openPhoneTerminal, phoneTerminals } from '@/features/terminal/utils'
import { actionsOf, promptActions } from '@/features/threads/actions'
import { SIDE_QUESTION_COMMAND } from '@/features/threads/constants'
import { questionsSummary } from '@/features/threads/questions'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { workFolds } from '@/features/threads/tool-runs'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import {
  answerApproval,
  answerQuestion,
  changeRunsOn,
  isRunning,
  projectThreadChoice,
  startThread,
  stopTurn,
  submitPrompt,
  threadChoice,
  toComposerImages
} from '@/features/threads/utils'
import { isHiddenThread } from '@/features/workspace/order'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Project, SubThread, Thread, UserItem } from '@/features/workspace/types'
import {
  lastActivityAt,
  listOrderAt,
  projectColor,
  projectShortName,
  runningSubagents,
  setThreadArchived,
  setThreadUnread,
  settleThread,
  snoozeChoiceUntil,
  snoozeChoices,
  snoozeThread
} from '@/features/workspace/utils'
import { startsInWorktree } from '@/features/worktrees/migrate'
import { compactAge } from '@/lib/dates'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type {
  MemoryChange,
  RemoteBridgeMessage,
  RemoteConfigPatch,
  RemoteDevice,
  RemoteDeviceKind,
  RemotePeer,
  RemoteServerState,
  RemoteStatus
} from '@/lib/ipc'
import { sliceWhole } from '@/lib/utils'
import { botThreadRefusal, toPromptRequestView, toThreadBotView } from './bot-views'
import { botEvents, handleBotCommand, onBotStores, owesHomeCheck, startBotEvents, stopBotEvents } from './bots'
import { handleChangesCommand } from './changes'
import { handleChoiceCommand, loadCatalogs } from './choice'
import { toThreadChoice } from './choice-views'
import { byteLength, clipBytes } from './clip'
import { handleComposerCommand, newThreadPromptRefusal, threadPromptRefusal } from './composer'
import { plainSlash, refusedSlash, slashName, toQueueViews } from './composer-views'
import {
  LIMITS_WAIT_MS,
  MAX_PHONE_TERMINALS,
  MAX_SNOOZE_MS,
  MESSAGE_TEXT_MAX_BYTES,
  PEER_LABELS,
  PREVIEW_MAX_CHARS,
  PUBLISH_INTERVAL_MS,
  RUNNING_SUMMARY_INTERVAL_MS,
  SNOOZE_RECHECK_TICKS,
  TAILSCALE_URL,
  THINKING_TEXT_MAX_BYTES,
  TOOL_DETAIL_MAX_BYTES,
  TOOL_OUTPUT_MAX_BYTES,
  TRANSCRIPT_PAGE_MAX_BYTES
} from './constants'
import { desktopInput, handleDesktopCommand, isLocal } from './desktop'
import { baselineWatched, diffDesktop } from './desktop-sync'
import { handleGitCommand } from './git'
import { handleIssueCommand } from './issues'
import { jobEvents, onJobStores, owesJobCheck, startJobEvents, stopJobEvents } from './job-board'
import { handleJobCommand } from './jobs'
import { errorText, failure, liveThread, noProject, noThread, ok, projectOf } from './lookup'
import { choiceFromPick, providerViews, toModelPick, validImages } from './new-thread'
import { actOnPullRequest, getPullRequest, listPullRequests, localPullRequestRepos } from './pull-requests'
import { sendReviewNotes } from './review-notes'
import { currentInbox, handleScheduleCommand, scheduleViews } from './schedules'
import { accountCommand, limitsViews, serverSettingsView, settingsPatch, usageView } from './settings'
import { useRemote } from './store'
import { handleThreadAction } from './thread-actions'
import { toApprovalView, toQuestionView, turnSubThreads } from './thread-views'
import type {
  DesktopPublished,
  PublishInput,
  PublishResult,
  Published,
  PublishedTranscript,
  TranscriptKey
} from './types'

const NO_APPROVALS: ReadonlyArray<PendingApproval> = []
const NO_QUESTIONS: ReadonlyArray<PendingQuestion> = []

type Pending = { approvals: ReadonlyArray<PendingApproval>; questions: ReadonlyArray<PendingQuestion> }

// A question waits on the user like an approval does; `pendingQuestions` tells the phone which one it is.
const threadStatus = (thread: Thread, waiting: number, now: number): ThreadStatus => {
  if (waiting > 0) return 'waitingApproval'
  if (thread.turnStartedAt !== null) return 'running'
  if (thread.settledAt !== null) return 'settled'
  if (thread.snoozedUntil !== null && thread.snoozedUntil > now) return 'snoozed'
  return 'idle'
}

const previewOf = (items: ReadonlyArray<ChatItem>) => {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item?.kind !== 'assistant' && item?.kind !== 'user') continue
    const text = item.text.replace(/\s+/g, ' ').trim()
    if (text.length === 0) continue
    return text.length > PREVIEW_MAX_CHARS ? `${sliceWhole(text, PREVIEW_MAX_CHARS - 1)}…` : text
  }
  return ''
}

// Only a pull request gh has described, so the phone never shows a state it made up.
const pullRequestOf = (thread: Thread): Pick<ThreadSummary, 'pullRequest'> => {
  const linked = useSettings.getState().scmProviders.includes('github') ? latestPullRequest(thread) : null
  return linked?.state ? { pullRequest: { repo: linked.repo, number: linked.number, state: linked.state } } : {}
}

const environmentNameOf = (environmentId: string | undefined) =>
  environmentId === undefined
    ? {}
    : {
        environmentName:
          useEnvironments.getState().environments.find((environment) => environment.id === environmentId)?.name ??
          environmentId
      }

const runsOnOf = (thread: Thread): Pick<ThreadSummary, 'runsOn'> => {
  if (thread.runsOn === undefined || thread.environmentId !== undefined) return {}
  const environment = useEnvironments.getState().environments.find((candidate) => candidate.id === thread.runsOn)
  return { runsOn: { environmentId: thread.runsOn, name: environment?.name ?? thread.runsOn } }
}

const environmentChoices = () => [
  { environmentId: null, name: useRemote.getState().status?.machineName ?? '', connected: true, canRun: true },
  ...useEnvironments.getState().environments.map((environment) => ({
    environmentId: environment.id,
    name: environment.name,
    connected: environment.status.state === 'connected',
    canRun: environment.status.state === 'connected' && environment.via === 'ssh'
  }))
]

const turnSubThreadsOf = (thread: Thread): Pick<ThreadSummary, 'turnSubThreads'> => {
  const children = thread.turnStartedAt === null ? [] : childrenOf(useWorkspace.getState().threads, thread.id)
  const counts = turnSubThreads(thread, children)
  return counts ? { turnSubThreads: counts } : {}
}

const botOf = (thread: Thread): Pick<ThreadSummary, 'bot'> => {
  const bot = toThreadBotView(thread)
  return bot ? { bot } : {}
}

const toThreadSummary = (thread: Thread, { approvals, questions }: Pending, now: number): ThreadSummary => ({
  id: thread.id,
  projectId: thread.projectId,
  title: thread.title,
  agent: thread.agent,
  status: threadStatus(thread, approvals.length + questions.length, now),
  turnStartedAt: thread.turnStartedAt,
  lastActivityAt: lastActivityAt(thread),
  unread: thread.unread,
  pinned: thread.pinnedAt !== null,
  snoozedUntil: thread.snoozedUntil,
  settledAt: thread.settledAt,
  pendingApprovals: approvals.length,
  ...(questions.length > 0 && { pendingQuestions: questions.length }),
  queued: thread.queue.length,
  subThreadsRunning: runningSubagents(thread),
  ...turnSubThreadsOf(thread),
  limit: thread.limit ? { resetsAt: thread.limit.resetsAt } : null,
  ...pullRequestOf(thread),
  preview: previewOf(thread.items),
  ...environmentNameOf(thread.environmentId),
  ...runsOnOf(thread),
  ...(thread.schedule?.role === 'run' && { scheduleId: thread.schedule.scheduleId }),
  actions: actionsOf(thread),
  ...botOf(thread)
})

const toProjectView = (project: Project): ProjectView => ({
  id: project.id,
  name: project.name,
  path: project.remotePath ?? project.path,
  shortName: projectShortName(project),
  color: projectColor(project).id,
  pinned: project.pinned,
  archived: project.archived === true,
  ...environmentNameOf(project.environmentId)
})

const toSubThreadView = (sub: SubThread): SubThreadView => ({
  id: sub.id,
  kind: sub.kind,
  title: sub.title,
  description: sub.description,
  status: sub.status,
  createdAt: sub.createdAt,
  endedAt: sub.endedAt ?? null
})

const MEMORY_VERBS = { added: 'Saved', updated: 'Updated', removed: 'Removed' } as const

const memorySummary = ({ kind, path, label }: MemoryChange) => {
  const project = soulFolder(path)
  return `${MEMORY_VERBS[kind]} ${project === null ? '' : `${project}’s soul: `}${label}`
}

type WorkFolds = ReturnType<typeof workFolds>

const turnChangesOf = ({ fileSnapshot, changes }: UserItem) =>
  changes && fileSnapshot.kind === 'turn' ? { turnChanges: { turn: fileSnapshot.turn, ...changes } } : {}

const promptActionsOf = (item: UserItem) => {
  const actions = promptActions(item)
  return Object.values(actions).some(Boolean) ? { actions } : {}
}

const toChatItemView = (item: ChatItem, subThreads: ReadonlyArray<SubThread>, folds: WorkFolds): ChatItemView => {
  switch (item.kind) {
    case 'user': {
      const { text, truncated } = clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES)
      const imageCount = item.images.length
      const workFold = folds.get(item.id)
      return {
        kind: 'user',
        id: item.id,
        text,
        imageCount,
        ...(truncated && { textTruncated: true }),
        ...(workFold && { workFold }),
        ...turnChangesOf(item),
        ...promptActionsOf(item),
        ...(item.request && { request: toPromptRequestView(item.request) })
      }
    }
    case 'assistant': {
      const { text, truncated } = clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES)
      return { kind: 'assistant', id: item.id, text, ...(truncated && { textTruncated: true }) }
    }
    case 'tool': {
      const output = item.output === null ? null : clipBytes(item.output, TOOL_OUTPUT_MAX_BYTES)
      return {
        kind: 'tool',
        id: item.id,
        name: item.name,
        detail: clipBytes(item.detail, TOOL_DETAIL_MAX_BYTES).text,
        output: output?.text ?? null,
        outputTruncated: output?.truncated ?? false,
        isError: item.isError,
        ...(item.added !== undefined && { added: item.added }),
        ...(item.removed !== undefined && { removed: item.removed })
      }
    }
    case 'thinking': {
      const { text, truncated } = clipBytes(item.text, THINKING_TEXT_MAX_BYTES)
      return { kind: 'thinking', id: item.id, text, ...(truncated && { textTruncated: true }) }
    }
    case 'subThread': {
      const sub = subThreads.find((candidate) => candidate.id === item.subThreadId)
      return {
        kind: 'subThread',
        id: item.id,
        subThreadId: item.subThreadId,
        subKind: sub?.kind ?? 'subagent',
        title: sub?.title ?? 'Sub-thread',
        status: sub?.status ?? 'stopped'
      }
    }
    case 'notice':
      return { kind: 'notice', id: item.id, text: clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES).text, tone: item.tone }
    case 'questions': {
      const text = questionsSummary(item.questions, item.answers)
      return { kind: 'notice', id: item.id, text: clipBytes(text, MESSAGE_TEXT_MAX_BYTES).text, tone: 'info' }
    }
    case 'memory':
      return {
        kind: 'memory',
        id: item.id,
        summary: memorySummary(item.change),
        undone: item.undone
      }
    case 'handoff': {
      const { target } = item
      const text =
        item.sendAt === null
          ? `Hand-off to ${target} is waiting to be sent from the desktop.`
          : `Hand-off to ${target} sends on its own in a moment.`
      return { kind: 'notice', id: item.id, text, tone: 'info' }
    }
    case 'threadQuestion': {
      const { title, question, answer } = item
      const text = `${title} asks: ${question}${answer ? `\nAnswer: ${answer.text}` : ''}`
      return { kind: 'notice', id: item.id, text: clipBytes(text, MESSAGE_TEXT_MAX_BYTES).text, tone: 'info' }
    }
    case 'threadHandoff': {
      const { title, status } = item
      const text = {
        asking: `Hand-off to ${title} waits for your answer on the desktop.`,
        sent: `Handed off to ${title}.`,
        declined: `Hand-off to ${title} was declined.`
      }[status]
      return { kind: 'notice', id: item.id, text, tone: 'info' }
    }
    case 'automationProposal': {
      const { sentence, status } = item
      const text = {
        asking: `Waits for your answer on the desktop: ${sentence}`,
        allowed: `Allowed: ${sentence}`,
        declined: `Declined: ${sentence}`,
        expired: `Not answered in time: ${sentence}`
      }[status]
      return { kind: 'notice', id: item.id, text: clipBytes(text, MESSAGE_TEXT_MAX_BYTES).text, tone: 'info' }
    }
    case 'threadResult': {
      const { text, truncated } = clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES)
      return { kind: 'assistant', id: item.id, text, ...(truncated && { textTruncated: true }) }
    }
  }
}

type TranscriptPage = { ok: true; items: Array<ChatItemView>; hasMore: boolean } | { ok: false; reason: 'staleCursor' }

// Oldest first; `before` is an item id, and the page stops early once it would pass the byte budget.
const transcriptPage = (
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>,
  before: string | null,
  limit: number | null
): TranscriptPage => {
  const end = before === null ? items.length : items.findIndex((item) => item.id === before)
  if (end < 0) return { ok: false, reason: 'staleCursor' }
  const wanted = Math.min(Math.max(limit ?? DEFAULT_TRANSCRIPT_LIMIT, 1), MAX_TRANSCRIPT_LIMIT)
  const page: Array<ChatItemView> = []
  let bytes = 0
  let start = end
  const folds = workFolds(items)
  while (start > 0 && page.length < wanted) {
    const item = items[start - 1]
    if (!item) break
    const view = toChatItemView(item, subThreads, folds)
    const size = byteLength(JSON.stringify(view))
    if (page.length > 0 && bytes + size > TRANSCRIPT_PAGE_MAX_BYTES) break
    bytes += size
    page.push(view)
    start--
  }
  return { ok: true, items: page.reverse(), hasMore: start > 0 }
}

const transcriptKey = (threadId: string, subThreadId: string | null): TranscriptKey =>
  subThreadId === null ? threadId : `${threadId}/${subThreadId}`

const emptyPublished = (): Published => ({
  threads: new Map(),
  approvals: new Map(),
  questions: new Map(),
  transcripts: new Map(),
  kinds: null,
  unlisted: new Set()
})

const sameView = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const streamingOnly = (sent: ThreadSummary, summary: ThreadSummary, sinceSent: number) =>
  summary.status === 'running' &&
  sinceSent < RUNNING_SUMMARY_INTERVAL_MS &&
  sameView({ ...sent, lastActivityAt: 0, preview: '' }, { ...summary, lastActivityAt: 0, preview: '' })

const transcriptEvents = (
  threadId: string,
  subThreadId: string | null,
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>,
  previous: PublishedTranscript,
  nextEpoch: (key: TranscriptKey) => string
): { events: Array<Event>; next: PublishedTranscript } => {
  const location = subThreadId === null ? { threadId } : { threadId, subThreadId }
  const rewound =
    items.length < previous.items.length || previous.items.some((item, index) => items[index]?.id !== item.id)
  const folds = workFolds(items)
  if (rewound) {
    const views = items.map((item) => toChatItemView(item, subThreads, folds))
    return {
      events: [{ type: 'transcriptReset', ...location, epoch: nextEpoch(transcriptKey(threadId, subThreadId)) }],
      next: { items, views, subThreads }
    }
  }
  const events: Array<Event> = []
  const views = [...previous.views]
  const subThreadsChanged = subThreads !== previous.subThreads
  items.forEach((item, index) => {
    const before = previous.items[index]
    const beforeView = previous.views[index]
    if (before === item && !(subThreadsChanged && item.kind === 'subThread') && item.kind !== 'user') return
    const view = toChatItemView(item, subThreads, folds)
    views[index] = view
    if (!before || !beforeView) {
      events.push({ type: 'chatItemAppended', ...location, item: view })
      return
    }
    if (sameView(view, beforeView)) return
    if (view.kind === 'assistant' && beforeView.kind === 'assistant' && view.text.startsWith(beforeView.text)) {
      events.push({
        type: 'chatItemStreaming',
        ...location,
        itemId: view.id,
        append: view.text.slice(beforeView.text.length)
      })
      return
    }
    events.push({ type: 'chatItemUpdated', ...location, item: view })
  })
  return { events, next: { items, views, subThreads } }
}

const baselineTranscript = (
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>
): PublishedTranscript => {
  const folds = workFolds(items)
  return { items, views: items.map((item) => toChatItemView(item, subThreads, folds)), subThreads }
}

const approvalEvents = (
  threadId: string,
  previous: ReadonlyArray<PendingApproval>,
  current: ReadonlyArray<PendingApproval>
): Array<Event> => {
  if (previous === current) return []
  const had = new Set(previous.map((approval) => approval.requestId))
  const has = new Set(current.map((approval) => approval.requestId))
  return [
    ...current
      .filter((approval) => !had.has(approval.requestId))
      .map((approval): Event => ({ type: 'permissionRequested', threadId, approval: toApprovalView(approval) })),
    ...previous
      .filter((approval) => !has.has(approval.requestId))
      .map((approval): Event => ({ type: 'permissionResolved', threadId, requestId: approval.requestId }))
  ]
}

const questionEvents = (
  threadId: string,
  previous: ReadonlyArray<PendingQuestion>,
  current: ReadonlyArray<PendingQuestion>
): Array<Event> => {
  if (previous === current) return []
  const had = new Set(previous.map((question) => question.requestId))
  const has = new Set(current.map((question) => question.requestId))
  return [
    ...current
      .filter((question) => !had.has(question.requestId))
      .map((question): Event => ({ type: 'questionRequested', threadId, question: toQuestionView(question) })),
    ...previous
      .filter((question) => !has.has(question.requestId))
      .map((question): Event => ({ type: 'questionResolved', threadId, requestId: question.requestId }))
  ]
}

const threadDetailEvents = (threadId: string, before: Thread, thread: Thread): Array<Event> => {
  const events: Array<Event> = []
  if (before.queue !== thread.queue) {
    const queue = toQueueViews(thread.queue)
    if (!sameView(toQueueViews(before.queue), queue)) events.push({ type: 'queueChanged', threadId, queue })
  }
  if (before.choice !== thread.choice) {
    const choice = toThreadChoice(threadChoice(thread))
    if (!sameView(toThreadChoice(threadChoice(before)), choice)) {
      events.push({ type: 'threadChoiceChanged', threadId, choice })
    }
  }
  return events
}

// Threads are compared by identity, so only threads that changed since the last tick are projected again.
const diffPublished = (
  previous: Published,
  input: PublishInput,
  nextEpoch: (key: TranscriptKey) => string
): PublishResult => {
  const { threads, approvals, questions, kinds, watched, now } = input
  const events: Array<Event> = []
  const listEvents: Array<Event> = []
  const endedEvents: Array<Event> = []
  const forWatchers: PublishResult['forWatchers'] = []
  const next: Published = { ...emptyPublished(), kinds }

  // A sub-thread starting or ending changes its parent's phone pill, so the parent is sent again.
  const parentsOfChanged = new Set(
    threads.flatMap((thread) =>
      thread.parent && thread.archivedAt === null && previous.threads.get(thread.id)?.thread !== thread
        ? [thread.parent.threadId]
        : []
    )
  )
  for (const thread of threads) {
    if (thread.archivedAt !== null || isHiddenThread(thread)) continue
    const pending = approvals[thread.id] ?? NO_APPROVALS
    const asked = questions[thread.id] ?? NO_QUESTIONS
    const before = previous.threads.get(thread.id)
    const wasUnlisted = previous.unlisted.has(thread.id)
    // An older phone would list a look or an empty chat, so only a phone that opened one hears about it.
    const isHeldBack = isUnlisted(thread)
    if (isHeldBack) {
      next.unlisted.add(thread.id)
      if (!watched.has(thread.id)) {
        // Every phone still shows a chat that was rewound to nothing, so all of them get its last change.
        if (before && !wasUnlisted) {
          const summary = toThreadSummary(thread, { approvals: pending, questions: asked }, now)
          listEvents.push({ type: 'threadUpdated', thread: summary })
        }
        continue
      }
    }
    const isNewToAll = !before || (wasUnlisted && !isHeldBack)
    const tell = (list: Array<Event>, ...told: Array<Event>) => {
      if (isHeldBack && (wasUnlisted || !before)) {
        forWatchers.push(...told.map((event) => ({ threadId: thread.id, event })))
      } else list.push(...told)
    }
    const beforeApprovals = (isNewToAll ? undefined : previous.approvals.get(thread.id)) ?? NO_APPROVALS
    const beforeQuestions = (isNewToAll ? undefined : previous.questions.get(thread.id)) ?? NO_QUESTIONS
    const snoozeEnded =
      before?.summary.status === 'snoozed' && thread.snoozedUntil !== null && thread.snoozedUntil <= now
    const unchanged =
      before?.thread === thread &&
      previous.kinds === kinds &&
      beforeApprovals === pending &&
      beforeQuestions === asked &&
      !parentsOfChanged.has(thread.id)
    if (before && unchanged && !snoozeEnded) {
      next.threads.set(thread.id, before)
    } else {
      const summary = toThreadSummary(thread, { approvals: pending, questions: asked }, now)
      if (isNewToAll) {
        next.threads.set(thread.id, { thread, summary, sentAt: now })
        tell(listEvents, { type: 'threadCreated', thread: summary })
      } else if (sameView(before.summary, summary) || streamingOnly(before.summary, summary, now - before.sentAt)) {
        next.threads.set(thread.id, { ...before, thread })
      } else {
        next.threads.set(thread.id, { thread, summary, sentAt: now })
        tell(listEvents, { type: 'threadUpdated', thread: summary })
      }
      if (before && before.thread.turnStartedAt !== null && thread.turnStartedAt === null) {
        tell(endedEvents, {
          type: 'turnEnded',
          threadId: thread.id,
          status: thread.lastTurnStatus ?? 'done',
          durationMs: thread.lastTurnDurationMs
        })
      }
    }
    if (pending.length > 0 || beforeApprovals.length > 0) {
      tell(events, ...approvalEvents(thread.id, beforeApprovals, pending))
      if (pending.length > 0) next.approvals.set(thread.id, pending)
    }
    if (asked.length > 0 || beforeQuestions.length > 0) {
      tell(events, ...questionEvents(thread.id, beforeQuestions, asked))
      if (asked.length > 0) next.questions.set(thread.id, asked)
    }
    if (!watched.has(thread.id)) continue
    if (before && before.thread !== thread) events.push(...threadDetailEvents(thread.id, before.thread, thread))
    const sources: Array<{ subThreadId: string | null; items: ReadonlyArray<ChatItem> }> = [
      { subThreadId: null, items: thread.items },
      ...thread.subThreads.map((sub) => ({ subThreadId: sub.id, items: sub.items }))
    ]
    for (const source of sources) {
      const key = transcriptKey(thread.id, source.subThreadId)
      const published = previous.transcripts.get(key)
      if (!published) {
        next.transcripts.set(key, baselineTranscript(source.items, thread.subThreads))
        continue
      }
      if (published.items === source.items && published.subThreads === thread.subThreads) {
        next.transcripts.set(key, published)
        continue
      }
      const diff = transcriptEvents(
        thread.id,
        source.subThreadId,
        source.items,
        thread.subThreads,
        published,
        nextEpoch
      )
      events.push(...diff.events)
      next.transcripts.set(key, diff.next)
    }
  }
  for (const id of new Set([...previous.threads.keys(), ...previous.unlisted])) {
    if (!next.threads.has(id) && !next.unlisted.has(id)) listEvents.push({ type: 'threadRemoved', threadId: id })
  }
  return { events: [...events, ...listEvents, ...endedEvents], forWatchers, next }
}

const remoteProjectOf = (projectId: string) =>
  useWorkspace.getState().projects.find((candidate) => candidate.id === projectId && !isLocal(candidate))

const pendingOf = (threadId: string) => useApprovals.getState().byThread[threadId] ?? NO_APPROVALS

const questionsOf = (threadId: string) => useQuestions.getState().byThread[threadId] ?? NO_QUESTIONS

const bootId = crypto.randomUUID().slice(0, 8)
const epochs = new Map<TranscriptKey, number>()

const epochOf = (key: TranscriptKey) => `${bootId}:${epochs.get(key) ?? 0}`

const nextEpoch = (key: TranscriptKey) => {
  epochs.set(key, (epochs.get(key) ?? 0) + 1)
  return epochOf(key)
}

const listThreads = (keep: (thread: Thread) => boolean, statuses: ReadonlyArray<ThreadStatus> | null = null) => {
  const now = Date.now()
  return useWorkspace
    .getState()
    .threads.filter((thread) => thread.archivedAt === null && !isHiddenThread(thread) && keep(thread))
    .sort((a, b) => Number(b.pinnedAt !== null) - Number(a.pinnedAt !== null) || listOrderAt(b) - listOrderAt(a))
    .map((thread) =>
      toThreadSummary(thread, { approvals: pendingOf(thread.id), questions: questionsOf(thread.id) }, now)
    )
    .filter((summary) => statuses === null || statuses.includes(summary.status))
}

// Only this computer's archived threads: environments keep their own archive.
const listArchivedThreads = () => {
  const now = Date.now()
  return useWorkspace
    .getState()
    .threads.filter((thread) => thread.archivedAt !== null && !isRemoteThread(thread.id))
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
    .map((thread) =>
      toThreadSummary(thread, { approvals: pendingOf(thread.id), questions: questionsOf(thread.id) }, now)
    )
}

const decisionOf = (decision: 'once' | 'thread' | 'deny') => (decision === 'thread' ? 'session' : decision)

const phoneTerminalIds = new Map<string, Set<number>>()
const opening = new Map<string, number>()

const openTerminalCount = (deviceId: string) => {
  const ids = [...(phoneTerminalIds.get(deviceId) ?? [])].filter(isPtyOpen)
  phoneTerminalIds.set(deviceId, new Set(ids))
  return ids.length + relayedTerminalCount(deviceId) + (opening.get(deviceId) ?? 0)
}

const openTerminalFor = async (deviceId: string, cwd: string, cwdKey: string, cols: number, rows: number) => {
  opening.set(deviceId, (opening.get(deviceId) ?? 0) + 1)
  try {
    const ptyId = await openPhoneTerminal(cwd, cwdKey, cols, rows)
    if (ptyId !== null) phoneTerminalIds.set(deviceId, new Set([...(phoneTerminalIds.get(deviceId) ?? []), ptyId]))
    return ptyId
  } finally {
    opening.set(deviceId, (opening.get(deviceId) ?? 1) - 1)
  }
}

const remoteThreadKey = (threadId: string) => {
  const thread = liveThread(threadId)
  return thread?.environmentId === undefined ? null : parseRemoteKey(thread.id)
}

const remoteProjectKey = (projectId: string) => {
  const project = remoteProjectOf(projectId)
  return project ? parseRemoteKey(project.id) : null
}

const currentServerSettings = () => {
  const { instances, statuses } = useProviders.getState()
  const settings = useSettings.getState()
  const defaultInstance = commitInstanceOf(settings.defaultAgent, settings.defaultInstance, instances)
  return serverSettingsView({ settings, defaultInstance, instances, statuses })
}

const refreshLimits = async () => {
  const { instances, refreshUsage } = useProviders.getState()
  await Promise.race([
    Promise.all(instances.filter((instance) => instance.enabled).map((instance) => refreshUsage(instance.id))),
    new Promise((resolve) => setTimeout(resolve, LIMITS_WAIT_MS))
  ])
}

const remoteTarget = (target: ComposerTarget): { environmentId: string; target: ComposerTarget } | null => {
  if (target.type === 'thread') {
    const key = remoteThreadKey(target.threadId)
    return key && { environmentId: key.environmentId, target: { type: 'thread', threadId: key.id } }
  }
  const key = target.projectId === undefined ? null : remoteProjectKey(target.projectId)
  return key && { environmentId: key.environmentId, target: { ...target, projectId: key.id } }
}

// The phone gets this Mac's relay ids for the other machine's terminals, so its later input comes back here.
const relayTerminals = async (environmentId: string, terminalIds: Array<string>) => {
  const ids = await ipc.remoteTerminalRelay(environmentId, terminalIds)
  return ids.map((id) => (id === null ? null : String(id)))
}

const relayTerminalOpen = async (deviceId: string, environmentId: string, command: Command) => {
  if (openTerminalCount(deviceId) >= MAX_PHONE_TERMINALS) {
    return failure('rateLimited', `A phone can keep at most ${MAX_PHONE_TERMINALS} terminals open. Close one first.`)
  }
  const outcome = await relayToEnvironment(environmentId, command)
  if (outcome.status !== 'ok' || outcome.result.type !== 'terminalOpen') return outcome
  const [relayed] = await relayTerminals(environmentId, [outcome.result.terminalId])
  if (relayed === null || relayed === undefined) {
    void relayToEnvironment(environmentId, { type: 'terminalClose', terminalId: outcome.result.terminalId })
    return failure('rateLimited', 'Too many terminals are open on other computers. Close one first.')
  }
  trackRelayedTerminal(environmentId, outcome.result.terminalId, deviceId)
  return ok({ type: 'terminalOpen', terminalId: relayed })
}

const withPlainSlash = (command: Command): Command => {
  switch (command.type) {
    case 'sendPrompt':
    case 'startThread':
    case 'editQueued':
      return { ...command, text: plainSlash(command.text) }
    default:
      return command
  }
}

// An environment on an older version does not refuse these itself.
const relayRefusal = (command: Command) => {
  switch (command.type) {
    case 'sendPrompt':
    case 'startThread':
    case 'editQueued': {
      const message = refusedSlash(command.text)
      return message === null ? null : failure('badRequest', message)
    }
    default:
      return null
  }
}

// A phone's command on another environment's thread or project goes there with that machine's own ids.
const relayCommand = async (command: Command, deviceId: string): Promise<Outcome | null> => {
  switch (command.type) {
    case 'sendPrompt':
    case 'interrupt':
    case 'answerApproval':
    case 'answerQuestion':
    case 'snooze':
    case 'settle':
    case 'archive':
    case 'markUnread':
    case 'listQueued':
    case 'editQueued':
    case 'removeQueued':
    case 'moveQueued':
    case 'sendQueuedNow':
    case 'getThreadChoice':
    case 'setThreadChoice':
    case 'getChanges':
    case 'getChangePatch':
    case 'sendReviewNotes':
    case 'renameThread':
    case 'pinThread':
    case 'rewindThread': {
      const key = remoteThreadKey(command.threadId)
      if (!key) return null
      return relayRefusal(command) ?? relayToEnvironment(key.environmentId, { ...command, threadId: key.id })
    }
    case 'forkThread': {
      const key = remoteThreadKey(command.threadId)
      if (!key) return null
      const outcome = await relayToEnvironment(key.environmentId, { ...command, threadId: key.id })
      if (outcome.status !== 'ok' || outcome.result.type !== 'forkThread') return outcome
      const threadId = remoteKey(key.environmentId, outcome.result.threadId)
      await fetchRemoteThread(threadId)
      return ok({ type: 'forkThread', threadId })
    }
    case 'listComposerCommands':
    case 'readComposerCommand':
    case 'searchFiles': {
      const relayed = remoteTarget(command.target)
      return relayed ? relayToEnvironment(relayed.environmentId, { ...command, target: relayed.target }) : null
    }
    // The desktop offers none on another computer's thread.
    case 'getSuggestedPrompts':
      return remoteThreadKey(command.threadId) ? ok({ type: 'getSuggestedPrompts', prompts: [] }) : null
    case 'newThreadOptions': {
      const key = command.projectId === undefined ? null : remoteProjectKey(command.projectId)
      return key ? relayToEnvironment(key.environmentId, { ...command, projectId: key.id }) : null
    }
    case 'startThread': {
      const key = command.projectId === undefined ? null : remoteProjectKey(command.projectId)
      if (!key) return null
      const refusal = relayRefusal(command)
      if (refusal) return refusal
      const outcome = await relayToEnvironment(key.environmentId, { ...command, projectId: key.id })
      if (outcome.status !== 'ok' || outcome.result.type !== 'startThread') return outcome
      const threadId = remoteKey(key.environmentId, outcome.result.threadId)
      await fetchRemoteThread(threadId)
      return ok({ type: 'startThread', threadId })
    }
    case 'fileList':
    case 'fileRead': {
      const key = remoteProjectKey(command.projectId)
      return key ? relayToEnvironment(key.environmentId, { ...command, projectId: key.id }) : null
    }
    case 'terminalList': {
      const key = remoteProjectKey(command.projectId)
      if (!key) return null
      const outcome = await relayToEnvironment(key.environmentId, { ...command, projectId: key.id })
      if (outcome.status !== 'ok' || outcome.result.type !== 'terminalList') return outcome
      const listed = outcome.result.terminals
      const ids = await relayTerminals(
        key.environmentId,
        listed.map((terminal) => terminal.terminalId)
      )
      const terminals = listed.flatMap((terminal, at) => {
        const terminalId = ids[at]
        return terminalId ? [{ ...terminal, terminalId }] : []
      })
      return ok({ type: 'terminalList', terminals })
    }
    case 'terminalOpen': {
      const key = remoteProjectKey(command.projectId)
      return key ? relayTerminalOpen(deviceId, key.environmentId, { ...command, projectId: key.id }) : null
    }
    default:
      return null
  }
}

const handleCommand = async (received: Command, deviceId: string): Promise<Outcome> => {
  const command = withPlainSlash(received)
  const relayed = await relayCommand(command, deviceId)
  if (relayed) return relayed
  const addressed = 'threadId' in command ? liveThread(command.threadId) : undefined
  const botRefusal = addressed ? botThreadRefusal(command, addressed) : null
  if (botRefusal !== null) return failure('invalidState', botRefusal)
  switch (command.type) {
    case 'listProjects':
      return ok({
        type: 'listProjects',
        projects: useWorkspace.getState().projects.map(toProjectView)
      })
    case 'listThreads': {
      const projectId = command.projectId ?? null
      const isListed = (thread: Thread) =>
        !isOnBotPage(thread) && (projectId === null || thread.projectId === projectId)
      return ok({ type: 'listThreads', threads: listThreads(isListed, command.statuses ?? null) })
    }
    case 'listBotThreads':
      return ok({ type: 'listBotThreads', threads: listThreads(isOnBotPage) })
    case 'getThread': {
      const thread = liveThread(command.threadId)
      if (!thread) return noThread(command.threadId)
      const pending = pendingOf(thread.id)
      const asked = questionsOf(thread.id)
      return ok({
        type: 'getThread',
        thread: toThreadSummary(thread, { approvals: pending, questions: asked }, Date.now()),
        approvals: pending.map(toApprovalView),
        ...(asked.length > 0 && { questions: asked.map(toQuestionView) }),
        queued: thread.queue.length,
        subThreads: thread.subThreads.map(toSubThreadView)
      })
    }
    case 'getTranscript': {
      const thread = liveThread(command.threadId)
      if (!thread) return noThread(command.threadId)
      const subThreadId = command.subThreadId ?? null
      const sub = subThreadId === null ? null : thread.subThreads.find((candidate) => candidate.id === subThreadId)
      if (sub === undefined) return failure('notFound', `No sub-thread ${subThreadId ?? ''}`)
      const page = transcriptPage(
        sub?.items ?? thread.items,
        thread.subThreads,
        command.before ?? null,
        command.limit ?? null
      )
      if (!page.ok) return failure('staleCursor', 'That item is gone; fetch the transcript again.')
      return ok({
        type: 'getTranscript',
        items: page.items,
        hasMore: page.hasMore,
        epoch: epochOf(transcriptKey(thread.id, subThreadId))
      })
    }
    case 'sendPrompt': {
      const thread = liveThread(command.threadId)
      if (!thread) return noThread(command.threadId)
      const images = command.images ?? []
      if (command.text.trim() === '' && images.length === 0) return failure('badRequest', 'The prompt is empty.')
      if (!validImages(images)) return failure('badRequest', 'Only images can be attached.')
      const refusal = await threadPromptRefusal(thread, command.text)
      if (refusal) return refusal
      const current = liveThread(thread.id)
      if (!current) return noThread(command.threadId)
      // A side question never waits for the turn.
      const waits = isRunning(current) && slashName(command.text) !== SIDE_QUESTION_COMMAND
      const disposition = waits ? 'queued' : 'sent'
      const submission = {
        text: command.text,
        images: toComposerImages({ images }),
        attachments: []
      }
      if (!submitPrompt(thread.id, submission)) {
        return failure('invalidState', 'The desktop did not accept that prompt.')
      }
      return ok({ type: 'sendPrompt', disposition })
    }
    case 'newThreadOptions': {
      const project = command.projectId === undefined ? null : projectOf(command.projectId)
      if (project === undefined) return noProject(command.projectId ?? '')
      const [, status] = await Promise.all([
        loadCatalogs(),
        project ? ipc.gitStatus(project.path).catch(() => null) : Promise.resolve(null)
      ])
      const { instances, catalogs } = useProviders.getState()
      return ok({
        type: 'newThreadOptions',
        providers: providerViews(instances, (instance) => pickerModels(instance, catalogs[instance.id])),
        choice: toModelPick(projectThreadChoice(project, Date.now())),
        branch: status?.branch ?? null,
        ...(project && startsInWorktree(project) && status?.isRepo === true && { worktreeDefault: true })
      })
    }
    case 'startThread': {
      const project = command.projectId === undefined ? null : projectOf(command.projectId)
      if (project === undefined) return noProject(command.projectId ?? '')
      const images = command.images ?? []
      if (command.text.trim() === '' && images.length === 0) return failure('badRequest', 'The prompt is empty.')
      if (!validImages(images)) return failure('badRequest', 'Only images can be attached.')
      const usual = projectThreadChoice(project, Date.now())
      const choice = command.choice ? choiceFromPick(usual, command.choice, useProviders.getState().instances) : usual
      if (!choice) return failure('badRequest', 'That model is not available on this computer.')
      const submission = {
        text: command.text,
        images: toComposerImages({ images }),
        attachments: []
      }
      const refusal = await newThreadPromptRefusal(choice.instanceId, command.text)
      if (refusal) return refusal
      const worktreeBase = command.worktreeBase ?? null
      if (worktreeBase !== null && !project) return failure('badRequest', 'A worktree needs a project.')
      const thread = startThread(
        project?.id ?? null,
        choice,
        submission,
        worktreeBase === null ? { kind: 'checkout' } : { kind: 'worktree', base: worktreeBase }
      )
      return ok({ type: 'startThread', threadId: thread.id })
    }
    case 'interrupt': {
      const thread = liveThread(command.threadId)
      if (!thread) return noThread(command.threadId)
      stopTurn(thread.id)
      return ok({ type: 'interrupt' })
    }
    case 'answerApproval': {
      if (!pendingOf(command.threadId).some((approval) => approval.requestId === command.requestId)) {
        return failure('notFound', 'That approval was already answered.')
      }
      await answerApproval(command.threadId, command.requestId, decisionOf(command.decision), null, deviceId)
      return ok({ type: 'answerApproval' })
    }
    case 'answerQuestion': {
      const question = questionsOf(command.threadId).find((pending) => pending.requestId === command.requestId)
      if (!question) return failure('notFound', 'That question was already answered.')
      if (
        command.answers.length !== question.questions.length ||
        command.answers.some((answer) => answer.trim() === '')
      ) {
        return failure('badRequest', 'Every question needs an answer.')
      }
      await answerQuestion(command.threadId, command.requestId, command.answers)
      return ok({ type: 'answerQuestion' })
    }
    case 'getSnoozeOptions': {
      const choices = snoozeChoices(useSettings.getState().snoozePresets, new Date())
      return ok({
        type: 'getSnoozeOptions',
        options: choices.map((choice) => ({ id: choice.id, label: choice.label, until: snoozeChoiceUntil(choice) }))
      })
    }
    case 'snooze': {
      if (!liveThread(command.threadId)) return noThread(command.threadId)
      const { until } = command
      if (until !== null && !Number.isFinite(until)) return failure('badRequest', 'That time is not valid.')
      if (until !== null && until <= Date.now()) return failure('badRequest', 'That time has passed.')
      if (until !== null && until > Date.now() + MAX_SNOOZE_MS) {
        return failure('badRequest', 'Snooze for at most a year.')
      }
      snoozeThread(command.threadId, until)
      return ok({ type: 'snooze' })
    }
    case 'settle': {
      if (!liveThread(command.threadId)) return noThread(command.threadId)
      settleThread(command.threadId, command.settled)
      return ok({ type: 'settle' })
    }
    case 'listArchivedThreads':
      return ok({ type: 'listArchivedThreads', threads: listArchivedThreads() })
    case 'archive': {
      const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === command.threadId)
      if (!thread || isRemoteThread(thread.id)) return noThread(command.threadId)
      setThreadArchived(thread.id, command.archived)
      return ok({ type: 'archive' })
    }
    case 'markUnread': {
      if (!liveThread(command.threadId)) return noThread(command.threadId)
      setThreadUnread(command.threadId, command.unread)
      return ok({ type: 'markUnread' })
    }
    case 'getServerSettings':
      return ok({ type: 'getServerSettings', settings: currentServerSettings() })
    case 'setServerSetting': {
      const { instances, setLastChoice } = useProviders.getState()
      const change = settingsPatch(command.change, instances)
      if (!change.ok) return failure('badRequest', change.message)
      useSettings.getState().update(change.patch)
      // The next new thread starts from the last pick, so a changed default replaces it, as on the desktop.
      const choice = change.appliesDefault ? defaultChoiceOf(useSettings.getState(), instances) : null
      if (choice) setLastChoice(choice)
      return ok({ type: 'setServerSetting', settings: currentServerSettings() })
    }
    case 'accountAction': {
      const { instances, statuses } = useProviders.getState()
      const account = accountCommand(command.providerId, command.action, instances, statuses)
      if (!account.ok) return failure(account.code, account.message)
      if (command.action === 'signIn') signInInTerminal(account.instance, account.command)
      else signOutInTerminal(account.instance, account.command)
      return ok({ type: 'accountAction' })
    }
    case 'getUsage': {
      const dashboard = await ipc.usageDashboard(command.range, null, true)
      return ok({ type: 'getUsage', usage: usageView(dashboard, command.range, providerLabel) })
    }
    case 'getUsageLimits': {
      await refreshLimits()
      const { instances, usage } = useProviders.getState()
      return ok({ type: 'getUsageLimits', providers: limitsViews(instances, usage) })
    }
    case 'listPullRequests':
      return listPullRequests(command)
    case 'listPullRequestRepos':
      return ok({ type: 'listPullRequestRepos', repos: await localPullRequestRepos() })
    case 'getPullRequest':
      return getPullRequest(command.repo, command.number)
    case 'actOnPullRequest':
      return actOnPullRequest(command.repo, command.number, command.action)
    case 'getInbox':
      return ok({ type: 'getInbox', inbox: currentInbox(Date.now()) })
    case 'listSchedules':
    case 'getScheduleHistory':
    case 'runSchedule':
    case 'setScheduleEnabled':
    case 'markScheduleRead':
      return handleScheduleCommand(command)
    case 'gitStatus':
    case 'gitDiff':
    case 'gitBranches':
    case 'gitGenerateMessage':
    case 'gitCommit':
    case 'gitPush':
    case 'gitDiscard':
    case 'gitSwitchBranch':
      return handleGitCommand(command)
    case 'listComposerCommands':
    case 'readComposerCommand':
    case 'searchFiles':
    case 'getSuggestedPrompts':
    case 'listQueued':
    case 'editQueued':
    case 'removeQueued':
    case 'moveQueued':
    case 'sendQueuedNow':
      return handleComposerCommand(command)
    case 'getThreadChoice':
    case 'setThreadChoice':
      return handleChoiceCommand(command)
    case 'getChanges':
    case 'getChangePatch':
      return handleChangesCommand(command)
    case 'sendReviewNotes':
      return sendReviewNotes(command)
    case 'renameThread':
    case 'pinThread':
    case 'forkThread':
    case 'rewindThread':
      return handleThreadAction(command)
    case 'listBots':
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
      return handleBotCommand(command)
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
      return handleJobCommand(command)
    case 'getIssueSources':
    case 'listIssues':
    case 'listIssueLabels':
    case 'getIssue':
    case 'addJobsFromIssues':
      return handleIssueCommand(command)
    case 'terminalList': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ok({ type: 'terminalList', terminals: phoneTerminals(project.id) })
    }
    case 'terminalOpen': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      if (openTerminalCount(deviceId) >= MAX_PHONE_TERMINALS) {
        const message = `A phone can keep at most ${MAX_PHONE_TERMINALS} terminals open. Close one first.`
        return failure('rateLimited', message)
      }
      const ptyId = await openTerminalFor(deviceId, project.path, project.id, command.cols, command.rows)
      if (ptyId === null) return failure('internal', 'The terminal could not start.')
      return ok({ type: 'terminalOpen', terminalId: String(ptyId) })
    }
    case 'desktopTerminalOpen': {
      if (openTerminalCount(deviceId) >= MAX_PHONE_TERMINALS) {
        return failure('rateLimited', `At most ${MAX_PHONE_TERMINALS} terminals at once. Close one first.`)
      }
      const home = await ipc.homeDir()
      const ptyId = await openTerminalFor(deviceId, home, home, command.cols, command.rows)
      if (ptyId === null) return failure('internal', 'The terminal could not start.')
      return ok({ type: 'desktopTerminalOpen', terminalId: String(ptyId) })
    }
    case 'fileWrite': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ipc.remoteFileWrite(project.path, command.path, command.text, command.expected, command.keepLineEndings)
    }
    case 'terminalClose': {
      const ptyId = Number(command.terminalId)
      if (!Number.isInteger(ptyId) || !closePtyTerminal(ptyId)) {
        return failure('notFound', 'That terminal is no longer running.')
      }
      return ok({ type: 'terminalClose' })
    }
    case 'fileList': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ipc.remoteFileList(project.path, command.path)
    }
    case 'fileRead': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ipc.remoteFileRead(project.path, command.path, command.maxBytes ?? null)
    }
    case 'fileCreate': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ipc.remoteFileCreate(project.path, command.path, command.directory)
    }
    case 'fileRename': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ipc.remoteFileRename(project.path, command.path, command.name)
    }
    case 'fileTrash': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ipc.remoteFileTrash(project.path, command.paths)
    }
    case 'projectSearch': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ok({ type: 'projectSearch', reply: await answerSearchCall(deviceId, project.path, command.call) })
    }
    case 'fileTransfer': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ipc.remoteFileTransfer(project.path, command.paths, command.folder, command.mode)
    }
    case 'fileWatch': {
      const project = projectOf(command.projectId)
      if (!project) return noProject(command.projectId)
      return ipc.remoteFilesWatch(deviceId, project.id, project.path)
    }
    case 'fileUnwatch':
      await ipc.remoteFilesUnwatch(deviceId, command.projectId)
      return ok({ type: 'fileUnwatch' })
    case 'desktopSync':
    case 'desktopThread':
    case 'desktopSend':
    case 'desktopStart':
    case 'desktopSetChoice':
    case 'desktopAnswerQuestion':
    case 'desktopProjectAdd':
    case 'desktopMirror':
      return handleDesktopCommand(command)
    case 'listEnvironments':
      return ok({ type: 'listEnvironments', environments: environmentChoices() })
    case 'setRunsOn': {
      const thread = liveThread(command.threadId)
      if (!thread) return noThread(command.threadId)
      if (thread.environmentId !== undefined) {
        return failure('badRequest', 'That thread belongs to another computer and always runs there.')
      }
      if (isRunning(thread)) return failure('invalidState', 'Change where it runs after this turn.')
      const target = command.environmentId
      if (target !== null) {
        const blocker = computeBlocker(thread, target)
        if (blocker) return failure('invalidState', blocker)
      }
      changeRunsOn(thread.id, target)
      return ok({ type: 'setRunsOn' })
    }
    case 'desktopLoad':
    case 'desktopFolderList':
    case 'appUpdate':
    case 'desktopUnpair':
    case 'terminalInput':
    case 'terminalResize':
    case 'hello':
    case 'ping':
    case 'watchThread':
    case 'unwatchThread':
      return failure('unknownCommand', `${command.type} is not handled by the desktop window.`)
  }
}

let published = emptyPublished()
let publishedSettings: ServerSettingsView | null = null
let publishedInbox: InboxView | null = null
let publishedSchedules: string | null = null
let schedulesPass = 0
let desktopPublished: DesktopPublished | null = null
let desktops = 0
let watched = new Set<string>()
let timer: ReturnType<typeof setInterval> | null = null
let stopListening: Array<() => void> = []
let dirty = false
let ticks = 0

const publishInput = () => ({
  threads: useWorkspace.getState().threads,
  approvals: useApprovals.getState().byThread,
  questions: useQuestions.getState().byThread,
  kinds: useProviders.getState().kinds,
  watched,
  now: Date.now()
})

const tick = () => {
  ticks += 1
  if (!dirty && ticks % SNOOZE_RECHECK_TICKS !== 0) return
  dirty = false
  const { events, forWatchers, next } = diffPublished(published, publishInput(), nextEpoch)
  published = next
  const settings = currentServerSettings()
  if (publishedSettings !== null && !sameView(publishedSettings, settings)) {
    events.push({ type: 'serverSettingsChanged', settings })
  }
  publishedSettings = settings
  const inbox = currentInbox(Date.now())
  if (publishedInbox !== null && !sameView(publishedInbox, inbox)) events.push({ type: 'inboxChanged', inbox })
  publishedInbox = inbox
  events.push(...botEvents(Date.now()), ...jobEvents(Date.now()))
  if (owesHomeCheck() || owesJobCheck()) dirty = true
  publishSchedules()
  if (desktops > 0) {
    const desktop = diffDesktop(desktopPublished, desktopInput(watched))
    desktopPublished = desktop.next
    events.push(...desktop.events)
  }
  if (events.length + forWatchers.length > 0)
    ipc.remotePublish(events, forWatchers).catch((error: unknown) => console.error('Remote publish failed', error))
}

onGuess((threadId) => {
  if (timer === null || !watched.has(threadId)) return
  ipc
    .remotePublish([{ type: 'suggestedPromptsChanged', threadId, prompts: suggestedPrompts(threadId) }])
    .catch((error: unknown) => console.error('Remote publish failed', error))
})

// Next runs come from the scheduler in Rust, so the list is published on its own once they arrive.
const publishSchedules = () => {
  const pass = ++schedulesPass
  scheduleViews()
    .then((schedules) => {
      if (pass !== schedulesPass || timer === null) return
      const json = JSON.stringify(schedules)
      const changed = publishedSchedules !== null && publishedSchedules !== json
      publishedSchedules = json
      return changed ? ipc.remotePublish([{ type: 'schedulesChanged', schedules }]) : undefined
    })
    .catch((error: unknown) => console.error('Remote publish failed', error))
}

// Runs only while a phone is connected, so the desktop does no remote work otherwise.
const startPublisher = () => {
  if (timer !== null) return
  published = diffPublished(emptyPublished(), publishInput(), nextEpoch).next
  publishedSettings = currentServerSettings()
  publishedInbox = currentInbox(Date.now())
  startBotEvents()
  startJobEvents()
  const markDirty = () => {
    dirty = true
  }
  stopListening = [
    useWorkspace.subscribe(markDirty),
    useApprovals.subscribe(markDirty),
    useQuestions.subscribe(markDirty),
    useProviders.subscribe(markDirty),
    useSettings.subscribe(markDirty),
    useSchedules.subscribe(markDirty),
    ...onBotStores(markDirty),
    ...onJobStores(markDirty)
  ]
  timer = setInterval(tick, PUBLISH_INTERVAL_MS)
  publishSchedules()
}

const stopPublisher = () => {
  if (timer !== null) clearInterval(timer)
  timer = null
  stopListening.forEach((stop) => stop())
  stopListening = []
  published = emptyPublished()
  publishedSettings = null
  publishedInbox = null
  publishedSchedules = null
  stopBotEvents()
  stopJobEvents()
  desktopPublished = null
}

// A desktop client asks for everything with desktopSync when it connects; events start from what it got.
const setDesktops = (count: number) => {
  if (count > 0 && desktops === 0) desktopPublished = diffDesktop(null, desktopInput(watched)).next
  if (count === 0) desktopPublished = null
  desktops = count
}

let relayedWatches = new Set<string>()

// A phone watching another environment's thread makes this desktop watch it there, so its transcript streams in.
const relayWatches = (threadIds: ReadonlySet<string>) => {
  const wanted = new Set([...threadIds].filter((threadId) => remoteThreadKey(threadId) !== null))
  for (const threadId of wanted) if (!relayedWatches.has(threadId)) retainRemoteThread(threadId)
  for (const threadId of relayedWatches) if (!wanted.has(threadId)) releaseRemoteThread(threadId)
  relayedWatches = wanted
}

// A newly watched thread is published as it is now, before the phone's next request reads its transcript.
const setWatched = (threadIds: Array<string>) => {
  watched = new Set(threadIds)
  relayWatches(watched)
  if (timer === null) return
  const transcripts = new Map(published.transcripts)
  for (const key of transcripts.keys()) {
    if (!watched.has(key.split('/')[0] ?? '')) transcripts.delete(key)
  }
  for (const thread of useWorkspace.getState().threads) {
    if (!watched.has(thread.id) || transcripts.has(thread.id)) continue
    transcripts.set(thread.id, baselineTranscript(thread.items, thread.subThreads))
    for (const sub of thread.subThreads) {
      transcripts.set(transcriptKey(thread.id, sub.id), baselineTranscript(sub.items, thread.subThreads))
    }
  }
  published = { ...published, transcripts }
  if (desktopPublished) desktopPublished = baselineWatched(desktopPublished, desktopInput(watched))
}

const handleBridgeMessage = (message: RemoteBridgeMessage) => {
  switch (message.type) {
    case 'connections':
      if (message.count > 0) startPublisher()
      else stopPublisher()
      setDesktops(message.desktops)
      return
    case 'watchSet':
      setWatched(message.threadIds)
      return
    case 'command':
      void handleCommand(message.command, message.deviceId)
        .catch((error: unknown) => failure('internal', String(error)))
        .then((outcome) => ipc.remoteReply(message.dispatchId, outcome))
        .catch((error: unknown) => console.error('Remote reply failed', error))
      return
  }
}

const greeted = new Set<string>()

// Once per phone per launch, so a phone that reconnects on and off does not toast every time.
const greetPhones = (status: RemoteStatus | null) => {
  for (const device of status?.devices ?? []) {
    if (device.connection === null || greeted.has(device.id)) continue
    greeted.add(device.id)
    const name = device.name
    toast(t`${name} connected`)
  }
}

export const watchRemote = () => {
  ipc.remoteAttach(handleBridgeMessage).catch((error: unknown) => console.error('Remote attach failed', error))
  const unlisten = ipc.onRemoteChanged(() => void useRemote.getState().refresh())
  const stopGreeting = useRemote.subscribe((state) => greetPhones(state.status))
  void useRemote.getState().refresh()
  return () => {
    stopPublisher()
    stopGreeting()
    void unlisten.then((stop) => stop())
  }
}

export const configureRemote = async (patch: RemoteConfigPatch) => {
  try {
    useRemote.getState().setStatus(await ipc.remoteConfigure(patch))
    return true
  } catch (error) {
    toast.error(t`Could not change mobile connections`, { description: errorText(error) })
    return false
  }
}

export const startPairing = async (kind: RemoteDeviceKind) => {
  try {
    return await ipc.remotePairStart(kind)
  } catch (error) {
    toast.error(t`Could not start pairing`, { description: errorText(error) })
    return null
  }
}

export const cancelPairing = () =>
  ipc.remotePairCancel().catch((error: unknown) => console.error('Cancelling pairing failed', error))

export const answerPairing = async (requestId: string, allow: boolean) => {
  try {
    if (!(await ipc.remotePairAnswer(requestId, allow)) && allow) {
      toast.error(t`The phone stopped waiting`, { description: t`Scan the code again on the phone.` })
    }
  } catch (error) {
    toast.error(t`Could not answer the phone`, { description: errorText(error) })
  }
}

export const revokeDevice = async (deviceId: string, name: string) => {
  try {
    await ipc.remoteRevoke(deviceId)
    toast.success(t`${name} can no longer connect`)
  } catch (error) {
    toast.error(t`Could not revoke the device`, { description: errorText(error) })
  }
}

export const resetPairingKey = async () => {
  try {
    await ipc.remoteResetKey()
    toast.success(t`Pairing key reset`, { description: t`Every phone has to pair again.` })
  } catch (error) {
    toast.error(t`Could not reset the pairing key`, { description: errorText(error) })
  }
}

export const copyPairLink = (link: string) =>
  navigator.clipboard.writeText(link).then(
    () => toast.success(t`Pairing link copied`),
    (error: unknown) => toast.error(t`Could not copy the link`, { description: errorText(error) })
  )

export const copyPairCode = (code: string) =>
  navigator.clipboard.writeText(code).then(
    () => toast.success(t`Pairing code copied`),
    (error: unknown) => toast.error(t`Could not copy the code`, { description: errorText(error) })
  )

export const splitFingerprint = (fingerprint: string) => `${fingerprint.slice(0, 4)} ${fingerprint.slice(4)}`

export const openTailscale = () =>
  openUrl(TAILSCALE_URL).catch((error: unknown) =>
    toast.error(t`Could not open the page`, { description: errorText(error) })
  )

export const cleanAddress = (text: string) => text.trim().toLowerCase()

export const serverText = (server: RemoteServerState) => {
  switch (server.state) {
    case 'off':
      return null
    case 'listening':
      return t`Listening on port ${server.port}.`
    case 'portInUse':
      return t`Port in use: another app already listens on ${server.port}. Pick another port.`
    case 'error':
      return server.message
  }
}

export const countdown = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export const peerLabel = (peer: RemotePeer) => translate(PEER_LABELS[peer])

export const lastSeenText = (device: RemoteDevice, now: number) => {
  if (device.connection !== null) return null
  if (device.lastSeenAt === null) return t`never connected`
  const age = compactAge(device.lastSeenAt, now)
  return age === null ? t`last seen just now` : t`last seen ${age} ago`
}
