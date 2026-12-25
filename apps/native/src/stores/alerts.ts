import type { ThreadSummary } from '@mood-code/protocol'
import { create } from 'zustand'

import { botOf } from '@/stores/bots'
import { useConnection } from '@/stores/connection'

export type AlertKind = 'needsInput' | 'finished'

export type ToastKind = 'success' | 'failure' | 'working'

export type InAppAlert =
  | { id: number; kind: AlertKind; threadId: string; title: string; chat?: { botId: string; isHome: boolean } }
  | { id: number; kind: ToastKind; title: string; message: string; pullRequest?: { repo: string; number: number } }

export const useAlerts = create<{ alert: InAppAlert | null }>(() => ({ alert: null }))

let counter = 0

function waiting(thread: ThreadSummary) {
  return thread.pendingApprovals + (thread.pendingQuestions ?? 0)
}

function changeOf(before: ThreadSummary, after: ThreadSummary): AlertKind | null {
  if (waiting(after) > waiting(before) || (after.status === 'waitingApproval' && before.status !== 'waitingApproval'))
    return 'needsInput'
  if (before.status === 'running' && after.status !== 'running' && after.status !== 'waitingApproval') return 'finished'
  return null
}

// `open` is true while a screen shows the thread: what is on screen needs no alert.
export function noticeThreadChange(before: ThreadSummary | undefined, after: ThreadSummary, open: boolean) {
  const { bot } = after
  if (!before || open || bot?.role === 'look') return
  if (bot?.role === 'chat' && botOf(bot.botId)?.muted) return
  const kind = changeOf(before, after)
  if (!kind) return
  const { alertApprovals, alertFinished } = useConnection.getState().settings
  if (kind === 'needsInput' ? !alertApprovals : !alertFinished) return
  const chat = bot?.role === 'chat' ? { botId: bot.botId, isHome: bot.isHome } : undefined
  useAlerts.setState({
    alert: { id: ++counter, kind, threadId: after.id, title: after.title, ...(chat && { chat }) }
  })
}

export function showToast(
  kind: ToastKind,
  title: string,
  message: string,
  pullRequest?: { repo: string; number: number }
) {
  const id = ++counter
  useAlerts.setState({ alert: { id, kind, title, message, ...(pullRequest && { pullRequest }) } })
  return id
}

export function dismissAlert(id: number) {
  useAlerts.setState((state) => (state.alert?.id === id ? { alert: null } : state))
}
