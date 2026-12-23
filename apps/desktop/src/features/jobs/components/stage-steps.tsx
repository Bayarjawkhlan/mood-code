import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { STAGE_LABELS } from '../constants'
import type { JobStage } from '../types'

type StageStepsProps = { stages: ReadonlyArray<JobStage>; current: JobStage; className?: string }

export const StageSteps = ({ stages, current, className }: StageStepsProps) => {
  const translate = useTranslate()

  const at = stages.indexOf(current)
  return (
    <ol className={cn('flex min-w-0 items-center gap-1 font-mono text-[11px]', className)}>
      {stages.map((stage, index) => (
        <li
          key={stage}
          aria-current={index === at ? 'step' : undefined}
          className={cn(
            'border-b pb-px',
            index === at ? 'border-foreground text-foreground' : 'border-line text-muted-foreground'
          )}
        >
          {translate(STAGE_LABELS[stage])}
        </li>
      ))}
    </ol>
  )
}
