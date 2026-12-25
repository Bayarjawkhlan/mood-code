import type {
  InboxEntryView,
  InboxView,
  JobCard,
  ScheduleRunView,
  ScheduleView,
  ThreadSummary
} from '@mood-code/protocol'

import { threadActionsOf } from '@/dev/mock-composer'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export type MockSchedule = Omit<ScheduleView, 'lastRun' | 'runCount'> & { runs: ScheduleRunView[] }

const MOCK_RUN_THREAD_ID = 't-run-audit'

export function mockRunThread(now: number): ThreadSummary {
  return {
    id: MOCK_RUN_THREAD_ID,
    projectId: null,
    title: 'Weekday repo audit',
    agent: 'claude',
    actions: threadActionsOf('claude', true),
    status: 'waitingApproval',
    turnStartedAt: now - 4 * MINUTE,
    lastActivityAt: now - MINUTE,
    unread: true,
    pinned: false,
    snoozedUntil: null,
    settledAt: null,
    pendingApprovals: 1,
    queued: 0,
    subThreadsRunning: 0,
    limit: null,
    preview: 'Wants to run: pnpm audit --prod',
    scheduleId: 's-audit'
  }
}

function run(id: string, startedAt: number, minutes: number, patch: Partial<ScheduleRunView> = {}): ScheduleRunView {
  return {
    id,
    threadId: null,
    startedAt,
    endedAt: startedAt + minutes * MINUTE,
    status: 'done',
    late: false,
    needsYou: false,
    reason: null,
    ...patch
  }
}

export function mockSchedules(now: number): MockSchedule[] {
  return [
    {
      id: 's-audit',
      name: 'Weekday repo audit',
      description: 'Check dependencies, failing tests and risky open changes.',
      when: 'Every weekday at 08:30',
      projectId: 'p-mood',
      enabled: true,
      nextRunAt: now + 17 * HOUR,
      unread: true,
      runs: [
        run('r-audit-3', now - 4 * MINUTE, 0, {
          threadId: MOCK_RUN_THREAD_ID,
          endedAt: null,
          status: 'running',
          needsYou: true
        }),
        run('r-audit-2', now - DAY, 6, { status: 'failed', reason: 'The tests did not finish in time' }),
        run('r-audit-1', now - 2 * DAY, 4, { late: true })
      ]
    },
    {
      id: 's-deps',
      name: 'Dependency updates',
      description: 'List outdated packages and safe upgrades.',
      when: 'Every weekday at 08:30',
      projectId: 'p-mood',
      enabled: true,
      nextRunAt: now + 3 * DAY,
      unread: false,
      runs: [run('r-deps-1', now - 4 * DAY, 9)]
    },
    {
      id: 's-branches',
      name: 'Stale branch cleanup',
      description: 'List merged or abandoned branches to delete.',
      when: 'Every weekday at 08:30',
      projectId: 'p-mood',
      enabled: false,
      nextRunAt: null,
      unread: false,
      runs: [run('r-branches-1', now - 11 * DAY, 0, { threadId: null, status: 'skipped', reason: 'still running' })]
    }
  ]
}

export function scheduleView({ runs, ...schedule }: MockSchedule): ScheduleView {
  return {
    ...schedule,
    nextRunAt: schedule.enabled ? schedule.nextRunAt : null,
    lastRun: runs[0] ?? null,
    runCount: runs.length
  }
}

// The desktop's rules, simplified: a run is listed only while it waits on the user.
export function mockInbox(threads: Iterable<ThreadSummary>, jobs: readonly JobCard[] = []): InboxView {
  const byThread = new Map(jobs.map((job) => [job.threadId, job.id]))
  const standIns = new Set<string>()
  const inbox: InboxView = { needsYou: [], working: [], unread: [], count: 0 }
  const sorted = [...threads].sort((a, b) => b.lastActivityAt - a.lastActivityAt)
  for (const thread of sorted) {
    if (thread.bot?.role === 'look') continue
    const entry = (reason: InboxEntryView['reason']) => ({ threadId: thread.id, reason })
    const jobId = byThread.get(thread.id)
    if (jobId !== undefined) {
      standIns.add(jobId)
      inbox.needsYou.push({ ...entry(thread.pendingApprovals > 0 ? 'approval' : 'failed'), jobId })
    } else if (thread.status === 'waitingApproval')
      inbox.needsYou.push(entry((thread.pendingQuestions ?? 0) > 0 ? 'question' : 'approval'))
    else if (thread.scheduleId) continue
    else if (thread.status === 'running') inbox.working.push(entry('running'))
    else if (thread.unread && thread.status === 'idle') inbox.unread.push(entry('done'))
  }
  const alone = jobs.map(({ id }) => id).filter((id) => !standIns.has(id))
  if (alone.length > 0) inbox.jobs = alone
  inbox.count = inbox.needsYou.length + inbox.unread.length + alone.length
  return inbox
}
