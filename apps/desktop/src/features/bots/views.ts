import type { ChatItem, PromptRequest, Thread, TurnStatus, UserItem } from '@/features/workspace/types'
import type { Bot, BotNotify, ChannelRequest, Repeat, ScheduleEntry, Trigger } from '@/lib/ipc'
import { aboutOf } from './chats'
import { HANDLE_MAX_CHARS } from './constants'
import type { BotProjectPick, ChatFilter, TriggerRun } from './types'

// The same rule as Rust's `slugify`, so the dialog shows the handle the bot will get (before a `-2` for a clash).
export const botHandle = (name: string) => {
  let slug = ''
  for (const char of name.toLowerCase()) {
    if (/^[a-z0-9]$/.test(char)) slug += char
    else if (slug !== '' && !slug.endsWith('-')) slug += '-'
    if (slug.length >= HANDLE_MAX_CHARS) break
  }
  const trimmed = slug.replace(/^-+|-+$/g, '')
  return trimmed === '' ? 'bot' : trimmed
}

// The same rule as Rust's `free_handle`, so two bots never get one home folder.
export const freeHandle = (name: string, taken: ReadonlyArray<string>) => {
  const base = botHandle(name)
  let handle = base
  for (let number = 2; taken.includes(handle); number += 1) handle = `${base}-${number}`
  return handle
}

export const defaultHomeFolder = (handle: string) => `~/.mood-code/bots/${handle}`

export const botThreadIds = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads.filter((thread) => thread.bot?.botId === botId).map((thread) => thread.id)

type Pending = Readonly<Record<string, ReadonlyArray<unknown> | undefined>>

export const needsYouCount = (threadIds: ReadonlyArray<string>, approvals: Pending, questions: Pending) =>
  threadIds.reduce((sum, id) => sum + (approvals[id]?.length ?? 0) + (questions[id]?.length ?? 0), 0)

// `known` are the workspace's projects: a project removed from Mood Code no longer counts as one of the bot's.
export const pickBotProject = (
  bot: Pick<Bot, 'name' | 'projects'>,
  known: ReadonlyArray<{ id: string; path: string }>,
  asked: string | null
): BotProjectPick => {
  const usable = bot.projects.filter((project) => known.some((candidate) => candidate.id === project.id))
  const names = usable.map((project) => project.name).join(', ')
  if (usable.length === 0)
    return { refusal: `${bot.name} has no projects, so it cannot start workers. The owner adds them in its settings.` }
  if (asked === null) {
    const [only] = usable
    if (only && usable.length === 1) return { project: only }
    return { refusal: `Pass "project" with one of ${bot.name}'s projects: ${names}.` }
  }
  const wanted = asked.trim().toLowerCase()
  const found = usable.find((project) => project.id === asked || project.name.toLowerCase() === wanted)
  return found ? { project: found } : { refusal: `"${asked}" is not one of ${bot.name}'s projects: ${names}.` }
}

// Triggers

// A fire's run starts at the fire time, so the latest run is where the next due time is counted from.
export const triggerAfter = (trigger: Pick<Trigger, 'anchorAt'>, runs: ReadonlyArray<TriggerRun>) =>
  runs.reduce((after, run) => Math.max(after, run.startedAt), trigger.anchorAt)

export const isTriggerLive = (bot: Pick<Bot, 'paused'>, trigger: Pick<Trigger, 'enabled' | 'proposal'>) =>
  trigger.enabled && trigger.proposal === null && !bot.paused

export const triggerEntries = (
  bots: ReadonlyArray<Bot>,
  runs: Readonly<Record<string, ReadonlyArray<TriggerRun> | undefined>>
): Array<ScheduleEntry> =>
  bots.flatMap((bot): Array<ScheduleEntry> => {
    const times = bot.triggers.flatMap((trigger) =>
      trigger.when.type === 'schedule' && trigger.enabled && trigger.proposal === null
        ? [{ id: trigger.id, when: trigger.when, after: triggerAfter(trigger, runs[trigger.id] ?? []) }]
        : []
    )
    return times.length === 0 ? [] : [{ id: bot.id, enabled: !bot.paused, missed: { type: 'run' }, times }]
  })

const pad = (value: number) => String(value).padStart(2, '0')

const ENGLISH_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// For the agent, so it stays English whatever language the app shows.
export const repeatText = (repeat: Repeat) => {
  switch (repeat.type) {
    case 'manual':
      return 'only when run by hand'
    case 'hourly':
      return `every hour at :${pad(repeat.minute)}`
    case 'daily':
      return `every day at ${pad(repeat.hour)}:${pad(repeat.minute)}`
    case 'weekdays':
      return `every weekday at ${pad(repeat.hour)}:${pad(repeat.minute)}`
    case 'minutes':
      return `every ${repeat.every} minutes`
    case 'monthly':
      return `every month on day ${repeat.day} at ${pad(repeat.hour)}:${pad(repeat.minute)}`
    case 'weekly':
      return `every ${repeat.weekdays.map((day) => ENGLISH_DAYS[day] ?? 'week').join(', ')} at ${pad(repeat.hour)}:${pad(repeat.minute)}`
    case 'custom':
      return `on the cron pattern ${repeat.cron}`
  }
}

export type TriggerOccasion =
  | { kind: 'scheduled'; due: string; late: boolean }
  | { kind: 'test' }
  | { kind: 'event'; request: ChannelRequest }

