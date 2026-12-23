import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { notify } from '@/features/notifications/utils'
import { useSettings } from '@/features/settings/store'
import { fullPageOfPath } from '@/features/shell/pages'
import { showPage } from '@/features/shell/utils'
import { awayReport } from './away'
import { awayLines } from './labels'
import { threadsNow } from './now'
import { areJobsGoing } from './rest'
import { useJobs } from './store'

// A finished job is merged a moment later, and that lets the next ones start.
const REST_MS = 15_000

let busySince: number | null = null
let timer: ReturnType<typeof setTimeout> | undefined

const tellAtRest = async (from: number) => {
  const { jobs, views, nights } = useJobs.getState()
  const report = awayReport({ from, now: Date.now(), jobs, views, nights, threads: threadsNow() })
  const { ready, needsYou, landed } = report
  const moved = [...ready, ...needsYou.map(({ job }) => job), ...landed].filter(({ timeline }) =>
    timeline.some(({ at }) => at >= from)
  )
  // One job alone has told about itself already.
  if (new Set(moved).size < 2) return
  const isTargetShown = fullPageOfPath(window.location.pathname) === 'jobs'
  const title = t`No job is running any more`
  const body = awayLines(report).join('\n')
  const isFocused = await notify({
    event: needsYou.length > 0 ? 'needsInput' : 'finished',
    title,
    body,
    target: { kind: 'jobs' },
    isTargetShown
  })
  if (!isFocused || !useSettings.getState().notifyToast || isTargetShown) return
  toast(title, { description: body, action: { label: t`Open`, onClick: () => showPage('jobs') } })
}

export const watchRest = () => {
  const now = Date.now()
  if (areJobsGoing(useJobs.getState(), now)) {
    busySince ??= now
    clearTimeout(timer)
    timer = undefined
    return
  }
  if (busySince === null || timer !== undefined) return
  timer = setTimeout(() => {
    timer = undefined
    if (busySince === null || areJobsGoing(useJobs.getState(), Date.now())) return
    const from = Math.min(busySince, useJobs.getState().seenAt)
    busySince = null
    tellAtRest(from).catch((error: unknown) => console.error('Could not tell that the queue is empty', error))
  }, REST_MS)
}

export const forgetRest = () => {
  clearTimeout(timer)
  timer = undefined
  busySince = null
}
