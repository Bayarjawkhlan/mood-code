import { showPage } from '@/features/shell/utils'
import { useJobs } from './store'

export const openJobOnBoard = (jobId: string) => {
  useJobs.getState().openJob(jobId)
  showPage('jobs')
}
