import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { SimulatorView } from '@mood-code/protocol'
import { router } from 'expo-router'

import { errorMessage, request } from '@/connection/session'
import { deviceOfThread, runningFirst } from '@/features/simulators/watch'
import { heldAct } from '@/lib/ask-first'
import { i18n } from '@/locales/i18n'
import { activeDesktop } from '@/stores/connection'
import { useSimulators } from '@/stores/simulators'

export async function loadSimulators() {
  const desktopId = activeDesktop()?.id
  try {
    const { simulators, notes = [] } = await request({ type: 'listSimulators' })
    if (activeDesktop()?.id !== desktopId) return
    useSimulators.setState({ devices: runningFirst(simulators), notes, error: null })
  } catch (error) {
    if (activeDesktop()?.id === desktopId) useSimulators.setState({ error: errorMessage(error) })
  }
}

export function openSimulatorScreen(deviceId: string) {
  router.push({ pathname: '/simulator/[deviceId]', params: { deviceId } })
}

// The one its agent uses, or else the list to choose from.
export async function openSimulatorOf(threadId: string) {
  await loadSimulators()
  const device = deviceOfThread(useSimulators.getState().devices ?? [], threadId)
  if (device) openSimulatorScreen(device.id)
  else router.navigate('/simulators')
}

export function confirmShutDown({ id, name, usedBy = [] }: SimulatorView) {
  const user = usedBy[0]?.name
  const shutDown = async () => {
    try {
      await request({ type: 'shutDownSimulator', deviceId: id })
    } catch (error) {
      Alert.alert(i18n._(msg`Could not shut it down`), errorMessage(error))
    }
    await loadSimulators()
  }
  Alert.alert(
    i18n._(msg`Shut down ${name}?`),
    user === undefined
      ? i18n._(msg`Everything that is open on it ends, for whoever uses it at the computer too.`)
      : i18n._(msg`“${user}” is using it. What its agent does there ends.`),
    [
      { text: i18n._(msg`Cancel`), style: 'cancel' },
      { text: i18n._(msg`Shut down`), style: 'destructive', onPress: heldAct(() => void shutDown()) }
    ]
  )
}
