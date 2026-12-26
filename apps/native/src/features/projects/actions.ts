import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { ProjectChange, ProjectView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { errorMessage, request } from '@/connection/session'
import { refreshThreads } from '@/connection/sync'
import { tellFailure } from '@/features/looks/tell-failure'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { useThreads } from '@/stores/threads'

export async function changeProject(projectId: string, change: ProjectChange) {
  try {
    const { project } = await request({ type: 'changeProject', projectId, change })
    useThreads.setState(({ projects }) => ({
      projects: projects.map((one) => (one.id === projectId ? project.project : one))
    }))
    return project
  } catch (error) {
    await tellFailure(i18n._(msg`Could not change the project`), error, refreshThreads)
    return null
  }
}

export async function setHidden(project: ProjectView, hidden: boolean) {
  void Haptics.selectionAsync()
  const { id, name } = project
  if (hidden) {
    if (await changeProject(id, { type: 'hidden', hidden: true }))
      showToast('success', i18n._(msg`“${name}” is hidden`), i18n._(msg`Find it again under Hidden projects.`))
    return
  }
  if (project.hidden) await changeProject(id, { type: 'hidden', hidden: false })
  if (project.archived) await changeProject(id, { type: 'archived', archived: false })
}

export async function addFolder(path: string, environmentId: string | null) {
  try {
    const result = await request({ type: 'addProject', path, ...(environmentId !== null && { environmentId }) })
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    await refreshThreads().catch(() => undefined)
    return result
  } catch (error) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    Alert.alert(i18n._(msg`Could not add the project`), errorMessage(error))
    return null
  }
}
