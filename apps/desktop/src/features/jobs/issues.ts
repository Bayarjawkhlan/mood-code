import { t } from '@lingui/core/macro'
import { useMemo } from 'react'
import { toast } from 'sonner'
import type { Project } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import { useJobDialogs } from './dialogs'
import { useJobs } from './store'

export const useIssuesOnBoard = () => {
  const jobs = useJobs((state) => state.jobs)
  return useMemo(
    () =>
      new Set(
        jobs.flatMap(({ source, phase }) => (source?.kind === 'issue' && phase.kind !== 'finished' ? [source.url] : []))
      ),
    [jobs]
  )
}

export const openIssuePicker = async ({ id, name, path }: Project) => {
  try {
    const repo = await ipc.issuesRepo(path)
    if (repo === null) toast(t`“${name}” has no GitHub remote`)
    else useJobDialogs.getState().setIssuesOf({ projectId: id, root: path, repo })
  } catch (error) {
    toast.error(t`Could not open the issues`, { description: String(error) })
  }
}
