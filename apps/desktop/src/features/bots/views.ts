import type { ChatItem, PromptRequest, Thread, TurnStatus, UserItem } from '@/features/workspace/types'
import type {
  Bot,
  BotNotify,
  ChannelRequest,
  ConnectionService,
  PullWords,
  Repeat,
  ScheduleEntry,
  Trigger,
  WorkEnd,
  WorkHold
} from '@/lib/ipc'
import { referenceOf } from './chats'
import type { BotProjectPick, ChatFilter, TriggerRun } from './types'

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

// What the Automations page lists: a GitHub trigger shows on the bot's page only.
export const scheduleTriggers = (bots: ReadonlyArray<Bot>) =>
  bots.flatMap((bot) =>
    bot.triggers.filter((trigger) => trigger.when.type === 'schedule').map((trigger) => ({ bot, trigger }))
  )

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

// Something that happened, as opposed to a time that was due or a run started by hand.
export const isEventRun = ({ kind }: Pick<TriggerRun, 'kind'>) => kind !== 'schedule' && kind !== 'test'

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

export const TRIGGER_PREFIX = '[Trigger "'

// A GitHub mention from before requests had chats of their own counts as brought in, not as the owner's.
export const chatFilterOf = (prompt: Pick<UserItem, 'text' | 'request'> | null): Exclude<ChatFilter, 'all'> => {
  if (prompt?.request !== undefined || prompt?.text.startsWith(TRIGGER_PREFIX)) return 'triggers'
  return 'you'
}

export const promptRequestOf = (request: ChannelRequest, trigger: Pick<Trigger, 'name'> | null): PromptRequest => ({
  source: request.source ?? (trigger ? 'trigger' : 'github'),
  requestId: request.id,
  requester: request.requester,
  asker: request.asker,
  access: request.access,
  reference: referenceOf(request),
  url: request.url,
  text: request.text,
  trigger: trigger?.name ?? null,
  reply: request.reply,
  ...(request.source !== undefined && { personId: request.personId, noPush: true })
})

// What a run's prompt carries. A time that was due works with the trigger's own access, not with the bot's.
export const runRequestOf = (
  trigger: Pick<Trigger, 'name' | 'access' | 'pullRequestsIn'>,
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
  ...(trigger.pullRequestsIn !== null && { noPush: true }),
  runId: run.id
})

const PULL_WORDS = /<pull-request>([\s\S]*?)<\/pull-request>/g

// For the agent. Its Git refuses a push in these runs, so it has to know who pushes.
export const pushNote = (trigger: Pick<Trigger, 'workIn' | 'pullRequestsIn'>, run: Pick<TriggerRun, 'request'>) => {
  if (trigger.workIn.type === 'chat') return ''
  if (trigger.pullRequestsIn !== null)
    return `

Do not push, do not open a pull request, and stay on the branch you are on. Once you have finished, Mood Code puts the files you changed into one commit on a branch of its own and opens a draft pull request with it.
When you changed files, end your last message with the words for that pull request. Mood Code takes them out of your answer:
<pull-request>
The title on the first line
The text below it, in Markdown
</pull-request>`
  return run.request?.source === undefined ? '' : '\n\nDo not push and do not open a pull request. Only the owner does.'
}

// Takes the words for the pull request out of the bot's last message.
export const splitReply = (reply: string | null): { reply: string | null; words: PullWords | null } => {
  const written = [...(reply ?? '').matchAll(PULL_WORDS)].at(-1)?.[1]?.trim()
  if (reply === null || written === undefined) return { reply, words: null }
  const [title = '', ...text] = written.split('\n')
  const rest = reply.replace(PULL_WORDS, '').trim()
  return {
    reply: rest === '' ? null : rest,
    words: title.trim() === '' ? null : { title: title.trim(), text: text.join('\n').trim() }
  }
}

const holdReply = (hold: WorkHold) => {
  switch (hold.kind) {
    case 'startNotPublished':
      return 'I started from a commit that is not on GitHub yet, so there is no pull request.'
    case 'runsOnGithub':
      return 'My changes touch workflow files or something else a build service runs by itself, so there is no pull request.'
    case 'tooMany': {
      const { limit } = hold
      return `I changed more than ${limit} files, the most a pull request of mine can have, so there is none.`
    }
    case 'tooLarge':
      return 'My changes are too large, so there is no pull request. A file can have 10 MB and all of them 50 MB.'
    case 'secret':
    case 'ownersFile':
    case 'secretInWords':
      return 'My changes have something in them that looks private, so there is no pull request.'
    case 'noRecord':
    case 'otherBranch':
    case 'filter':
    case 'ignoreList':
    case 'notPlain':
    case 'nested':
      return 'I could not open the draft pull request. My owner sees the reason in Mood Code.'
  }
}

// Posted where the request came from, so in English and without names of files or folders.
export const noteOfWork = (end: WorkEnd, wantsPullRequest: boolean) => {
  if (end.pullRequest !== null) return `Draft pull request: ${end.pullRequest}`
  if (!wantsPullRequest) return null
  if (end.hold !== null) return `${holdReply(end.hold)} The work is still on my owner’s computer.`
  if (end.problem !== null) return 'I could not open the draft pull request. My owner sees the reason in Mood Code.'
  return null
}

// The channels of these triggers that Slack's app is not in any more, for a sentence.
export const leftChannels = (
  triggers: ReadonlyArray<Pick<Trigger, 'when' | 'enabled'>>,
  left: ReadonlyArray<string> = []
) => {
  const names = triggers.flatMap(({ when, enabled }) =>
    when.type === 'slack' && enabled
      ? when.channels.filter(({ id }) => left.includes(id)).map(({ name }) => `#${name.replace(/^#/, '')}`)
      : []
  )
  return [...new Set(names)].join(', ')
}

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

export const spotsOf = (bot: Bot, service: ConnectionService) => {
  const names = bot.triggers.flatMap(({ enabled, proposal, when }) => {
    if (!enabled || proposal !== null) return []
    if (service === 'linear') return when.type === 'linear' ? when.teams.map(({ name }) => name) : []
    return when.type === 'slack' ? when.channels.map(({ name }) => `#${name}`) : []
  })
  return [...new Set(names)]
}
