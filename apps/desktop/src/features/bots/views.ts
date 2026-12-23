import type { ChatItem, PromptRequest, Thread, TurnStatus, UserItem } from '@/features/workspace/types'
import type { Access, Bot, BotNotify, ChannelRequest, Repeat, ScheduleEntry, Trigger, WorkIn } from '@/lib/ipc'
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

const isBotChat = (thread: Thread, botId: string) => thread.bot?.role === 'chat' && thread.bot.botId === botId

// A chat archived when the bot moved to another provider is history; the live one has no `archivedAt`.
export const chatOf = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads.find((thread) => isBotChat(thread, botId) && thread.archivedAt === null) ?? null

const activityAt = (thread: Thread) => thread.turnStartedAt ?? thread.lastTurnEndedAt ?? thread.updatedAt

export const workersOf = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads
    .filter((thread) => thread.bot?.role === 'worker' && thread.bot.botId === botId && thread.archivedAt === null)
    .sort((a, b) => activityAt(b) - activityAt(a))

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

const ACCESS_LEVELS: ReadonlyArray<Access> = ['supervised', 'autoEdits', 'auto', 'full']

export const lowerAccess = (a: Access, b: Access) => (ACCESS_LEVELS.indexOf(a) <= ACCESS_LEVELS.indexOf(b) ? a : b)

// A fire's run starts at the fire time, so the latest run is where the next due time is counted from.
export const triggerAfter = (trigger: Pick<Trigger, 'anchorAt'>, runs: ReadonlyArray<TriggerRun>) =>
  runs.reduce((after, run) => Math.max(after, run.startedAt), trigger.anchorAt)

export const isTriggerLive = (bot: Pick<Bot, 'paused'>, trigger: Pick<Trigger, 'enabled'>) =>
  trigger.enabled && !bot.paused

export const triggerEntries = (
  bots: ReadonlyArray<Bot>,
  runs: Readonly<Record<string, ReadonlyArray<TriggerRun> | undefined>>
): Array<ScheduleEntry> =>
  bots.flatMap((bot): Array<ScheduleEntry> => {
    const times = bot.triggers.flatMap((trigger) =>
      trigger.when.type === 'schedule' && trigger.enabled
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

export type RunEnd = { status: TurnStatus; endedAt: number; reason: string | null }

// Null while the run's thread still has work for it: a turn going, a prompt queued, or no turn ended since it began.
export const runEnd = (
  run: Pick<TriggerRun, 'startedAt'>,
  thread: Pick<Thread, 'turnStartedAt' | 'queue' | 'lastTurnEndedAt' | 'lastTurnStatus'> | undefined,
  now: number
): RunEnd | null => {
  if (!thread) return { status: 'failed', endedAt: now, reason: 'its thread was deleted' }
  if (thread.turnStartedAt !== null || thread.queue.length > 0) return null
  if (thread.lastTurnEndedAt === null || thread.lastTurnEndedAt < run.startedAt) return null
  return { status: thread.lastTurnStatus ?? 'failed', endedAt: thread.lastTurnEndedAt, reason: null }
}

type Json = Record<string, unknown>

type Refusal = { refusal: string }

const intArg = (args: Json, key: string, min: number, max: number, fallback: number | null): number | Refusal => {
  const value = args[key]
  if (value === undefined || value === null) {
    return fallback ?? { refusal: `Pass "${key}" (${min}-${max}).` }
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : { refusal: `"${key}" must be a whole number from ${min} to ${max}.` }
}

const isRefusal = (value: unknown): value is Refusal =>
  typeof value === 'object' && value !== null && 'refusal' in value

// The arguments of the bot_trigger_create tool, read into the Automations engine's repeat.
export const repeatFromToolArgs = (args: Json): Repeat | Refusal => {
  const minute = intArg(args, 'minute', 0, 59, 0)
  if (isRefusal(minute)) return minute
  const every = args.every
  if (every === 'hour') return { type: 'hourly', minute }
  if (every === 'cron') {
    const cron = typeof args.cron === 'string' ? args.cron.trim() : ''
    return cron === '' ? { refusal: 'Pass "cron", a 5-field pattern such as 0 9 * * 1-5.' } : { type: 'custom', cron }
  }
  if (every !== 'day' && every !== 'weekday' && every !== 'week') {
    return { refusal: '"every" must be one of hour, day, weekday, week or cron.' }
  }
  const hour = intArg(args, 'hour', 0, 23, null)
  if (isRefusal(hour)) return hour
  if (every === 'day') return { type: 'daily', hour, minute }
  if (every === 'weekday') return { type: 'weekdays', hour, minute }
  const weekday = intArg(args, 'weekday', 0, 6, null)
  if (isRefusal(weekday)) return weekday
  return { type: 'weekly', weekdays: [weekday], hour, minute }
}

export const workInFromToolArgs = (
  bot: Pick<Bot, 'name' | 'projects'>,
  known: ReadonlyArray<{ id: string; path: string }>,
  args: Json
): WorkIn | Refusal => {
  const kind = args.workIn ?? 'chat'
  if (kind === 'chat') return { type: 'chat' }
  if (kind !== 'worktree' && kind !== 'checkout') return { refusal: '"workIn" must be chat, worktree or checkout.' }
  const asked = typeof args.project === 'string' && args.project.trim() !== '' ? args.project : null
  const picked = pickBotProject(bot, known, asked)
  return 'refusal' in picked ? picked : { type: kind, projectId: picked.project.id }
}

// Channels

const TRIGGER_PREFIX = '[Trigger "'

export const chatFilterOf = (prompt: Pick<UserItem, 'text' | 'request'> | null): Exclude<ChatFilter, 'all'> => {
  if (prompt?.request?.source === 'github') return 'github'
  if (prompt?.request?.source === 'trigger' || prompt?.text.startsWith(TRIGGER_PREFIX)) return 'triggers'
  return 'you'
}

const requestReference = (request: Pick<ChannelRequest, 'repo' | 'number'>) =>
  request.number === null ? request.repo : `${request.repo}#${request.number}`

export const promptRequestOf = (request: ChannelRequest, trigger: Pick<Trigger, 'name'> | null): PromptRequest => ({
  source: trigger ? 'trigger' : 'github',
  requestId: request.id,
  requester: request.requester,
  asker: request.asker,
  access: request.access,
  reference: requestReference(request),
  url: request.url,
  text: request.text,
  trigger: trigger?.name ?? null,
  reply: request.reply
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
    if (item.kind !== 'user' || !item.turn || !item.request?.reply) return []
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

// A starter trigger is done with once the bot has a real one of that name.
export const openStarters = (bot: Pick<Bot, 'starterTriggers' | 'triggers'>) =>
  bot.starterTriggers.filter((starter) => !bot.triggers.some((trigger) => trigger.name === starter.name))

export const wantsNotice = (notify: BotNotify, needsYou: boolean) =>
  notify === 'all' || (notify === 'needsYou' && needsYou)
