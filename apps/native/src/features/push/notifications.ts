import { msg } from '@lingui/core/macro'
import Constants from 'expo-constants'

import { MOCK_DESKTOP } from '@/dev/flag'
import { i18n } from '@/locales/i18n'
import type { PushPermission } from '@/stores/push'

const extra: { eas?: { projectId?: string } } = Constants.expoConfig?.extra ?? {}
const projectId = Constants.easConfig?.projectId ?? extra.eas?.projectId

// Without a project id there is no push service to ask, and nothing of push shows or loads.
export const CAN_PUSH = projectId !== undefined

const CHANNEL = 'default'

const load = () => import('expo-notifications')

export async function readPermission(): Promise<PushPermission> {
  const { getPermissionsAsync, IosAuthorizationStatus } = await load()
  const { granted, canAskAgain, ios } = await getPermissionsAsync()
  if (granted || ios?.status === IosAuthorizationStatus.PROVISIONAL) return 'granted'
  return canAskAgain ? 'open' : 'refused'
}

export async function askPermission(): Promise<PushPermission> {
  const { requestPermissionsAsync, setNotificationChannelAsync, AndroidImportance } = await load()
  // Android 13 asks only once a channel exists.
  if (process.env.EXPO_OS === 'android')
    await setNotificationChannelAsync(CHANNEL, {
      name: i18n._(msg`Threads and jobs`),
      importance: AndroidImportance.HIGH
    })
  const { granted } = await requestPermissionsAsync({
    ios: { allowAlert: true, allowSound: true, allowBadge: false }
  })
  return granted ? 'granted' : 'refused'
}

export async function readToken(): Promise<string> {
  if (MOCK_DESKTOP) return 'ExponentPushToken[demo]'
  const { getExpoPushTokenAsync } = await load()
  return (await getExpoPushTokenAsync({ projectId })).data
}

export async function stopReceiving() {
  if (MOCK_DESKTOP) return
  const { setAutoServerRegistrationEnabledAsync, unregisterForNotificationsAsync } = await load()
  await setAutoServerRegistrationEnabledAsync(false)
  await unregisterForNotificationsAsync()
}

type Listeners = { onToken: () => void; onTap: (data: unknown) => void }

export async function listen({ onToken, onTap }: Listeners) {
  const notifications = await load()
  // While the app is in front its own alert says it.
  notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false
    })
  })
  notifications.addPushTokenListener(onToken)
  let handled: string | null = null
  const take = (response: ReturnType<typeof notifications.getLastNotificationResponse>) => {
    if (!response || response.actionIdentifier !== notifications.DEFAULT_ACTION_IDENTIFIER) return
    const { identifier, content } = response.notification.request
    if (identifier === handled) return
    handled = identifier
    notifications.clearLastNotificationResponse()
    onTap(content.data)
  }
  notifications.addNotificationResponseReceivedListener(take)
  take(notifications.getLastNotificationResponse())
}
