import { Plural, Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useWorkspace } from '@/features/workspace/store'
import { useJobDialogs } from '../dialogs'
import { hasStage, recipeOf } from '../recipes'
import { useJobs } from '../store'

// Without a command the check stage is skipped, which nobody would learn before the first job comes back.
export const CheckNotice = () => {
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const checks = useJobs((state) => state.checks)
  const recipes = useJobs((state) => state.recipes)
  const projects = useWorkspace((state) => state.projects)
  const isHidden = useJobDialogs((state) => state.isCheckNoticeHidden)
  const hideCheckNotice = useJobDialogs((state) => state.hideCheckNotice)
  const setCheckFor = useJobDialogs((state) => state.setCheckFor)

  if (isHidden) return null
  const unchecked = new Set(
    jobs.flatMap((job) => {
      const column = views.get(job.id)?.column
      const isOnItsWay = column === 'waiting' || column === 'implementing'
      // Nobody reviewed it either, so a check is all that could have said something about it.
      const isBackUnread = job.phase.kind === 'handedIn' && job.kind === 'small' && job.check === null
      const isSkipped = job.projectId !== null && checks[job.projectId] === undefined
      return (isOnItsWay || isBackUnread) && isSkipped && hasStage(recipeOf(job, recipes), 'check')
        ? [job.projectId]
        : []
    })
  )
  const missing = projects.filter((project) => unchecked.has(project.id))
  const first = missing[0]
  if (!first) return null
  const { name } = first
  const others = missing.length - 1
  return (
    <div className='flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-5 py-2 text-[12.5px] text-fg2'>
      <p className='min-w-48 flex-1'>
        {others === 0 ? (
          <Trans>“{name}” has no check command yet, so its jobs come back without one having run.</Trans>
        ) : (
          <Plural
            value={others}
            one={`“${name}” and # other project have no check command yet, so their jobs come back without one having run.`}
            other={`“${name}” and # other projects have no check command yet, so their jobs come back without one having run.`}
          />
        )}
      </p>
      <span className='flex items-center gap-1.5'>
        <Button size='xs' variant='outline' onClick={() => setCheckFor(first.id)}>
          <Trans>Set a command…</Trans>
        </Button>
        <Button size='xs' variant='ghost' onClick={hideCheckNotice}>
          <Trans>Not now</Trans>
        </Button>
      </span>
    </div>
  )
}
