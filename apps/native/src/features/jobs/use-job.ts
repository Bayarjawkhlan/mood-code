import { useEffect } from 'react'

import { unwatchJob, watchJob } from '@/connection/sync'
import { useJobs } from '@/stores/jobs'

// Loads the job and keeps it current for as long as the screen is mounted.
export function useJobDetail(jobId: string | undefined) {
  useEffect(() => {
    if (jobId === undefined) return
    watchJob(jobId)
    return () => unwatchJob(jobId)
  }, [jobId])
  return useJobs((state) => (jobId === undefined ? undefined : state.details[jobId]))
}
