import { plural, t } from '@lingui/core/macro'
import type { ModelChoice } from '@/features/models/types'
import { useSettings } from '@/features/settings/store'
import { newThreadChoice } from '@/features/threads/utils'
import type { Access } from '@/lib/ipc'
import type { Project } from './types'

export const cleanProjectName = (text: string) => {
  const name = text.trim()
  return name === '' ? null : name
}

export const defaultAccessOf = ({ threadDefaults }: Pick<Project, 'threadDefaults'>): Access =>
  threadDefaults?.access ?? useSettings.getState().access

export const defaultsWithModel = ({ threadDefaults }: Pick<Project, 'threadDefaults'>, choice: ModelChoice) => ({
  ...choice,
  access: threadDefaults?.access ?? choice.access
})

export const defaultsWithAccess = (
  { threadDefaults }: Pick<Project, 'threadDefaults'>,
  access: Access
): ModelChoice => ({ ...(threadDefaults ?? newThreadChoice()), access })

export const removeProjectQuestion = ({ name }: Pick<Project, 'name'>, threads: number) => ({
  title: t`Remove ${name}?`,
  text:
    threads === 0
      ? t`The folder stays on disk.`
      : plural(threads, {
          one: 'Its # thread is removed from Mood Code. The folder stays on disk.',
          other: 'Its # threads are removed from Mood Code. The folder stays on disk.'
        })
})
