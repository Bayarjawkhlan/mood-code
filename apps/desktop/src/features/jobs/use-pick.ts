import { useJobDialogs } from './dialogs'
import { useJobs } from './store'
import type { Job, JobView } from './types'

// A click opens a job. With Cmd, Ctrl or Shift it selects one in Pending, to start several together.
export const usePick = (job: Job, view: JobView) => {
  const openJob = useJobs((state) => state.openJob)
  const canPick = view.column === 'pending'
  const isPicked = useJobDialogs((state) => canPick && state.picked.has(job.id))
  const togglePicked = useJobDialogs((state) => state.togglePicked)

  const handleOpen = (event: React.MouseEvent) => {
    if (canPick && (event.metaKey || event.ctrlKey || event.shiftKey)) togglePicked(job.id)
    else openJob(job.id)
  }

  return { isPicked, handleOpen }
}
