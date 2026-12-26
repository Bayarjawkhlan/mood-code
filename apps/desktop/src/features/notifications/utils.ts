import { t } from '@lingui/core/macro'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isPermissionGranted, onAction, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { toast } from 'sonner'
import { useSettings } from '@/features/settings/store'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { ipc } from '@/lib/ipc'
import { MAX_SOUND_VOLUME } from './constants'
import { pluginNoticeTitle, pushOf, shouldNotify, threadsNeedingInput } from './rules'
import type { NotificationSound, NotifyEvent, NotifyTarget } from './types'

let notificationPermission: Promise<boolean> | null = null

const canNotify = () => {
  notificationPermission ??= isPermissionGranted()
    .then(async (granted) => granted || (await requestPermission()) === 'granted')
    .catch((error: unknown) => {
      console.error('Could not ask for notification permission', error)
      return false
    })
    .then((granted) => {
      // A refusal is asked again next time: the user can allow notifications in System Settings without a restart.
      if (!granted) notificationPermission = null
      return granted
    })
  return notificationPermission
}

const isWindowFocused = () =>
  getCurrentWindow()
    .isFocused()
    .catch(() => document.hasFocus())

export const playNotificationSound = (sound: NotificationSound, volume: number) => {
  if (sound === 'off') return
  ipc
    .notificationSoundPlay(sound, volume / MAX_SOUND_VOLUME)
    .catch((error: unknown) => console.error('Could not play the notification sound', error))
}

type Notice = {
  event: NotifyEvent
  title: string
  body: string
  target: NotifyTarget
  isTargetShown: boolean
  // Nothing for a phone that is away: its fixed texts have no words for it.
  isDesktopOnly?: boolean
}

// Rust sends it only to phones that asked for the event and are not connected, with none of the notice's text.
const tellPhones = (event: NotifyEvent, target: NotifyTarget) => {
  const push = pushOf(event, target)
  if (push === null) return
  ipc.remotePush(push.event, push.target).catch((error: unknown) => console.error('Could not notify the phones', error))
}

// Resolves to whether the window is focused, where the caller may show a toast instead.
export const notify = async ({ event, title, body, target, isTargetShown, isDesktopOnly }: Notice) => {
  if (!isDesktopOnly) tellPhones(event, target)
  const isFocused = await isWindowFocused()
  const settings = useSettings.getState()
  if (shouldNotify(event, settings, { isWindowFocused: isFocused, isTargetShown }) && (await canNotify())) {
    sendNotification({ title, body, extra: { target } })
    playNotificationSound(settings.notifySound, settings.notifySoundVolume)
  }
  return isFocused
}

export const notifyFromPlugin = async (pluginName: string, title: string, body: string) => {
  const shown = pluginNoticeTitle(pluginName, title)
  if (await isWindowFocused()) toast(shown, { description: body })
  else if (await canNotify()) sendNotification({ title: shown, body })
}

// Skips every rule, so the user hears and sees exactly what a real event sends.
export const sendTestNotification = async () => {
  const { notifySound, notifySoundVolume } = useSettings.getState()
  if (await canNotify()) sendNotification({ title: 'Mood Code', body: t`Notifications are working.` })
  playNotificationSound(notifySound, notifySoundVolume)
  return ipc.notificationPermission().catch(() => 'unknown' as const)
}

const parseTarget = (raw: unknown): NotifyTarget | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const target = raw as Record<string, unknown>
  if (target.kind === 'thread' && typeof target.threadId === 'string')
    return { kind: 'thread', threadId: target.threadId }
  if (target.kind === 'terminal' && typeof target.tabId === 'string') return { kind: 'terminal', tabId: target.tabId }
  if (target.kind === 'job' && typeof target.jobId === 'string') return { kind: 'job', jobId: target.jobId }
  return target.kind === 'jobs' ? { kind: 'jobs' } : null
}

type TargetOpeners = {
  thread: (threadId: string) => void
  terminal: (tabId: string) => void
  job: (jobId: string) => void
  jobs: () => void
}

// macOS reports a click only while an action listener is registered, so this runs for the app's whole life.
export const watchNotificationClicks = (open: TargetOpeners) => {
  const listener = onAction((action) => {
    void ipc.windowShow().catch(() => undefined)
    const target = parseTarget(action.notification?.extra?.target)
    if (target?.kind === 'thread') open.thread(target.threadId)
    if (target?.kind === 'terminal') open.terminal(target.tabId)
    if (target?.kind === 'job') open.job(target.jobId)
    if (target?.kind === 'jobs') open.jobs()
  }).catch((error: unknown) => {
    console.error('Could not listen for notification clicks', error)
    return null
  })
  return () => {
    void listener.then((handle) => handle?.unregister())
  }
}

const badgeCount = () =>
  useSettings.getState().dockBadge
    ? threadsNeedingInput(useApprovals.getState().byThread, useQuestions.getState().byThread)
    : 0

export const watchDockBadge = () => {
  let shown = 0
  const sync = () => {
    const count = badgeCount()
    if (count === shown) return
    shown = count
    getCurrentWindow()
      .setBadgeCount(count > 0 ? count : undefined)
      .catch((error: unknown) => console.error('Could not set the Dock badge', error))
  }
  const stops = [useApprovals.subscribe(sync), useQuestions.subscribe(sync), useSettings.subscribe(sync)]
  sync()
  return () => {
    for (const stop of stops) stop()
    if (shown > 0) void getCurrentWindow().setBadgeCount(undefined)
  }
}
