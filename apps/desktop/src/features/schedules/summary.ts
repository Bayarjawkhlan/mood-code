import { t } from '@lingui/core/macro'
import { baseName } from '@/features/files/paths'
import { formatDateTime } from '@/lib/dates'
import type { AutomationWhen, Repeat } from '@/lib/ipc'
import { eventLabel, repeatLabel, repoNames } from './labels'
import type { Schedule } from './types'

// One part of the sentence per trigger, written to be read after a comma or at its start.
const occasion = (when: AutomationWhen, schedules: ReadonlyArray<Pick<Schedule, 'id' | 'name'>>) => {
  switch (when.type) {
    case 'schedule':
      return repeatText(when.repeat)
    case 'once': {
      const time = formatDateTime(when.at)
      return t`once on ${time}`
    }
    case 'github': {
      const event = eventLabel(when.event)
      const repos = repoNames(when.repos)
      return repos === '' ? t`on GitHub (${event})` : t`on GitHub (${event} in ${repos})`
    }
    case 'webCall':
      return t`on a web call`
    case 'after': {
      const name = schedules.find((schedule) => schedule.id === when.scheduleId)?.name ?? t`a deleted automation`
      switch (when.outcome) {
        case 'finished':
          return t`after ${name}`
        case 'succeeded':
          return t`after ${name} succeeded`
        case 'failed':
          return t`after ${name} failed`
      }
    }
  }
}

// Weekday names keep their capital inside a sentence.
const repeatText = (repeat: Repeat) => {
  const label = repeatLabel(repeat)
  return repeat.type === 'custom' || repeat.type === 'weekly'
    ? label
    : `${label.charAt(0).toLocaleLowerCase()}${label.slice(1)}`
}

const capitalized = (text: string) => `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}`

export type Summarized = Pick<Schedule, 'id' | 'name' | 'folder' | 'workspace'> & {
  triggers: ReadonlyArray<{ when: AutomationWhen }>
}

// "Weekdays at 9:00, Claude runs “Review pull requests” in cors, in its own worktree."
export const scheduleSentence = (
  schedule: Summarized,
  agent: string,
  schedules: ReadonlyArray<Pick<Schedule, 'id' | 'name'>>
) => {
  const name = schedule.name.trim() || t`Untitled`
  const folder = schedule.folder === null ? null : baseName(schedule.folder)
  const occasions = schedule.triggers.map((trigger) => occasion(trigger.when, schedules))
  const when = capitalized(occasions.length === 0 ? t`when you start it` : occasions.join(t` or `))
  if (folder === null || schedule.workspace === 'none') return t`${when}, ${agent} runs “${name}” without a project.`
  return schedule.workspace === 'worktree'
    ? t`${when}, ${agent} runs “${name}” in ${folder}, in its own worktree.`
    : t`${when}, ${agent} runs “${name}” in ${folder}, in the project’s own folder.`
}
