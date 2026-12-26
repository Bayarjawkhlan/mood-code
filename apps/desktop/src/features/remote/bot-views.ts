import { t } from '@lingui/core/macro'
import type {
  BotChannelView,
  BotFaceView,
  BotHomeView,
  BotItemView,
  BotTriggerView,
  BotView,
  BotWaitingView,
  BotWorkPlace,
  Command,
  PromptRequestView,
  ThreadBotView
} from '@mood-code/protocol'
import { isStale } from '@/features/bots/board'
import { askerName, lowerAccess, worksFor } from '@/features/bots/caps'
import { githubLink, isOnBotPage, workersOf } from '@/features/bots/chats'
import { BOARD_COLUMNS } from '@/features/bots/constants'
import { faceOf, hash } from '@/features/bots/faces'
import { itemColumn } from '@/features/bots/items'
import { lookOutcome } from '@/features/bots/look-labels'
import { rowState } from '@/features/bots/rail'
import { newCount } from '@/features/bots/suggestions'
import type { BoardColumn, BoardItem, Look, Suggestion, TriggerRun } from '@/features/bots/types'
import { activityLabel, botNeedsYou, botRing, isBotMuted, isBotWorking, triggerWhenLabel } from '@/features/bots/utils'
import { spotsOf } from '@/features/bots/views'
import { providerLabel } from '@/features/models/utils'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { isRunning, threadChoice } from '@/features/threads/utils'
import type { PromptRequest, Thread, UserItem } from '@/features/workspace/types'
import type {
  Bot,
  ChannelStatus,
  ConnectionService,
  Face,
  ProviderInstance,
  ServiceStatus,
  Trigger,
  WorkIn
} from '@/lib/ipc'
import { sliceWhole } from '@/lib/utils'
import { clipBytes } from './clip'
import {
  BOT_COMMENTS_SHOWN,
  BOT_COMMENT_MAX_BYTES,
  BOT_DONE_ITEMS_SHOWN,
  BOT_TEXT_MAX_BYTES,
  MESSAGE_TEXT_MAX_BYTES,
  PREVIEW_MAX_CHARS
} from './constants'
import { fingerprintOf } from './fingerprint'
import { phoneStatus } from './schedule-views'
import { toApprovalView, toQuestionView } from './thread-views'

export type BotFacts = {
  threads: ReadonlyArray<Thread>
  approvals: Readonly<Record<string, ReadonlyArray<PendingApproval> | undefined>>
  questions: Readonly<Record<string, ReadonlyArray<PendingQuestion> | undefined>>
  instances: ReadonlyArray<ProviderInstance>
  items: ReadonlyArray<BoardItem>
  suggestions: Readonly<Record<string, ReadonlyArray<Suggestion> | undefined>>
  suggestionsSeenAt: Readonly<Record<string, number | undefined>>
  looks: Readonly<Record<string, ReadonlyArray<Look> | undefined>>
  runs: Readonly<Record<string, ReadonlyArray<TriggerRun> | undefined>>
  github: Readonly<Record<string, ChannelStatus | undefined>>
  services: Readonly<Partial<Record<ConnectionService, ServiceStatus>>>
}

type Picture = Extract<Face, { type: 'picture' }>

const pictureIds = new WeakMap<Picture, string>()

export const pictureId = (face: Picture) => {
  const known = pictureIds.get(face)
  if (known !== undefined) return known
  const { dataUrl } = face
  const id = `${hash(dataUrl).toString(36)}-${dataUrl.length.toString(36)}`
  pictureIds.set(face, id)
  return id
}

const toFaceView = (bot: Bot): BotFaceView => {
  const face = faceOf(bot)
  return face.type === 'drawn' ? face : { type: 'picture', pictureId: pictureId(face) }
}

const clipLine = (text: string) =>
  text.length > PREVIEW_MAX_CHARS ? `${sliceWhole(text, PREVIEW_MAX_CHARS - 1)}…` : text

export const toBotView = (bot: Bot, facts: BotFacts): BotView => {
  const { threads, items, approvals, questions, instances } = facts
  const { at, isUnread, latest } = rowState(bot, threads)
  const needsYou = botNeedsYou(bot, threads, items, approvals, questions)
  return {
    id: bot.id,
    handle: bot.handle,
    name: bot.name,
    face: toFaceView(bot),
    paused: bot.paused,
    muted: isBotMuted(bot),
    unread: isUnread,
    ring: botRing(needsYou, isBotWorking(threads, bot.id), bot.paused),
    activity: clipLine(activityLabel(bot, latest)),
    activityAt: latest ? at : null,
    needsYou,
    workersRunning: workersOf(threads, bot.id).filter(isRunning).length,
    newSuggestions: newCount(facts.suggestions[bot.id] ?? [], facts.suggestionsSeenAt[bot.id] ?? 0),
    folderGone: bot.folderGone,
    // Before the accounts load nothing is known to be missing.
    agentMissing: instances.length > 0 && !instances.some(({ id, enabled }) => id === bot.instanceId && enabled)
  }
}

