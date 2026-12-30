import { t } from '@lingui/core/macro'
import { useEffect, useMemo, useState } from 'react'
import type { useNavigate } from '@tanstack/react-router'
import { jobThreadStates, jobsWithoutThread } from '@/features/jobs/rules'
import { useJobs } from '@/features/jobs/store'
import { useMusic } from '@/features/music/store'
import { trayMusic } from '@/features/music/utils'
import { nextTimeOf } from '@/features/schedules/next-times'
import { useSchedules } from '@/features/schedules/store'
import { openPage } from '@/features/shell/utils'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { setThreadUnread } from '@/features/workspace/utils'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { ApprovalKind, TraySpec } from '@/lib/ipc'
import { TRAY_MAX_THREADS, TRAY_TITLE_MAX_CHARS, UPCOMING_MAX_RUNS } from './constants'
import { clip, inboxCount, inboxEntries, inboxOf } from './sections'
import type { Inbox, InboxReason, InboxScope, InboxSection, UpcomingRun } from './types'

export const useInbox = (now: number) => {
  const threads = useWorkspace((state) => state.threads)
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const jobThreads = useMemo(() => jobThreadStates(jobs, views), [jobs, views])
  return useMemo(
    () => inboxOf(threads, approvals, questions, now, jobThreads),
    [threads, approvals, questions, now, jobThreads]
  )
}

// The Inbox page lists the jobs without a thread above the others.
export const useInboxCount = (now: number) => {
  const inbox = useInbox(now)
  const threads = useWorkspace((state) => state.threads)
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const alone = useMemo(() => jobsWithoutThread(jobs, views, threads).length, [jobs, views, threads])
  return inboxCount(inbox) + alone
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

export const reasonLabel = (reason: InboxReason) => {
  switch (reason) {
    case 'approval':
      return t`Needs approval`
    case 'question':
      return t`Needs input`
    case 'failed':
      return t`Failed`
    case 'job':
      return t`Job needs you`
    case 'running':
      return t`Running`
    case 'done':
      return t`Done`
  }
}

export const approvalVerb = (kind: ApprovalKind, tool: string) => {
  switch (kind) {
    case 'command':
      return t`Run`
    case 'fileChange':
      return t`Edit`
    case 'tool':
      return tool
  }
}

export const markAllRead = (inbox: Inbox) => {
  for (const { thread } of inboxEntries(inbox)) if (thread.unread) setThreadUnread(thread.id, false)
}

export const openSchedule = (scheduleId: string, navigate: ReturnType<typeof useNavigate>) => {
  useSchedules.getState().openSchedule(scheduleId)
  openPage('schedules', navigate)
}

const UPCOMING_REFRESH_MS = 60_000

// Next due times come from Rust, which owns the cron parsing; a schedule whose preview fails is left out.
export const useUpcomingRuns = (scope: InboxScope) => {
  const schedules = useSchedules((state) => state.schedules)
  const [runs, setRuns] = useState<Array<UpcomingRun>>([])
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => setTick((current) => current + 1), UPCOMING_REFRESH_MS)
    return () => clearInterval(timer)
  }, [])

  const environmentId = scope.kind === 'computer' ? scope.environmentId : undefined
  useEffect(() => {
    let cancelled = false
    const now = Date.now()
    const listed = schedules.filter((schedule) => environmentId === undefined || schedule.runsOn === environmentId)
    void Promise.all(
      listed.map(async (schedule) => {
        const at = await nextTimeOf(schedule, now)
        return at === null ? [] : [{ scheduleId: schedule.id, name: schedule.name, folder: schedule.folder, at }]
      })
    ).then((found) => {
      if (cancelled) return
      setRuns(
        found
          .flat()
          .sort((a, b) => a.at - b.at)
          .slice(0, UPCOMING_MAX_RUNS)
      )
    })
    return () => {
      cancelled = true
    }
  }, [schedules, environmentId, tick])

  return runs
}

const traySpec = (): TraySpec => {
  const { needsYou } = inboxOf(
    useWorkspace.getState().threads,
    useApprovals.getState().byThread,
    useQuestions.getState().byThread,
    Date.now(),
    jobThreadStates(useJobs.getState().jobs, useJobs.getState().views)
  )
  return {
    count: needsYou.length,
    heading: t`Needs you`,
    threads: needsYou.slice(0, TRAY_MAX_THREADS).map(({ thread, reason }) => {
      const title = clip(thread.title, TRAY_TITLE_MAX_CHARS)
      const status = reasonLabel(reason)
      return { id: thread.id, title: t`${title} — ${status}` }
    }),
    music: trayMusic(),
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
    useJobs.subscribe((state, previous) => {
      if (state.views !== previous.views) sync()
    }),
    useApprovals.subscribe(sync),
    useQuestions.subscribe(sync),
    useMusic.subscribe(sync),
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
