import { MAX_RETRIES } from '@/features/schedules/constants'
import { parseWhen } from '@/features/schedules/parse'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import type { Bot, Repeat, Spot, StarterTrigger, Trigger, TriggerDraft, TriggerWhen, WorkIn } from '@/lib/ipc'
import { isRecord, parseList } from '@/lib/parse'
import type { TriggerForm } from './types'
import { defaultTriggerLabel } from './views'

const DEFAULT_REPEAT: Repeat = { type: 'weekdays', hour: 9, minute: 0 }

type GithubWhen = TriggerForm['github']

const labelFilter = (bot: Bot) => ({
  field: 'label' as const,
  op: 'is' as const,
  value: defaultTriggerLabel(bot.handle)
})

const newGithub = (event: GithubWhen['event'], bot: Bot): GithubWhen => ({
  type: 'github',
  event,
  repos: bot.github.repos,
  filters: event === 'issueLabeled' ? [labelFilter(bot)] : []
})

// Issue labeled needs a label to look for, so it starts with the bot's own.
export const withLabel = (bot: Bot, github: GithubWhen): GithubWhen => {
  const isMissing = github.event === 'issueLabeled' && !github.filters.some((filter) => filter.field === 'label')
  return isMissing ? { ...github, filters: [...github.filters, labelFilter(bot)] } : github
}

// Something other people can set off starts at the lowest access.
export const defaultsFor = (whenKind: TriggerForm['whenKind'], bot: Bot): Pick<TriggerForm, 'access' | 'overlap'> =>
  whenKind === 'schedule' ? { access: bot.accessOwner, overlap: 'skip' } : { access: 'supervised', overlap: 'wait' }

const newLinear = (bot: Bot): TriggerForm['linear'] => ({
  type: 'linear',
  event: 'labelAdded',
  teams: [],
  label: defaultTriggerLabel(bot.handle)
})

export const triggerForm = (bot: Bot, trigger: Trigger | null, starter: StarterTrigger | null): TriggerForm => {
  const from = trigger ?? starter
  const whenKind = from?.when.type ?? 'schedule'
  return {
    name: from?.name ?? '',
    whenKind,
    repeat: from?.when.type === 'schedule' ? from.when.repeat : DEFAULT_REPEAT,
    github:
      trigger?.when.type === 'github'
        ? trigger.when
        : newGithub(starter?.when.type === 'github' ? starter.when.event : 'ciFailed', bot),
    linear: trigger?.when.type === 'linear' ? trigger.when : newLinear(bot),
    slack: trigger?.when.type === 'slack' ? trigger.when : { type: 'slack', channels: [] },
    prompt: from?.prompt ?? '',
    workIn: trigger?.workIn ?? { type: 'chat' },
    ...(trigger ? { access: trigger.access, overlap: trigger.overlap } : defaultsFor(whenKind, bot)),
    enabled: trigger?.enabled ?? true,
    retries: trigger?.retries ?? 0,
    opensPullRequests: trigger != null && trigger.pullRequestsIn !== null
  }
}

const whenOf = ({ whenKind, repeat, github, linear, slack }: TriggerForm): TriggerWhen => {
  switch (whenKind) {
    case 'schedule':
      return { type: 'schedule', repeat }
    case 'github':
      return github
    case 'linear':
      return linear.event === 'labelAdded' ? { ...linear, label: linear.label ?? '' } : { ...linear, label: null }
    case 'slack':
      return slack
  }
}

// A draft pull request needs a branch of its own, and a bot that commits.
export const mayOpenPullRequests = (bot: Pick<Bot, 'commitsWork'>, { workIn }: Pick<TriggerForm, 'workIn'>) =>
  bot.commitsWork && workIn.type === 'worktree'

// Where the trigger opens them already. For another project the owner turns it on again.
export const pinnedRepository = (trigger: Trigger | null, { workIn }: Pick<TriggerForm, 'workIn'>) =>
  trigger !== null && JSON.stringify(trigger.workIn) === JSON.stringify(workIn) ? trigger.pullRequestsIn : null

