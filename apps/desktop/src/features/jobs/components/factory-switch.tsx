import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { CHECKS_AT_ONCE, LIMIT_RANGE, USAGE_STOP } from '../constants'
import { factoryLabel } from '../labels'
import { useJobs } from '../store'
import { Stepper } from './stepper'

export const FactorySwitch = () => {
  const { t } = useLingui()
  const views = useJobs((state) => state.views)
  const isPaused = useJobs((state) => state.isPaused)
  const setPaused = useJobs((state) => state.setPaused)
  const limits = useJobs((state) => state.limits)
  const setLimits = useJobs((state) => state.setLimits)
  const usageStopAt = useJobs((state) => state.usageStopAt)
  const setUsageStopAt = useJobs((state) => state.setUsageStopAt)
  const checksAtOnce = useJobs((state) => state.checksAtOnce)
  const setChecksAtOnce = useJobs((state) => state.setChecksAtOnce)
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
          {...LIMIT_RANGE}
          className='px-3.5 py-2'
          onChange={(total) => setLimits({ total, perProject: Math.min(limits.perProject, total) })}
        />
        <Stepper
          label={t`At once in one project`}
          value={limits.perProject}
          min={LIMIT_RANGE.min}
          max={limits.total}
          className='px-3.5 py-2'
          onChange={(perProject) => setLimits({ perProject })}
        />
        <p className='border-b border-line px-3.5 pt-0.5 pb-3 text-[12px] text-muted-foreground'>
          <Trans>A job that waits for your answer makes room for the next one.</Trans>
        </p>
        <Stepper
          label={t`Stop starting jobs at`}
          value={usageStopAt}
          min={USAGE_STOP.min}
          max={USAGE_STOP.max}
          step={USAGE_STOP.step}
          unit='%'
          className='px-3.5 pt-2.5 pb-1'
          onChange={setUsageStopAt}
        />
        <p className='border-b border-line px-3.5 pb-3 text-[12px] text-muted-foreground'>
          <Trans>
            Of an account’s usage window. Running turns finish, and the rest goes on by itself after the reset.
          </Trans>
        </p>
        <Stepper
          label={t`Checks at once`}
          value={checksAtOnce}
          min={CHECKS_AT_ONCE.min}
          max={CHECKS_AT_ONCE.max}
          className='px-3.5 pt-2.5 pb-1'
          onChange={setChecksAtOnce}
        />
        <p className='px-3.5 pb-3 text-[12px] text-muted-foreground'>
          <Trans>Each is a full run of the project’s check command. The others wait their turn.</Trans>
        </p>
      </PopoverContent>
    </Popover>
  )
}