// The agent reads this, so it stays English; the first line says where the request came from, like a source chip.
export const triggerPrompt = (name: string, occasion: TriggerOccasion, prompt: string) => {
  if (occasion.kind === 'event') return occasion.request.prompt
  const when =
    occasion.kind === 'test'
      ? 'a test run started by the owner'
      : `scheduled for ${occasion.due}${occasion.late ? ', running late because this Mac was asleep or Mood Code was closed' : ''}`
  return `[Trigger "${name}" · ${when}]\n\n${prompt}`
}

// Whether later runs of its trigger wait for this one or are skipped.
export const isBlocking = (run: Pick<TriggerRun, 'status' | 'retryAt' | 'isStuck'>, overlap: Trigger['overlap']) =>
  run.status === 'running' ? !(run.isStuck && overlap === 'wait') : run.status === 'queued' && run.retryAt !== null

export type ChatRunState =
  | { state: 'going' }
  | { state: 'gone' }
  | { state: 'ended'; status: TurnStatus; promptId: string; costUsd: number | null; tokens: number | null }

// A run in a chat is one turn of it. Without a record that turn never got going, or quitting cut it off.
export const chatRunState = (
  thread: Pick<Thread, 'items' | 'queue' | 'turnStartedAt' | 'lastTurnStatus'> | undefined,
  runId: string
): ChatRunState => {
  if (!thread) return { state: 'gone' }
  if (thread.queue.some((prompt) => prompt.request?.runId === runId)) return { state: 'going' }
  const prompts = thread.items.filter((item): item is UserItem => item.kind === 'user')
  const prompt = prompts.findLast((item) => item.request?.runId === runId)
  if (!prompt) return { state: 'gone' }
  const isLatest = prompts.at(-1)?.id === prompt.id
  if (!prompt.turn && isLatest && thread.turnStartedAt !== null) return { state: 'going' }
  return {
    state: 'ended',
    status: prompt.turn?.status ?? (isLatest ? (thread.lastTurnStatus ?? 'stopped') : 'failed'),
    promptId: prompt.id,
    costUsd: prompt.turn?.costUsd ?? null,
    tokens: prompt.turn?.tokens ?? null
  }
}

// Channels

const TRIGGER_PREFIX = '[Trigger "'

// A GitHub mention from before requests had chats of their own counts as brought in, not as the owner's.
export const chatFilterOf = (prompt: Pick<UserItem, 'text' | 'request'> | null): Exclude<ChatFilter, 'all'> => {
  if (prompt?.request !== undefined || prompt?.text.startsWith(TRIGGER_PREFIX)) return 'triggers'
  return 'you'
}

export const promptRequestOf = (request: ChannelRequest, trigger: Pick<Trigger, 'name'> | null): PromptRequest => ({
  source: trigger ? 'trigger' : 'github',
  requestId: request.id,
  requester: request.requester,
  asker: request.asker,
  access: request.access,
  reference: aboutOf(request),
  url: request.url,
  text: request.text,
  trigger: trigger?.name ?? null,
  reply: request.reply
})

// What a run's prompt carries. A time that was due works with the trigger's own access, not with the bot's.
export const runRequestOf = (
  trigger: Pick<Trigger, 'name' | 'access'>,
  run: Pick<TriggerRun, 'id' | 'request'>
): PromptRequest => ({
  ...(run.request
    ? promptRequestOf(run.request, trigger)
    : {
        source: 'trigger' as const,
        requestId: null,
        requester: null,
        asker: null,
        access: trigger.access,
        reference: null,
        url: null,
        text: null,
        trigger: trigger.name,
        reply: false
      }),
  runId: run.id
})

// The bot's answer to one prompt: its last reply before the next prompt.
export const turnReply = (items: ReadonlyArray<ChatItem>, promptId: string) => {
  const start = items.findIndex((item) => item.id === promptId)
  if (start === -1) return null
  let reply: string | null = null
  for (const item of items.slice(start + 1)) {
    if (item.kind === 'user') break
    if (item.kind === 'assistant' && item.text.trim() !== '') reply = item.text
  }
  return reply
}

export type ReplyDue = { requestId: string; text: string | null }

// Prompts whose request wants a reply and whose turn has ended; `text` null when the turn did not finish.
export const repliesDue = (items: ReadonlyArray<ChatItem>, posted: ReadonlySet<string>): Array<ReplyDue> =>
  items.flatMap((item): Array<ReplyDue> => {
    // A trigger run posts its own answer, once its last try has ended.
    if (item.kind !== 'user' || !item.turn || !item.request?.reply || item.request.runId !== undefined) return []
    const { requestId } = item.request
    if (requestId === null || posted.has(requestId)) return []
    return [{ requestId, text: item.turn.status === 'done' ? turnReply(items, item.id) : null }]
  })

export const mentionText = (handle: string) => `@${handle}`

export const defaultTriggerLabel = (handle: string) => `bot:${handle}`

// Logins as GitHub allows them, the rule Rust checks on save.
export const isGithubLogin = (login: string) =>
  login.length <= 39 && /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9]))*$/.test(login)

export const repoFromInput = (raw: string) => {
  const trimmed = raw
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
  const bare = trimmed.replace(/^(?:https?:\/\/)?github\.com\//i, '')
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(bare) ? bare : null
}

export const wantsNotice = (notify: BotNotify, needsYou: boolean) =>
  notify === 'all' || (notify === 'needsYou' && needsYou)

// The name Rust keeps a bot's always-allow rules under, `rule_owner` there.
export const ruleOwner = (botId: string) => `bot:${botId}`
