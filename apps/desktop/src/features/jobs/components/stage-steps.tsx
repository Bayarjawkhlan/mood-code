import { useLingui } from '@lingui/react/macro'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { STAGE_LABELS } from '../constants'
import { hasStage, recipeOf } from '../recipes'
import { useJobs } from '../store'
import type { Job, JobStage, JobView } from '../types'

type StageStepsProps = { job: Job; view: JobView; className?: string }

const hasRun = ({ check, review, plan, tries }: Job, stage: JobStage) => {
  switch (stage) {
    case 'plan':
      return plan !== null
    case 'build':
      return true
    case 'check':
      return check !== null
    case 'review':
      return review !== null && review.verdict !== null
    case 'fix':
      return tries.checkFixes + tries.reviewFixes > 0
  }
}

export const StageSteps = ({ job, view, className }: StageStepsProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const recipes = useJobs((state) => state.recipes)
  const hasCommand = useJobs((state) => job.projectId !== null && state.checks[job.projectId] !== undefined)

  const recipe = recipeOf(job, recipes)
  // An order to fix something comes from the user too, in a recipe that never sends work back by itself.
  const stages = view.stage === 'fix' && !hasStage(recipe, 'fix') ? [...recipe.stages, 'fix' as const] : recipe.stages
  const at = view.stage === null ? -1 : stages.indexOf(view.stage)
  const isDone = view.column === 'done'
  const isStuck = view.group === 'needsYou'
  return (
    <ol
      aria-label={t`Stages`}
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] leading-4',
        className
      )}
    >
      {stages.map((stage, index) => {
        const isSkipped = stage === 'check' && !hasCommand && job.check === null
        return (
          <li
            key={stage}
            aria-current={index === at ? 'step' : undefined}
            title={isSkipped ? t`Skipped: this project has no check command` : undefined}
            className={cn(
              'border-b',
              index === at
                ? isStuck
                  ? 'border-warn text-warn'
                  : 'border-foreground text-foreground'
                : (isDone || index < at) && hasRun(job, stage)
                  ? 'border-line2 text-fg2'
                  : 'border-transparent text-muted-foreground',
              isSkipped && 'border-transparent text-muted-foreground line-through'
            )}
          >
            {translate(STAGE_LABELS[stage])}
          </li>
        )
      })}
    </ol>
  )
}
