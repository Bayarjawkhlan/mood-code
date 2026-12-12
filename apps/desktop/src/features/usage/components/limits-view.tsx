import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { useProviders } from '@/features/models/store'
import { formatAge, formatDuration, isSignedIn, percentLeft, windowLength, windowTitle } from '@/features/models/utils'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { useNow } from '@/hooks/use-now'
import type { UsageWindow } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowRightIcon } from 'lucide-react'
import { LIMIT_DISPLAYS } from '../constants'

const TICK_MS = 30_000

export const LimitsView = () => {
  const { t } = useLingui()
  const instances = useProviders((state) => state.instances)
  const kinds = useProviders((state) => state.kinds)
  const statuses = useProviders((state) => state.statuses)
  const usage = useProviders((state) => state.usage)
  const usageLoading = useProviders((state) => state.usageLoading)
  const showModelWindows = useSettings((state) => state.usageModelWindows)
  const display = useSettings((state) => state.usageDisplay)
  const update = useSettings((state) => state.update)

  const now = useNow(TICK_MS)

  useEffect(() => {
    const { instances: all, statuses: known, refreshUsage } = useProviders.getState()
    for (const instance of all) {
      if (instance.enabled && isSignedIn(known[instance.id])) void refreshUsage(instance.id)
    }
  }, [])

  const handleOpenProviders = () => useSettingsPage.getState().open('accounts')

  const metered = instances.filter(
    (instance) =>
      instance.enabled &&
      instance.usageAccess &&
      kinds.find((info) => info.kind === instance.kind)?.capabilities.usage === true
  )
  return (
    <div className='flex max-w-4xl flex-col gap-4'>
      <div className='flex flex-wrap items-center gap-3'>
        <p className='flex-1 text-[13px] text-fg2'>
          <Trans>Limits the providers report for each account. The tick marks how much of the window has passed.</Trans>
        </p>
        <span className='text-xs text-muted-foreground'>
          <Trans>Show as</Trans>
        </span>
        <Segmented
          label={t`Show as`}
          value={display}
          options={LIMIT_DISPLAYS}
          onChange={(usageDisplay) => update({ usageDisplay })}
        />
      </div>
      {metered.length === 0 ? (
        <p className='rounded-[3px] border px-4 py-3 text-xs text-muted-foreground'>
          <Trans>No Claude or Codex instance reads usage. Turn it on in Settings → Providers.</Trans>
        </p>
      ) : (
        metered.map((instance) => {
          const status = statuses[instance.id]
          const read = usage[instance.id]
          const isReady = isSignedIn(status)
          const windows = (read?.windows ?? []).filter(
            (limit) =>
              limit.kind === 'fiveHour' || limit.kind === 'weekly' || (limit.kind === 'weeklyModel' && showModelWindows)
          )
          const updated = usageLoading[instance.id]
            ? t`Updating…`
            : read?.fetchedAt
              ? t`Updated ${formatAge(read.fetchedAt, now)}`
              : t`Not read`
          return (
            <section key={instance.id} aria-label={instance.displayName} className='rounded-[3px] border bg-panel'>
              <header className='flex items-center gap-3 border-b px-4 py-3'>
                <span className='flex size-7 shrink-0 items-center justify-center rounded-[3px] border'>
                  <AgentLogo agent={instance.kind} icon={instance.icon} className='size-3.5' />
                </span>
                <span className='flex min-w-0 flex-1 flex-col'>
                  <span className='truncate font-medium text-foreground'>{instance.displayName}</span>
                  {status?.email ? (
                    <span className='truncate font-mono text-[11px] text-muted-foreground'>{status.email}</span>
                  ) : null}
                </span>
                <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>{updated}</span>
              </header>
              {!isReady ? (
                <div className='flex items-center gap-3 px-4 py-3'>
                  <span className='flex-1 text-fg2'>
                    <Trans>Not signed in. Open Settings to sign in.</Trans>
                  </span>
                  <Button size='sm' variant='outline' onClick={handleOpenProviders}>
                    <Trans>Open Settings</Trans>
                  </Button>
                </div>
              ) : windows.length > 0 ? (
                <div className='flex flex-col divide-y'>
                  {windows.map((limit) => (
                    <LimitRow
                      key={limit.kind === 'weeklyModel' ? `${limit.kind}:${limit.label}` : limit.kind}
                      limit={limit}
                      display={display}
                      now={now}
                    />
                  ))}
                </div>
              ) : (
                <p className='px-4 py-3 text-xs text-muted-foreground'>
                  {read?.status === 'fresh' ? t`No usage limits reported.` : t`Reading usage…`}
                </p>
              )}
            </section>
          )
        })
      )}
      <div className='flex items-center gap-3 rounded-[3px] border px-4 py-3'>
        <span className='flex-1 text-fg2'>
          <Trans>
            At a limit, a thread moves to the next account in the fallback chain and continues, or waits and resumes
            when it resets.
          </Trans>
        </span>
        <button
          type='button'
          onClick={() => useSettingsPage.getState().open('agents')}
          className='flex shrink-0 items-center gap-1 rounded-[3px] text-foreground underline underline-offset-2 focus-ring'
        >
          <Trans>Fallback chain</Trans>
          <ArrowRightIcon aria-hidden className='size-3.5' />
        </button>
      </div>
      <p className='text-xs text-muted-foreground'>
        <Trans>
          Read by Claude and Codex instances that have usage reading on, in Settings → Providers. The same 5-hour meter
          sits at the bottom of the sidebar.
        </Trans>
      </p>
    </div>
  )
}

type LimitRowProps = { limit: UsageWindow; display: 'used' | 'left'; now: number }

const LimitRow = ({ limit, display, now }: LimitRowProps) => {
  const { t } = useLingui()

  const left = percentLeft(limit)
  const used = 100 - left
  const shown = display === 'used' ? used : left
  const resetsIn = limit.resetsAt === null ? null : Math.max(0, limit.resetsAt - now)
  const length = windowLength(limit)
  const passed = resetsIn !== null && length !== null ? 1 - Math.min(1, resetsIn / length) : null
  const title = windowTitle(limit)
  const duration = resetsIn === null ? '' : formatDuration(resetsIn)
  const amount = display === 'used' ? t`${shown}% used` : t`${shown}% left`
  const tone = used >= 90 ? 'bg-bad' : used >= 70 ? 'bg-warn' : 'bg-fg2'
  return (
    <div className='grid grid-cols-[9rem_minmax(0,1fr)_14rem] items-center gap-4 px-4 py-3'>
      <span className='truncate text-foreground'>{title}</span>
      <div
        role='img'
        aria-label={resetsIn === null ? `${title}: ${amount}` : t`${title}: ${amount}, resets in ${duration}`}
        className='relative h-1.5 rounded-full bg-line'
      >
        <div className={cn('absolute inset-y-0 left-0 rounded-full', tone)} style={{ width: `${shown}%` }} />
        {passed === null ? null : (
          <div
            title={t`How much of the window has passed`}
            className='absolute -inset-y-1.5 w-px bg-foreground/80'
            style={{ left: `${passed * 100}%` }}
          />
        )}
      </div>
      <span
        className={cn(
          'text-right font-mono text-[12px] text-muted-foreground tabular-nums',
          used >= 70 && 'text-warn',
          used >= 90 && 'text-bad'
        )}
      >
        {resetsIn === null ? amount : t`${amount} · resets in ${duration}`}
      </span>
    </div>
  )
}
