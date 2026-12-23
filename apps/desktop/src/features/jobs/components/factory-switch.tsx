import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { MinusIcon, PlusIcon } from 'lucide-react'
import { LIMIT_RANGE } from '../constants'
import { factoryLabel } from '../labels'
import { useJobs } from '../store'

export const FactorySwitch = () => {
  const { t } = useLingui()
  const views = useJobs((state) => state.views)
  const isPaused = useJobs((state) => state.isPaused)
  const setPaused = useJobs((state) => state.setPaused)
  const limits = useJobs((state) => state.limits)
  const setLimits = useJobs((state) => state.setLimits)
  const factory = useJobs((state) => state.factory)
  const now = useNow(60_000)
  useDateFormat()

  const running = useMemo(() => [...views.values()].filter((view) => view.holdsSlot).length, [views])

  const label = factoryLabel(factory, now)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant='outline' size='sm' title={label}>
          <span
            aria-hidden
            className={cn('size-1.5 rounded-full', isPaused ? 'border border-muted-foreground' : 'bg-ok')}
          />
          {isPaused ? <Trans>Paused</Trans> : <Trans>Running</Trans>}
          <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>
            {running}/{limits.total}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-80 gap-0 p-0 text-[13px]'>
        <label className='flex items-center gap-3 border-b border-line px-3.5 py-3'>
          <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
            <span className='text-foreground'>
              <Trans>Start waiting jobs by themselves</Trans>
            </span>
            <span className='text-[12px] text-muted-foreground'>
              <Trans>Off starts nothing new. What runs now goes on.</Trans>
            </span>
          </span>
          <Switch
            checked={!isPaused}
            onCheckedChange={(checked) => setPaused(!checked)}
            aria-label={t`Start waiting jobs by themselves`}
          />
        </label>
        <p role='status' className='border-b border-line px-3.5 py-2.5 text-[12px] wrap-anywhere text-fg2'>
          {label}
        </p>
        <Stepper
          label={t`Jobs at once`}
          value={limits.total}
          onChange={(total) => setLimits({ total, perProject: Math.min(limits.perProject, total) })}
        />
        <Stepper
          label={t`At once in one project`}
          value={limits.perProject}
          max={limits.total}
          onChange={(perProject) => setLimits({ perProject })}
        />
        <p className='px-3.5 pt-0.5 pb-3 text-[12px] text-muted-foreground'>
          <Trans>A job that waits for your answer makes room for the next one.</Trans>
        </p>
      </PopoverContent>
    </Popover>
  )
}

type StepperProps = { label: string; value: number; max?: number; onChange: (value: number) => void }

const Stepper = ({ label, value, max = LIMIT_RANGE.max, onChange }: StepperProps) => {
  const { t } = useLingui()

  return (
    <div role='group' aria-label={label} className='flex items-center gap-2 px-3.5 py-2'>
      <span className='min-w-0 flex-1 text-foreground'>{label}</span>
      <Button
        variant='outline'
        size='icon-xs'
        aria-label={t`Fewer`}
        disabled={value <= LIMIT_RANGE.min}
        onClick={() => onChange(value - 1)}
      >
        <MinusIcon />
      </Button>
      <span aria-live='polite' className='w-5 text-center font-mono text-[12px] tabular-nums'>
        {value}
      </span>
      <Button
        variant='outline'
        size='icon-xs'
        aria-label={t`More`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <PlusIcon />
      </Button>
    </div>
  )
}
