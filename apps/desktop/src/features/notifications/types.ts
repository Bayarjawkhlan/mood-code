import type { Settings } from '@/features/settings/types'
import type { NOTIFICATION_SOUNDS } from './constants'
import type { EVENT_SWITCHES } from './rules'

export type NotifyEvent = keyof typeof EVENT_SWITCHES

export type NotificationSound = (typeof NOTIFICATION_SOUNDS)[number]['id']

export type NotifyRules = Pick<
  Settings,
  (typeof EVENT_SWITCHES)[NotifyEvent] | 'notifyOnlyInBackground' | 'notifySkipShownThread'
>

// What a click on the notification opens.
export type NotifyTarget =
  | { kind: 'thread'; threadId: string }
  | { kind: 'terminal'; tabId: string }
  | { kind: 'job'; jobId: string }
  | { kind: 'jobs' }

export type NotifyContext = {
  isWindowFocused: boolean
  // The thread or terminal the event is about is on screen in the window.
  isTargetShown: boolean
}
