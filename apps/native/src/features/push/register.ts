import { CAPABILITY_PUSH } from '@mood-code/protocol'

import { errorMessage, rememberPushToken, request, setSettings } from '@/connection/session'
import { CAN_PUSH, readPermission, readToken, stopReceiving } from '@/features/push/notifications'
import { pushStep } from '@/features/push/step'
import { wantedAlerts } from '@/stores/alerts'
import { activeDesktop, useConnection } from '@/stores/connection'
import { usePush } from '@/stores/push'

let token: string | null = null
let running = false
let again = false

export function forgetToken() {
  token = null
}

async function register() {
  const permission = await readPermission()
  usePush.setState({ permission })
  const { status, hello, settings } = useConnection.getState()
  const desktop = activeDesktop()
  if (!desktop || !hello || status.kind !== 'connected') return
  const given = desktop.pushToken ?? null
  if (!hello.capabilities.includes(CAPABILITY_PUSH)) {
    if (given !== null) rememberPushToken(desktop.id, null)
    usePush.setState({ registeredWith: null })
    return
  }
  if (!settings.push && given === null) {
    usePush.setState({ registeredWith: null, error: null })
    return
  }
  const now = await request({ type: 'getPush' })
  const granted = permission === 'granted'
  if (settings.push && granted) token ??= await readToken()
  // Fetching a token can take seconds, and another computer may be connected by then.
  if (activeDesktop()?.id !== desktop.id) return
  const events = wantedAlerts(settings)
  const step = pushStep({
    wanted: settings.push,
    granted,
    token,
    given,
    registered: now.registered,
    registeredEvents: now.events,
    events
  })
  if (step === 'register' && token !== null) {
    await request({ type: 'registerPush', token, events })
    rememberPushToken(desktop.id, token)
  }
  if (step === 'unregister') await request({ type: 'unregisterPush' })
  const isOn = settings.push && granted
  if (!isOn && given !== null) rememberPushToken(desktop.id, null)
  usePush.setState({ registeredWith: isOn ? desktop.id : null, error: null })
}

export async function syncPush() {
  if (!CAN_PUSH) return
  again = true
  if (running) return
  running = true
  while (again) {
    again = false
    try {
      await register()
    } catch (error) {
      usePush.setState({ registeredWith: null, error: errorMessage(error) })
    }
  }
  running = false
}

// A computer that was removed while it was out of reach still has the token, so the phone itself stops taking them.
export function stopPush() {
  forgetToken()
  void stopReceiving().catch(() => undefined)
}

export function turnPushOff() {
  setSettings({ push: false })
  stopPush()
}