export const draftOfForm = (form: TriggerForm, repository: string | null): TriggerDraft => {
  const { name, prompt, workIn, access, enabled, overlap, retries } = form
  const opensPullRequests = form.opensPullRequests && workIn.type === 'worktree'
  const pullRequestsIn = opensPullRequests ? repository : null
  return {
    name,
    when: whenOf(form),
    prompt,
    workIn,
    access,
    enabled,
    overlap,
    retries,
    opensPullRequests,
    pullRequestsIn
  }
}

export const isSameForm = (one: TriggerForm, other: TriggerForm) => JSON.stringify(one) === JSON.stringify(other)

// Under which a trigger's unsaved edits are kept. A new one from a starter is apart from one started empty.
export const triggerKey = (trigger: Trigger | null, starter: StarterTrigger | null) => {
  if (trigger) return trigger.id
  return starter ? `new:${starter.name}` : 'new'
}

export const isNewKey = (key: string) => key === 'new' || key.startsWith('new:')

const parseGithub = (raw: unknown): GithubWhen | null => {
  if (!isRecord(raw) || !Array.isArray(raw.repos)) return null
  // A form that is still being filled in has no repository, which `parseWhen` refuses.
  const when = parseWhen({ ...raw, repos: ['owner/name'] })
  return when?.type === 'github' ? { ...when, repos: raw.repos.filter((repo) => typeof repo === 'string') } : null
}

const parseRepeat = (raw: unknown) => {
  const when = parseWhen({ type: 'schedule', repeat: raw })
  return when?.type === 'schedule' ? when.repeat : null
}

const parseWorkIn = (raw: unknown): WorkIn | null => {
  if (!isRecord(raw)) return null
  if (raw.type === 'chat') return { type: 'chat' }
  return (raw.type === 'worktree' || raw.type === 'checkout') && typeof raw.projectId === 'string'
    ? { type: raw.type, projectId: raw.projectId }
    : null
}

const parseSpot = (raw: unknown): Spot | null =>
  isRecord(raw) && typeof raw.id === 'string' && typeof raw.name === 'string' ? { id: raw.id, name: raw.name } : null

const parseLinear = (raw: unknown): TriggerForm['linear'] | null => {
  if (!isRecord(raw)) return null
  const event = pick(raw.event, ['labelAdded', 'mentioned'])
  const label = typeof raw.label === 'string' ? raw.label : null
  return event ? { type: 'linear', event, teams: parseList(raw.teams, parseSpot), label } : null
}

const parseSlack = (raw: unknown): TriggerForm['slack'] | null =>
  isRecord(raw) ? { type: 'slack', channels: parseList(raw.channels, parseSpot) } : null

const pick = <T extends string>(raw: unknown, options: ReadonlyArray<T>) => options.find((option) => option === raw)

export const parseTriggerForm = (raw: unknown): Partial<TriggerForm> | null => {
  if (!isRecord(raw)) return null
  const access = ACCESS_OPTIONS.find((option) => option.id === raw.access)?.id
  const whenKind = pick(raw.whenKind, ['schedule', 'github', 'linear', 'slack'])
  const overlap = pick(raw.overlap, ['skip', 'wait', 'parallel'])
  const repeat = parseRepeat(raw.repeat)
  const github = parseGithub(raw.github)
  const linear = parseLinear(raw.linear)
  const slack = parseSlack(raw.slack)
  const workIn = parseWorkIn(raw.workIn)
  const { name, prompt, enabled, retries, opensPullRequests } = raw
  const form: Partial<TriggerForm> = {
    ...(typeof name === 'string' && { name }),
    ...(typeof prompt === 'string' && { prompt }),
    ...(typeof enabled === 'boolean' && { enabled }),
    ...(typeof retries === 'number' &&
      Number.isInteger(retries) &&
      retries >= 0 &&
      retries <= MAX_RETRIES && { retries }),
    ...(access && { access }),
    ...(whenKind && { whenKind }),
    ...(overlap && { overlap }),
    ...(repeat && { repeat }),
    ...(github && { github }),
    ...(linear && { linear }),
    ...(slack && { slack }),
    ...(typeof opensPullRequests === 'boolean' && { opensPullRequests }),
    ...(workIn && { workIn })
  }
  return Object.keys(form).length === 0 ? null : form
}
