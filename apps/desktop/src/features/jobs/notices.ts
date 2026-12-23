import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import type { NotifyEvent } from '@/features/notifications/types'
import { notify } from '@/features/notifications/utils'
import { useSettings } from '@/features/settings/store'
import { fullPageOfPath } from '@/features/shell/pages'
import { isThreadShown } from '@/features/splits/utils'
import { reasonLabel } from './labels'
import { openJobOnBoard } from './open'
import { noticeFor } from './rules'
import { useJobs } from './store'
import type { Job, JobReason, JobView } from './types'

const eventOf = (reason: JobReason): NotifyEvent => {
  switch (reason.kind) {
    case 'handedIn':
      return 'finished'
    case 'failed':
    case 'startFailed':
      return 'failed'
    case 'usageLimit':
      return 'usageLimit'
    default:
      return 'needsInput'
  }
}

const tell = async (job: Job, reason: JobReason) => {
  const isTargetShown =
    fullPageOfPath(window.location.pathname) === 'jobs' || (job.threadId !== null && isThreadShown(job.threadId))
  const body = reasonLabel(reason, Date.now())
  const isFocused = await notify({
    event: eventOf(reason),
    title: job.title,
    body,
    target: { kind: 'job', jobId: job.id },
    isTargetShown
  })
  if (!isFocused || !useSettings.getState().notifyToast || isTargetShown) return
  const show = reason.kind === 'handedIn' ? toast.success : toast
  show(job.title, { description: body, action: { label: t`Open`, onClick: () => openJobOnBoard(job.id) } })
}

export const tellOf = (jobId: string) => {
  const job = useJobs.getState().jobs.find((candidate) => candidate.id === jobId)
  if (job) void tell(job, { kind: 'handedIn' })
}

export const tellAbout = (
  jobs: ReadonlyArray<Job>,
  before: ReadonlyMap<string, JobView>,
  after: ReadonlyMap<string, JobView>,
  // It lands by itself, so nobody has to look at it.
  isQuiet: (job: Job) => boolean
) => {
  for (const job of jobs) {
    const reason = noticeFor(before.get(job.id), after.get(job.id))
    if (reason && !(reason.kind === 'handedIn' && isQuiet(job))) void tell(job, reason)
  }
}