export const toThreadBotView = (thread: Pick<Thread, 'bot'>): ThreadBotView | null => {
  const { bot } = thread
  switch (bot?.role) {
    case undefined:
      return null
    case 'chat': {
      const link = githubLink(bot.about ?? null)
      return { role: 'chat', botId: bot.botId, isHome: bot.side !== true, ...(link !== null && { link }) }
    }
    case 'look':
      return { role: 'look', botId: bot.botId }
    case 'worker':
      return { role: 'worker', botId: bot.botId, source: bot.source, requester: bot.requester }
  }
}

export const toPromptRequestView = (request: PromptRequest): PromptRequestView => ({
  source: request.source,
  requester: request.requester,
  trigger: request.trigger,
  reference: request.reference,
  url: request.url,
  text: request.text === null ? null : clipBytes(request.text, MESSAGE_TEXT_MAX_BYTES).text,
  asker: request.asker,
  access: request.access
})

// Whose work it is comes from the whole thread, but only the prompt that runs lowers the access.
const askedFor = (thread: Thread): Pick<BotWaitingView, 'request' | 'access'> => {
  const { request } = worksFor(thread)
  const own = threadChoice(thread).access
  const cap = thread.items.findLast((item): item is UserItem => item.kind === 'user')?.request?.access
  return { request: request ? toPromptRequestView(request) : null, access: cap ? lowerAccess(own, cap) : own }
}

const toWaitingViews = (bot: Bot, { threads, approvals, questions }: BotFacts): Array<BotWaitingView> =>
  threads.flatMap((thread) => {
    if (thread.bot?.botId !== bot.id) return []
    const pending = approvals[thread.id] ?? []
    const asked = questions[thread.id] ?? []
    if (pending.length + asked.length === 0) return []
    return [
      {
        threadId: thread.id,
        title: thread.title,
        ...askedFor(thread),
        approvals: pending.map(toApprovalView),
        questions: asked.map(toQuestionView)
      }
    ]
  })

export const mayHandOver = (item: Pick<BoardItem, 'state'>, column: BoardColumn) =>
  item.state !== 'done' && column !== 'working'

const toItemView = (item: BoardItem, column: BoardColumn, now: number): BotItemView => {
  const note = clipBytes(item.note, BOT_TEXT_MAX_BYTES)
  return {
    id: item.id,
    column,
    title: item.title,
    note: note.text,
    ...(note.truncated && { noteTruncated: true }),
    link: item.link,
    askedBy: item.request === null ? null : askerName(item.request),
    threadId: item.threadId,
    stale: isStale(item, column, now),
    canHandOver: mayHandOver(item, column),
    comments: item.comments.slice(-BOT_COMMENTS_SHOWN).map((comment) => ({
      byOwner: comment.by === 'owner',
      text: clipBytes(comment.text, BOT_COMMENT_MAX_BYTES).text,
      at: comment.at
    })),
    commentCount: item.comments.length,
    updatedAt: item.updatedAt
  }
}

const toBoard = (bot: Bot, { items, threads }: BotFacts, now: number) => {
  const mine = items.flatMap((item) => (item.botId === bot.id ? [{ item, column: itemColumn(threads, item) }] : []))
  const done = mine.filter(({ column }) => column === 'done').sort((a, b) => b.item.updatedAt - a.item.updatedAt)
  const open = BOARD_COLUMNS.flatMap(({ id }) => (id === 'done' ? [] : mine.filter(({ column }) => column === id)))
  return {
    board: [...open, ...done.slice(0, BOT_DONE_ITEMS_SHOWN)].map(({ item, column }) => toItemView(item, column, now)),
    doneOmitted: Math.max(0, done.length - BOT_DONE_ITEMS_SHOWN)
  }
}

const toChannelView = (bot: Bot, status: ChannelStatus | undefined): BotChannelView => {
  const { enabled, repos } = bot.github
  const isOff = !enabled || repos.length === 0
  return {
    source: 'github',
    state: isOff ? 'off' : bot.paused ? 'paused' : (status?.state ?? 'listening'),
    repos: [...repos],
    message: isOff ? null : (status?.message ?? null)
  }
}

const toServiceChannels = (bot: Bot, services: BotFacts['services']) =>
  (['slack', 'linear'] as const).flatMap((service): Array<BotChannelView> => {
    const spots = spotsOf(bot, service)
    if (spots.length === 0) return []
    const status = services[service]
    const state = bot.paused ? 'paused' : (status?.state ?? 'off')
    return [{ source: service, state, repos: spots, message: status?.message ?? null }]
  })

const toWorkPlace = (bot: Bot, workIn: WorkIn): BotWorkPlace => {
  if (workIn.type === 'chat') return { type: 'chat' }
  const project = bot.projects.find((candidate) => candidate.id === workIn.projectId)
  return { type: workIn.type, projectName: project?.name ?? t`a removed project` }
}

