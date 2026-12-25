import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { Command, ResultFor } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { errorMessage, isUnanswered, request } from '@/connection/session'
import { refreshJobs } from '@/connection/sync'
import { i18n } from '@/locales/i18n'
import { useConnection } from '@/stores/connection'

// The desktop itself takes up to 60 s for what has to ask git, GitHub or Linear first.
export const SLOW_TIMEOUT_MS = 65_000

type OnceCommand = Extract<
  Command,
  {
    type: 'addJobs' | 'addJobFollowUps' | 'copyJob' | 'addJobsFromIssues' | 'queueJob' | 'undoJobMove' | 'actOnJob'
  }
>

const RECONNECT_MS = 8000
const randomPart = () => Math.random().toString(36).slice(2, 12)

function connectedAgain() {
  const isConnected = () => useConnection.getState().status.kind === 'connected'
  if (isConnected()) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    const finish = (connected: boolean) => {
      clearTimeout(timer)
      stop()
      resolve(connected)
    }
    const timer = setTimeout(() => finish(false), RECONNECT_MS)
    const stop = useConnection.subscribe(() => {
      if (isConnected()) finish(true)
    })
  })
}

// Call it once per tap. Asked again with the same id, the desktop gives its first answer and does nothing twice.
export async function requestOnce<C extends OnceCommand>(command: C): Promise<ResultFor<C['type']>> {
  const asked = { ...command, requestId: `${Date.now().toString(36)}-${randomPart()}${randomPart()}` }
  try {
    return await request(asked, SLOW_TIMEOUT_MS)
  } catch (error) {
    if (!isUnanswered(error) || !(await connectedAgain())) throw error
    return await request(asked, SLOW_TIMEOUT_MS)
  }
}

// A lost answer does not say that nothing happened, so the board is read again before anybody acts twice.
export async function tellFailure(title: string, error: unknown) {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
  const isLost = isUnanswered(error)
  if (isLost) await refreshJobs().catch(() => undefined)
  Alert.alert(
    title,
    isLost
      ? i18n._(
          msg`The answer of the computer got lost, so it may be done already. Look at the board before you try again.`
        )
      : errorMessage(error)
  )
}
