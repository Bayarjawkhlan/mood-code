import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { Command } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { errorMessage, request } from '@/connection/session'
import { i18n } from '@/locales/i18n'

type QueueCommand = Extract<Command, { type: 'editQueued' | 'removeQueued' | 'moveQueued' | 'sendQueuedNow' }>

export async function changeQueue(command: QueueCommand) {
  try {
    await request(command)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    return true
  } catch (error) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    Alert.alert(i18n._(msg`Could not change the queue`), errorMessage(error))
    return false
  }
}