// All of the proposal that matters for a yes to it. `anchorAt` moves by itself when the bot resumes.
export const proposalText = (bot: Bot, { anchorAt: _moves, ...trigger }: Trigger) =>
  JSON.stringify([trigger, toWorkPlace(bot, trigger.workIn), lowerAccess(trigger.access, bot.accessOwner)])

export const proposalFingerprint = (bot: Bot, trigger: Trigger) => fingerprintOf(proposalText(bot, trigger))

export const withFingerprints = async (home: BotHomeView, bot: Bot): Promise<BotHomeView> => {
  const waiting = bot.triggers.filter((trigger) => trigger.proposal !== null)
  const found = new Map(
    await Promise.all(waiting.map(async (trigger) => [trigger.id, await proposalFingerprint(bot, trigger)] as const))
  )
  return {
    ...home,
    triggers: home.triggers.map((trigger) => {
      const fingerprint = found.get(trigger.id)
      return fingerprint === undefined ? trigger : { ...trigger, fingerprint }
    })
  }
}

export const toTriggerView = (bot: Bot, trigger: Trigger, run: TriggerRun | undefined): BotTriggerView => {
  // The owner answers a proposal by what it says, so nothing of it may be left out.
  const prompt = trigger.proposal
    ? { text: trigger.prompt, truncated: false }
    : clipBytes(trigger.prompt, BOT_TEXT_MAX_BYTES)
  return {
    id: trigger.id,
    name: trigger.name,
    kind: trigger.when.type,
    when: triggerWhenLabel(trigger, bot.handle),
    prompt: prompt.text,
    ...(prompt.truncated && { promptTruncated: true }),
    worksIn: toWorkPlace(bot, trigger.workIn),
    ...(bot.commitsWork && trigger.pullRequestsIn !== null && { pullRequestsIn: trigger.pullRequestsIn }),
    access: lowerAccess(trigger.access, bot.accessOwner),
    enabled: trigger.enabled,
    proposedBy: trigger.proposal?.by ?? null,
    nextRunAt: null,
    lastRun: run ? { at: run.startedAt, status: phoneStatus(run.status), threadId: run.threadId } : null
  }
}

// `nextRunAt` stays null here: the scheduler in Rust works it out.
export const toBotHome = (bot: Bot, facts: BotFacts, now: number): BotHomeView => {
  const { threads, instances } = facts
  const instance = instances.find((candidate) => candidate.id === bot.instanceId)
  const suggestions = facts.suggestions[bot.id] ?? []
  const look = facts.looks[bot.id]?.[0]
  return {
    botId: bot.id,
    purpose: bot.purpose,
    agent: instance ? `${providerLabel(instance.kind)} · ${instance.displayName}` : bot.instanceId,
    model: bot.model,
    accessOwner: bot.accessOwner,
    accessOthers: bot.accessOthersMax,
    projects: bot.projects.map((project) => project.name),
    waiting: toWaitingViews(bot, facts),
    suggestions: suggestions.flatMap(({ id, title, why, link, at, state }) =>
      state === 'open' ? [{ id, title, why, link, at }] : []
    ),
    looksEveryHours: bot.lookAround.enabled ? bot.lookAround.everyHours : null,
    lastLook: look
      ? {
          at: look.at,
          status: look.status,
          outcome: lookOutcome(look, suggestions),
          threadId: threads.some((thread) => thread.id === look.threadId) ? look.threadId : null
        }
      : null,
    ...toBoard(bot, facts, now),
    channels: [toChannelView(bot, facts.github[bot.id]), ...toServiceChannels(bot, facts.services)],
    triggers: bot.triggers.map((trigger) => toTriggerView(bot, trigger, facts.runs[trigger.id]?.[0]))
  }
}

export const withNextRuns = (home: BotHomeView, next: Readonly<Record<string, number>>): BotHomeView => ({
  ...home,
  triggers: home.triggers.map((trigger) => ({ ...trigger, nextRunAt: next[trigger.id] ?? null }))
})

const LOOK_COMMANDS: ReadonlySet<Command['type']> = new Set([
  'getThread',
  'getTranscript',
  'interrupt',
  'markUnread',
  'getThreadChoice',
  'listQueued',
  'getChanges',
  'getChangePatch',
  'gitStatus',
  'gitDiff',
  'gitBranches'
])

// The desktop offers none of these on a bot's page, so a phone that asks by thread id is told why not.
export const botThreadRefusal = (command: Command, thread: Pick<Thread, 'bot'>) => {
  if (!isOnBotPage(thread)) return null
  if (thread.bot?.role === 'look') {
    return LOOK_COMMANDS.has(command.type) ? null : 'A look around is read-only. Write in the bot’s chat instead.'
  }
  if (command.type === 'snooze' || (command.type === 'archive' && command.archived)) {
    return 'A bot’s chat cannot be snoozed or archived. Settle it instead.'
  }
  const isHome = thread.bot?.role === 'chat' && thread.bot.side !== true
  return command.type === 'settle' && isHome ? 'A bot’s home chat cannot be settled.' : null
}
