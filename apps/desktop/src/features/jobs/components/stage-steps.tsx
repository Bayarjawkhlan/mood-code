import { useLingui } from '@lingui/react/macro'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { stageStates } from '../card-facts'
import { STAGE_LABELS } from '../constants'
import { recipeOf } from '../recipes'
import { useJobs } from '../store'
import type { Job, JobView } from '../types'

type StageStepsProps = { job: Job; view: JobView; className?: string }

const STATE_CLASSES = {
  ahead: 'border-transparent text-muted-foreground',
  now: 'border-foreground text-foreground',
  stuck: 'border-warn text-warn',
  done: 'border-line2 text-fg2',
  skipped: 'border-transparent text-muted-foreground line-through'
} as const

export const StageSteps = ({ job, view, className }: StageStepsProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const recipes = useJobs((state) => state.recipes)
  const hasCommand = useJobs((state) => job.projectId !== null && state.checks[job.projectId] !== undefined)

  const stages = stageStates(job, view, { recipe: recipeOf(job, recipes), hasCommand })
  return (
    <ol
      aria-label={t`Stages`}
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] leading-4',
        className
      )}
    >
      {stages.map(({ stage, state }) => (
        <li
          key={stage}
          aria-current={state === 'now' || state === 'stuck' ? 'step' : undefined}
          title={state === 'skipped' ? t`Skipped: this project has no check command` : undefined}
          className={cn('border-b', STATE_CLASSES[state])}
        >
          {translate(STAGE_LABELS[stage])}
        </li>
      ))}
    </ol>
  )
}
