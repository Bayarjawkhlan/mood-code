import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type {
  AccessLevel,
  BotBoardColumn,
  BotChannelState,
  BotLookStatus,
  BotRing,
  BotSource,
  BotWorkPlace,
  PromptRequestView,
  ScheduleRunStatus,
  ThreadSummary
} from '@mood-code/protocol'

import { ACCESS_LEVELS } from '@/features/settings/access-levels'
import type { Translate } from '@/locales/i18n'

export const COLUMN_LABELS: Record<BotBoardColumn, MessageDescriptor> = {
  needsYou: msg`Needs you`,
  working: msg`Working`,
  waiting: msg`Waiting`,
  planned: msg`Planned`,
  done: msg`Done`
}

export const SOURCE_LABELS: Record<BotSource, MessageDescriptor> = {
  chat: msg`Chat`,
  github: msg`GitHub`,
  slack: msg`Slack`,
  linear: msg`Linear`,
  trigger: msg`Trigger`
}

export const CHANNEL_LABELS: Record<BotChannelState, MessageDescriptor> = {
  off: msg`Off`,
  paused: msg`Paused`,
  listening: msg`Listening`,
  signedOut: msg`Signed out`,
  rateLimited: msg`Slowed down`,
  error: msg`Not working`
}

export const RUN_LABELS: Record<BotLookStatus | ScheduleRunStatus, MessageDescriptor> = {
  running: msg`Running`,
  done: msg`Done`,
  skipped: msg`Skipped`,
  failed: msg`Failed`,
  stopped: msg`Stopped`
}

export const BOT_STATUS: Record<BotRing, MessageDescriptor> = {
  needsYou: msg`Needs you`,
  working: msg`Working`,
  snoozed: msg`Paused`,
  idle: msg`Idle`
}

export function accessLabel(t: Translate, access: AccessLevel) {
  const level = ACCESS_LEVELS.find((candidate) => candidate.value === access)
  return level ? t(level.label) : access
}

export function placeLabel(t: Translate, place: BotWorkPlace) {
  switch (place.type) {
    case 'chat':
      return t(msg`The bot’s chat`)
    case 'worktree': {
      const { projectName } = place
      return t(msg`A new worktree of ${projectName}`)
    }
    case 'checkout': {
      const { projectName } = place
      return t(msg`The main folder of ${projectName}`)
    }
  }
}

export function chatTitle(t: Translate, thread: Pick<ThreadSummary, 'title' | 'bot'>) {
  if (thread.bot?.role === 'chat' && thread.bot.isHome) return t(msg`Home chat`)
  if (thread.bot?.role === 'look') return t(msg`Look around`)
  return thread.title === '' ? t(msg`New chat`) : thread.title
}

export function sourceLabel(t: Translate, source: BotSource) {
  return t(SOURCE_LABELS[source])
}

// A null request is the owner's own.
export function askerText(t: Translate, request: PromptRequestView | null) {
  if (request === null) return t(msg`Your own request`)
  const { requester, trigger, source } = request
  if (requester === null) return trigger === null ? t(msg`Someone else`) : t(msg`Trigger “${trigger}”`)
  const isPlace = source === 'github' || source === 'slack' || source === 'linear'
  const place = sourceLabel(t, source)
  if (request.asker === 'owner') return isPlace ? t(msg`You, on ${place}`) : t(msg`You`)
  if (request.asker === 'ownEvent') return isPlace ? t(msg`Set off by you on ${place}`) : t(msg`Set off by you`)
  return isPlace ? t(msg`${requester} on ${place}`) : requester
}
