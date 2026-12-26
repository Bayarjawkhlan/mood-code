import type { JobCard, PushEvent, ThreadSummary, TurnStatus } from '@mood-code/protocol'
import { create } from 'zustand'

import type { AppSettings } from '@/connection/storage'
import { botOf } from '@/stores/bots'
import { useConnection } from '@/stores/connection'
import { isAskedInThread } from '@/stores/jobs'

export type AlertKind = PushEvent

type AlertChoice = 'alertApprovals' | 'alertFinished' | 'alertFailed' | 'alertLimit'

export const ALERT_SETTINGS: Record<AlertKind, AlertChoice> = {
  needsInput: 'alertApprovals',
  finished: 'alertFinished',
  failed: 'alertFailed',
  usageLimit: 'alertLimit'
}

const ALERT_KINDS: readonly AlertKind[] = ['needsInput', 'finished', 'failed', 'usageLimit']

export function wantedAlerts(settings: Pick<AppSettings, AlertChoice>): AlertKind[] {
  return ALERT_KINDS.filter((kind) => settings[ALERT_SETTINGS[kind]])
}

export type ToastKind = 'success' | 'failure' | 'working'

type ToastExtras = { pullRequest?: { repo: string; number: number }; undo?: () => void }

export type InAppAlert =
  | { id: number; kind: AlertKind; threadId: string; title: string; chat?: { botId: string; isHome: boolean } }
  | { id: number; kind: 'jobNeedsYou'; jobId: string; title: string; reason: string | null }
  | ({ id: number; kind: ToastKind; title: string; message: string } & ToastExtras)

export const useAlerts = create<{ alert: InAppAlert | null }>(() => ({ alert: null }))

let counter = 0

function waiting(thread: ThreadSummary) {
  return thread.pendingApprovals + (thread.pendingQuestions ?? 0)
}

export function changeOf(before: ThreadSummary, after: ThreadSummary): AlertKind | null {
  if (waiting(after) > waiting(before) || (after.status === 'waitingApproval' && before.status !== 'waitingApproval'))
    return 'needsInput'
  if (after.limit && !before.limit) return 'usageLimit'
  if (before.status === 'running' && after.status !== 'running' && after.status !== 'waitingApproval') return 'finished'
  return null
}

// `open` is true while a screen shows the thread: what is on screen needs no alert.
export function noticeThreadChange(before: ThreadSummary | undefined, after: ThreadSummary, open: boolean) {
  if (!before || open) return
  const kind = changeOf(before, after)
  if (kind) raise(kind, after)
}

// Whether a turn failed comes after the thread's change, which looks like any other end.
export function noticeTurnEnd(thread: ThreadSummary | undefined, status: TurnStatus, open: boolean) {
  if (!thread || open || status !== 'failed' || thread.limit) return
  useAlerts.setState(({ alert }) =>
    alert?.kind === 'finished' && alert.threadId === thread.id ? { alert: null } : { alert }
  )
  raise('failed', thread)
}

function raise(kind: AlertKind, after: ThreadSummary) {
  const { bot } = after
  if (bot?.role === 'look') return
  if (bot?.role === 'chat' && botOf(bot.botId)?.muted) return
  if (!useConnection.getState().settings[ALERT_SETTINGS[kind]]) return
  const chat = bot?.role === 'chat' ? { botId: bot.botId, isHome: bot.isHome } : undefined
  useAlerts.setState({
    alert: { id: ++counter, kind, threadId: after.id, title: after.title, ...(chat && { chat }) }
  })
}

export function noticeJobChange(before: JobCard | undefined, after: JobCard, open: boolean) {
  if (!before || open || before.group === 'needsYou' || after.group !== 'needsYou') return
  if (isAskedInThread(after) || !useConnection.getState().settings.alertApprovals) return
  const { id: jobId, title, reason } = after
  useAlerts.setState({ alert: { id: ++counter, kind: 'jobNeedsYou', jobId, title, reason: reason?.text ?? null } })
}

export function showToast(kind: ToastKind, title: string, message: string, extras: ToastExtras = {}) {
  const id = ++counter
  useAlerts.setState({ alert: { id, kind, title, message, ...extras } })
  return id
}

export function dismissAlert(id: number) {
  useAlerts.setState((state) => (state.alert?.id === id ? { alert: null } : state))
}
