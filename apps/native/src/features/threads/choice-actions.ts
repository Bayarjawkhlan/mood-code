import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { AccessLevel, ModelPick, ThreadChoice } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { errorMessage, request } from '@/connection/session'
import { confirmFullAccess } from '@/features/security/confirm-full-access'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { setChoice, useComposer, withModel } from '@/stores/composer'
import { useThreads } from '@/stores/threads'

async function change(
  threadId: string,
  patch: { model: ModelPick } | { access: AccessLevel },
  optimistic: (choice: ThreadChoice) => ThreadChoice
) {
  const before = useComposer.getState().choices[threadId]
  if (!before) return
  setChoice(threadId, optimistic(before))
  try {
    const { choice } = await request({ type: 'setThreadChoice', threadId, ...patch })
    setChoice(threadId, choice)
    if (useThreads.getState().threads[threadId]?.status === 'running')
      showToast('success', i18n._(msg`Changed`), i18n._(msg`It applies from the next turn.`))
  } catch (error) {
    setChoice(threadId, before)
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    Alert.alert(i18n._(msg`Could not change the thread`), errorMessage(error))
  }
}

export function changeModel(threadId: string, model: ModelPick) {
  return change(threadId, { model }, (choice) => withModel(choice, model))
}

export async function changeAccess(threadId: string, access: AccessLevel) {
  const isAllowed =
    access !== 'full' ||
    (await confirmFullAccess(
      i18n._(msg`Give this thread full access?`),
      i18n._(msg`The agent will run commands and change files without asking. Use it only in projects you trust.`)
    ))
  if (isAllowed) await change(threadId, { access }, (choice) => ({ ...choice, access }))
}
