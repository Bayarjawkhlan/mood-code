import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { RewoundPrompt, ThreadSummary } from '@mood-code/protocol'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'

import { errorMessage, request } from '@/connection/session'
import { type PromptOption, promptOptions } from '@/features/chat/prompt-options'
import type { UserItem } from '@/features/chat/utils'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { fork, withProgress } from '@/features/threads/thread-actions'
import { type SheetAction, showActions } from '@/lib/action-sheet'
import { openThread } from '@/lib/open-thread'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { useThreads } from '@/stores/threads'

type Rewind = {
  threadId: string
  itemId: string
  // The desktop gives back only the owner's own prompt, never one that someone else asked for.
  comesBack: boolean
  restoreFiles: boolean
  onPrompt: (prompt: RewoundPrompt) => void
}

async function rewind({ threadId, itemId, restoreFiles, onPrompt }: Omit<Rewind, 'comesBack'>) {
  if (restoreFiles && !(await confirmIdentity(i18n._(msg`Restore the files`)))) return
  try {
    const { prompt, filesRestored, filesProblem } = await withProgress(
      restoreFiles ? i18n._(msg`Restoring the files…`) : i18n._(msg`Rewinding…`),
      i18n._(msg`This can take a moment.`),
      request({ type: 'rewindThread', threadId, itemId, restoreFiles })
    )
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    if (prompt) onPrompt(prompt)
    if (filesProblem) Alert.alert(i18n._(msg`The chat went back, the files did not`), filesProblem)
    else if (filesRestored)
      showToast('success', i18n._(msg`Files restored`), i18n._(msg`They are as they were before that message.`))
    if (prompt && (prompt.textTruncated || prompt.imagesOmitted > 0))
      Alert.alert(
        i18n._(msg`Not all of the message came back`),
        i18n._(msg`It was too large for the phone. Check its text and images before you send it again.`)
      )
  } catch (error) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    Alert.alert(i18n._(msg`Could not rewind`), errorMessage(error))
  }
}

function confirmRewind(option: Exclude<PromptOption, 'fork'>, target: Omit<Rewind, 'restoreFiles'>) {
  const run = (restoreFiles: boolean) => () => void rewind({ ...target, restoreFiles })
  switch (option) {
    case 'rewind':
      return showActions(
        i18n._(msg`Rewind to before this message?`),
        [{ label: i18n._(msg`Rewind`), destructive: true, onPress: run(false) }],
        target.comesBack
          ? i18n._(
              msg`This message and everything after it leave the chat, and its text goes back into the message box. The files stay as they are now.`
            )
          : i18n._(
              msg`This message and everything after it leave the chat. Its text does not go into the message box, because you did not write it here. The files stay as they are now.`
            )
      )
    case 'rewindFiles':
      return showActions(
        i18n._(msg`Rewind and restore the files?`),
        [{ label: i18n._(msg`Rewind and restore`), destructive: true, onPress: run(true) }],
        i18n._(
          msg`This message and everything after it leave the chat. The project’s files go back to how they were before it, and changes made since then are lost, also ones you made yourself.`
        )
      )
    case 'files':
      return showActions(
        i18n._(msg`Restore the files?`),
        [{ label: i18n._(msg`Restore files`), destructive: true, onPress: run(true) }],
        i18n._(
          msg`The project’s files go back to how they were before this message. Changes made since then are lost, also ones you made yourself. The chat stays: this agent can’t take its conversation back.`
        )
      )
  }
}

const LABELS: Record<PromptOption, ReturnType<typeof msg>> = {
  rewind: msg`Rewind to here`,
  rewindFiles: msg`Rewind and restore files`,
  files: msg`Restore files`,
  fork: msg`Fork from here`
}

export function showPromptActions(thread: ThreadSummary, item: UserItem, onPrompt: (prompt: RewoundPrompt) => void) {
  const text = item.request?.text ?? item.text
  const comesBack = item.request === undefined
  const allowed = thread.bot?.role === 'look' ? undefined : thread.actions
  const running = useThreads.getState().threads[thread.id]?.status === 'running'
  const options = promptOptions(allowed, item.actions, running)
  const waiting = running && promptOptions(allowed, item.actions, false).length > options.length
  const actions = options.map((option): SheetAction => ({
    label: i18n._(LABELS[option]),
    onPress: () => {
      if (option === 'fork') void fork(thread, item.id, openThread)
      else confirmRewind(option, { threadId: thread.id, itemId: item.id, comesBack, onPrompt })
    }
  }))
  void Haptics.selectionAsync()
  showActions(
    text.replace(/\s+/g, ' ').slice(0, 80),
    [{ label: i18n._(msg`Copy`), onPress: () => void Clipboard.setStringAsync(text) }, ...actions],
    waiting ? i18n._(msg`Rewinding is possible again when this turn ends.`) : undefined
  )
}
