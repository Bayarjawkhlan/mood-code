import { t } from '@lingui/core/macro'
import { useMemo } from 'react'
import type { useNavigate } from '@tanstack/react-router'
import { openPage } from '@/features/shell/utils'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { TraySpec } from '@/lib/ipc'
import { TRAY_MAX_THREADS, TRAY_TITLE_MAX_CHARS } from './constants'
import { clip, inboxOf } from './sections'
import type { InboxReason, InboxSection } from './types'

export const useInbox = (now: number) => {
  const threads = useWorkspace((state) => state.threads)
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)
  return useMemo(() => inboxOf(threads, approvals, questions, now), [threads, approvals, questions, now])
}

export const sectionLabel = (section: InboxSection) => {
  switch (section) {
    case 'needsYou':
      return t`Needs you`
    case 'working':
      return t`Working`
    case 'unread':
      return t`Done, unread`
  }
}

export const sectionEmptyText = (section: InboxSection) => {
  switch (section) {
    case 'needsYou':
      return t`Nothing waits for you.`
    case 'working':
      return t`No agent is working.`
    case 'unread':
      return t`Every finished thread is read.`
  }
}

export const reasonLabel = (reason: InboxReason) => {
  switch (reason) {
    case 'approval':
      return t`Needs approval`
    case 'question':
      return t`Needs input`
    case 'failed':
      return t`Failed`
    case 'running':
      return t`Running`
    case 'done':
      return t`Done`
  }
}

const traySpec = (): TraySpec => {
  const { needsYou } = inboxOf(
    useWorkspace.getState().threads,
    useApprovals.getState().byThread,
    useQuestions.getState().byThread,
    Date.now()
  )
  return {
    count: needsYou.length,
    heading: t`Needs you`,
    threads: needsYou.slice(0, TRAY_MAX_THREADS).map(({ thread, reason }) => {
      const title = clip(thread.title, TRAY_TITLE_MAX_CHARS)
      const status = reasonLabel(reason)
      return { id: thread.id, title: t`${title} — ${status}` }
    }),
    inbox: t`Open Inbox`,
    open: t`Open Mood Code`,
    quit: t`Quit`
  }
}

export const watchTray = (navigate: ReturnType<typeof useNavigate>) => {
  let sent = ''
  const sync = () => {
    const spec = traySpec()
    const json = JSON.stringify(spec)
    if (json === sent) return
    sent = json
    ipc.traySet(spec).catch((error: unknown) => {
      sent = ''
      console.error('Could not set the menu bar icon', error)
    })
  }
  sync()
  const stops = [
    useWorkspace.subscribe((state, previous) => {
      if (state.threads !== previous.threads) sync()
    }),
    useApprovals.subscribe(sync),
    useQuestions.subscribe(sync),
    i18n.on('change', sync)
  ]
  const stopListening = ipc.onTrayOpen((threadId) => {
    if (threadId === null) openPage('inbox', navigate)
    else openThreadById(threadId)
  })
  return () => {
    for (const stop of stops) stop()
    void stopListening.then((stop) => stop())
  }
}
