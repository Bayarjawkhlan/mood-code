import { Alert } from 'react-native'

import { msg, plural } from '@lingui/core/macro'
import type { IssueDetailView, IssueRef } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'

import { requestOnce } from '@/connection/once'
import { tellFailure } from '@/features/jobs/request'
import { showActions } from '@/lib/action-sheet'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { draftOf, keepDraft } from '@/stores/drafts'
import { issueKey, useIssues } from '@/stores/issues'
import { useThreads } from '@/stores/threads'

const added = (count: number) => i18n._(msg`${plural(count, { one: '# job added', other: '# jobs added' })}`)

// Resolves to the issues that were not added, or null when it is not known.
export async function addIssuesAsJobs(issues: IssueRef[], projectId: string): Promise<IssueRef[] | null> {
  try {
    const { jobIds, already, failed, problem } = await requestOnce({ type: 'addJobsFromIssues', issues, projectId })
    const parts = [
      jobIds.length > 0 ? i18n._(msg`They wait in Pending until you queue or start them.`) : null,
      already > 0
        ? i18n._(msg`${plural(already, { one: '# issue has a job already.', other: '# issues have a job already.' })}`)
        : null
    ].filter((part) => part !== null)
    if (failed.length > 0) {
      const count = failed.length
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
      Alert.alert(
        i18n._(msg`${plural(count, { one: '# issue was not added', other: '# issues were not added' })}`),
        [problem, jobIds.length > 0 ? added(jobIds.length) : null, ...parts].filter(Boolean).join('\n')
      )
      return failed
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    showToast('success', jobIds.length > 0 ? added(jobIds.length) : i18n._(msg`Nothing new to add`), parts.join(' '))
    return []
  } catch (error) {
    await tellFailure(i18n._(msg`Not added`), error)
    return null
  }
}

// A Linear team need not belong to a project here, and then the user says where the jobs go.
export function withProject(projectId: string | null, run: (projectId: string) => void) {
  if (projectId !== null) return run(projectId)
  const projects = useThreads.getState().projects.filter((project) => !project.archived)
  showActions(
    i18n._(msg`Which project are they for?`),
    projects.map(({ id, name }) => ({ label: name, onPress: () => run(id) }))
  )
}

export function projectOfIssue(ref: IssueRef): string | null {
  if (ref.type === 'github') return ref.projectId
  const { sources, list } = useIssues.getState()
  const teamId = list?.key.match(/"linear:([^"]+)"/)?.[1]
  return sources?.teams.find((team) => team.id === teamId)?.projectId ?? null
}

export function startThreadFrom({ issue, own, prompt }: IssueDetailView, projectId: string | null) {
  const key = `issue:${issueKey(issue.ref)}`
  if (draftOf(key).text === '') keepDraft(key, { text: prompt, images: [] })
  const textBy = own ? undefined : (issue.author ?? i18n._(msg`somebody else`))
  router.push({
    pathname: '/new-thread',
    params: { draft: key, ...(projectId !== null && { projectId }), ...(textBy !== undefined && { textBy }) }
  })
}
