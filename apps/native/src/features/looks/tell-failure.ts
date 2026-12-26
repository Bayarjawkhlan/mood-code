import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import * as Haptics from 'expo-haptics'

import { errorMessage, isUnanswered } from '@/connection/session'
import { i18n } from '@/locales/i18n'

// A lost answer does not say that nothing happened, so what is shown is read again before anybody acts twice.
export async function tellFailure(title: string, error: unknown, refresh: () => Promise<unknown>) {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
  const isLost = isUnanswered(error)
  if (isLost) await refresh().catch(() => undefined)
  Alert.alert(
    isLost ? i18n._(msg`The computer did not confirm it`) : title,
    isLost
      ? i18n._(
          msg`The answer of the computer got lost, so it may be done already. What you see was read again. Look before you try again.`
        )
      : errorMessage(error)
  )
}
