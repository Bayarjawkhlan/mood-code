import { IssuesDialog } from '@/features/issues/components/issues-dialog'
import { useWorkspace } from '@/features/workspace/store'
import { useJobDialogs } from '../dialogs'

export const IssuePicker = () => {
  const issuesOf = useJobDialogs((state) => state.issuesOf)
  const setIssuesOf = useJobDialogs((state) => state.setIssuesOf)
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === issuesOf?.projectId))

  if (!issuesOf || !project) return null
  return <IssuesDialog root={issuesOf.root} repo={issuesOf.repo} project={project} onClose={() => setIssuesOf(null)} />
}
