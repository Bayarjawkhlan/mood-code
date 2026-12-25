import type { AutomationDraft, AutomationPlace } from '@mood-code/protocol'
import {
  MAX_AUTOMATION_DESCRIPTION_CHARS,
  MAX_AUTOMATION_FILTERS,
  MAX_AUTOMATION_FILTER_CHARS,
  MAX_AUTOMATION_INSTRUCTIONS_CHARS,
  MAX_AUTOMATION_NAME_CHARS,
  MAX_AUTOMATION_REPOS,
  MAX_AUTOMATION_TRIGGERS
} from '@mood-code/protocol'
import { repoFromInput } from '@/features/bots/views'
import type { ModelChoice } from '@/features/models/types'
import { MAX_RETRIES, MAX_TIME_LIMIT, MIN_TIME_LIMIT, MISSED_HOURS_MAX } from '@/features/schedules/constants'
import { parseWhen } from '@/features/schedules/parse'
import type { DraftTrigger, ScheduleDraft } from '@/features/schedules/types'
import { choiceProvider } from '@/features/threads/utils'
import type { Project } from '@/features/workspace/types'
import type { AutomationWhen, Environment } from '@/lib/ipc'
import { nextChoice } from './choice-views'
import type { Offered } from './choice-views'
import { MAX_ONCE_AHEAD_MS } from './constants'
import { isLocal } from './desktop'

export type DraftContext = {
  // What the phone cannot see stays as it is here: the check command, and a folder that is no project.
  base: ScheduleDraft
  projects: ReadonlyArray<Project>
  environments: ReadonlyArray<Environment>
  offered: Omit<Offered, 'agent' | 'canChangeAccess'>
  now: number
  newId: () => string
}

export type ReadDraft = { ok: true; draft: ScheduleDraft } | { ok: false; message: string }

class Refusal extends Error {}

const refuse = (message: string): never => {
  throw new Refusal(message)
}

const isWhole = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max

const textIn = (text: string, max: number, name: string) =>
  text.length <= max ? text : refuse(`${name} can have at most ${max} characters.`)

const folderOf = (place: AutomationPlace, { base, projects }: DraftContext) => {
  switch (place.type) {
    case 'noFolder':
      return null
    case 'project': {
      const project = projects.find((candidate) => candidate.id === place.projectId && isLocal(candidate))
      return project?.path ?? refuse('An automation can only work in a project of this computer.')
    }
    case 'folder':
      return place.path === base.folder ? base.folder : refuse('Pick a project for it to work in.')
  }
}

const checkedWhen = (when: AutomationWhen, now: number) => {
  switch (when.type) {
    case 'once':
      return isWhole(when.at, 0, now + MAX_ONCE_AHEAD_MS) ? when : refuse('That time is not valid.')
    case 'schedule':
      if (when.repeat.type === 'custom' && when.repeat.cron.length > 100) refuse('That cron pattern is too long.')
      return when
    case 'github': {
      if (when.repos.length > MAX_AUTOMATION_REPOS) refuse(`At most ${MAX_AUTOMATION_REPOS} repositories.`)
      if (when.repos.some((repo) => repoFromInput(repo) !== repo)) refuse('A repository is written as owner/name.')
      if (when.filters.length > MAX_AUTOMATION_FILTERS) refuse(`At most ${MAX_AUTOMATION_FILTERS} conditions.`)
      for (const { field, op, value } of when.filters) {
        if (value.length > MAX_AUTOMATION_FILTER_CHARS) refuse('That condition is too long.')
        if (field === 'draft' && !((op === 'is' || op === 'isNot') && (value === 'true' || value === 'false'))) {
          refuse('A draft condition is true or false.')
        }
      }
      return when
    }
    case 'webCall':
    case 'after':
      return when
  }
}

const triggersOf = (input: AutomationDraft, { now, newId }: DraftContext) => {
  if (input.triggers.length > MAX_AUTOMATION_TRIGGERS) refuse(`At most ${MAX_AUTOMATION_TRIGGERS} triggers.`)
  const triggers = input.triggers.map(({ id, when }): DraftTrigger => {
    // A trigger on GitHub without a repository is still being filled in, which `draftProblem` says better.
    const isUnfinished = when.type === 'github' && when.repos.length === 0
    const parsed = parseWhen(isUnfinished ? { ...when, repos: ['-'] } : when) ?? refuse('A trigger is not valid.')
    const read = isUnfinished && parsed.type === 'github' ? { ...parsed, repos: [] } : parsed
    if (id !== undefined && (id === '' || id.length > 128)) refuse('A trigger is not valid.')
    return { id: id ?? newId(), when: checkedWhen(read, now) }
  })
  if (new Set(triggers.map(({ id }) => id)).size !== triggers.length) refuse('Two triggers have the same id.')
  if (triggers.filter(({ when }) => when.type === 'webCall').length > 1) refuse('It can have one web call.')
  return triggers
}

const choiceOf = ({ choice: pick, access }: AutomationDraft, { base, offered }: DraftContext): ModelChoice => {
  const { choice } = base
  const isKept = pick.providerId === choice.instanceId && pick.model === choice.model && pick.effort === choice.effort
  const next = nextChoice(
    choice,
    { access, ...(!isKept && { model: pick }) },
    { ...offered, agent: choiceProvider(choice), canChangeAccess: true }
  )
  return next.ok ? next.choice : refuse(next.message)
}

const runsOnOf = ({ runsOn }: AutomationDraft, { base, environments }: DraftContext) => {
  if (runsOn === null || runsOn === base.runsOn) return runsOn
  const environment = environments.find((candidate) => candidate.id === runsOn)
  if (!environment) return refuse('That computer is not connected to this one.')
  return environment.via === 'ssh' ? runsOn : refuse(`${environment.name} needs SSH to run an automation.`)
}

export const readAutomationDraft = (input: AutomationDraft, context: DraftContext): ReadDraft => {
  try {
    const { missed, retries, timeLimitMinutes, workspace } = input
    const folder = folderOf(input.place, context)
    if ((folder === null) !== (workspace === 'none')) refuse('Say where in the project it works.')
    if (!isWhole(retries, 0, MAX_RETRIES)) refuse(`It can try again at most ${MAX_RETRIES} times.`)
    if (timeLimitMinutes !== null && !isWhole(timeLimitMinutes, MIN_TIME_LIMIT, MAX_TIME_LIMIT)) {
      refuse(`The time limit is ${MIN_TIME_LIMIT} to ${MAX_TIME_LIMIT} minutes.`)
    }
    if (missed.type === 'within' && !isWhole(missed.hours, 1, MISSED_HOURS_MAX)) refuse('Those hours are not valid.')
    return {
      ok: true,
      draft: {
        name: textIn(input.name, MAX_AUTOMATION_NAME_CHARS, 'The name'),
        description: textIn(input.description, MAX_AUTOMATION_DESCRIPTION_CHARS, 'The description'),
        instructions: textIn(input.instructions, MAX_AUTOMATION_INSTRUCTIONS_CHARS, 'The instructions'),
        folder,
        workspace,
        runsOn: runsOnOf(input, context),
        choice: choiceOf(input, context),
        triggers: triggersOf(input, context),
        missed,
        overlap: input.overlap,
        check: context.base.check,
        retries,
        timeLimitMinutes,
        session: input.session,
        ifAsked: input.ifAsked,
        tell: input.tell
      }
    }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, message: error.message }
    throw error
  }
}
