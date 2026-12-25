import type { PushEvent, PushTarget } from '@mood-code/protocol'
import type { Settings } from '@/features/settings/types'
import type { NotifyContext, NotifyEvent, NotifyRules, NotifyTarget } from './types'

// Kept beside the rules, away from constants.ts, so tests load them without the Lingui macro.
export const EVENT_SWITCHES = {
  finished: 'notifyFinished',
  needsInput: 'notifyNeedsInput',
  failed: 'notifyFailed',
  usageLimit: 'notifyUsageLimit',
  terminalBell: 'notifyTerminalBell'
} as const

// The General → Notifications choice that this section replaced.
const LEGACY_NOTIFICATION_MODES = ['off', 'background', 'always'] as const

export const shouldNotify = (event: NotifyEvent, rules: NotifyRules, context: NotifyContext) => {
  if (!rules[EVENT_SWITCHES[event]]) return false
  if (rules.notifyOnlyInBackground && context.isWindowFocused) return false
  if (rules.notifySkipShownThread && context.isTargetShown) return false
  // A bell rings for a terminal out of sight; one in front of you is already heard.
  return !(event === 'terminalBell' && context.isWindowFocused && context.isTargetShown)
}

// What a phone that is away hears about: it chooses its events itself, so the desktop's own switches do not count.
export const pushOf = (event: NotifyEvent, target: NotifyTarget): { event: PushEvent; target: PushTarget } | null => {
  if (event === 'terminalBell') return null
  switch (target.kind) {
    case 'thread':
      return { event, target: { type: 'thread', threadId: target.threadId } }
    case 'job':
      return { event, target: { type: 'job', jobId: target.jobId } }
    case 'jobs':
      return { event, target: { type: 'jobs' } }
    case 'terminal':
      return null
  }
}

// A turn that fails on a usage limit counts as the limit, not as a failure.
export const turnEndEvent = (status: 'done' | 'failed', isLimit: boolean): NotifyEvent => {
  if (status === 'done') return 'finished'
  return isLimit ? 'usageLimit' : 'failed'
}

// Before the Notifications section, one mode (Off, In background, Always) covered every event; earlier still, the
// `notifySystem` switch. Settings saved since carry `notifyOnlyInBackground` and need nothing.
export const migrateNotificationMode = (stored: Record<string, unknown>): Partial<Settings> => {
  if ('notifyOnlyInBackground' in stored) return {}
  const mode =
    LEGACY_NOTIFICATION_MODES.find((candidate) => candidate === stored.notifications) ??
    (stored.notifySystem === false ? 'off' : 'background')
  switch (mode) {
    case 'off':
      return { notifyFinished: false, notifyNeedsInput: false, notifyFailed: false, notifyUsageLimit: false }
    case 'always':
      return { notifyOnlyInBackground: false }
    case 'background':
      return {}
  }
}

export const threadsNeedingInput = (...pending: Array<Record<string, ReadonlyArray<unknown>>>) => {
  const threads = new Set<string>()
  for (const byThread of pending) {
    for (const [threadId, requests] of Object.entries(byThread)) if (requests.length > 0) threads.add(threadId)
  }
  return threads.size
}

// Led by the plugin's name, so a notice cannot pass for Mood Code's own.
export const pluginNoticeTitle = (pluginName: string, title: string) => `${pluginName}: ${title}`
