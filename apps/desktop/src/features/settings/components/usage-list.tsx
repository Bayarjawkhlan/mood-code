import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { useProviders } from '@/features/models/store'
import { formatAge, isSignedIn } from '@/features/models/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { cn } from '@/lib/utils'
import { useSettings, useSettingsDialog } from '../store'
import { UsageMeter } from './usage-meter'

const TICK_MS = 30_000

type UsageListProps = { className?: string }

export const UsageList = ({ className }: UsageListProps) => {
  const { t } = useLingui()
  const instances = useProviders((state) => state.instances)
  const kinds = useProviders((state) => state.kinds)
  const statuses = useProviders((state) => state.statuses)
  const usage = useProviders((state) => state.usage)
  const usageLoading = useProviders((state) => state.usageLoading)
  const showModelWindows = useSettings((state) => state.usageModelWindows)

  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    const { instances: all, statuses: known, refreshUsage } = useProviders.getState()
    for (const instance of all) {
      if (instance.enabled && isSignedIn(known[instance.id])) void refreshUsage(instance.id)
    }
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  const handleOpenProviders = () => useSettingsDialog.getState().open('accounts')

  const metered = instances.filter(
    (instance) =>
      instance.enabled &&
      instance.usageAccess &&
      kinds.find((info) => info.kind === instance.kind)?.capabilities.usage === true
  )
  if (metered.length === 0) {
    return (
      <p className='px-4 py-3 text-xs text-muted-foreground'>
        <Trans>No Claude or Codex instance reads usage. Turn it on in Settings → Providers.</Trans>
      </p>
    )
  }
  return (
    <div className={cn('flex flex-col divide-y', className)}>
      {metered.map((instance) => {
        const status = statuses[instance.id]
        const label = status?.email ?? instance.displayName
        const read = usage[instance.id]
        const windows = (read?.windows ?? []).filter(
          (limit) =>
            limit.kind === 'fiveHour' || limit.kind === 'weekly' || (limit.kind === 'weeklyModel' && showModelWindows)
        )
        const updated = usageLoading[instance.id]
          ? t`Updating…`
          : read?.fetchedAt
            ? t`Updated ${formatAge(read.fetchedAt, now)}`
            : null
        return (
          <section key={instance.id} aria-label={label} className='py-1'>
            <div className='flex items-center gap-2 px-4 pt-2'>
              <AgentLogo agent={instance.kind} icon={instance.icon} className='size-3.5' />
              <span className='min-w-0 flex-1 truncate text-[13px] text-foreground'>{label}</span>
              {updated ? (
                <span className='shrink-0 text-[11px] text-muted-foreground tabular-nums'>{updated}</span>
              ) : null}
            </div>
            {!isSignedIn(status) ? (
              <button
                type='button'
                onClick={handleOpenProviders}
                className='px-4 py-2 text-left text-xs text-muted-foreground hover:text-foreground'
              >
                <Trans>Not signed in. Open Settings to sign in.</Trans>
              </button>
            ) : windows.length > 0 ? (
              windows.map((limit) => (
                <UsageMeter
                  key={limit.kind === 'weeklyModel' ? `${limit.kind}:${limit.label}` : limit.kind}
                  limit={limit}
                  provider={instance.kind}
                  now={now}
                />
              ))
            ) : (
              <p className='px-4 py-2 text-xs text-muted-foreground'>
                {read?.status === 'fresh' ? t`No usage limits reported.` : t`Reading usage…`}
              </p>
            )}
          </section>
        )
      })}
    </div>
  )
}
