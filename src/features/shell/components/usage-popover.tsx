import { GaugeIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useProviders } from '@/features/models/store'
import { formatAge, isSignedIn } from '@/features/models/utils'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { UsageMeter } from '@/features/settings/components/usage-meter'
import { useSettingsDialog } from '@/features/settings/store'

import { BarButton } from './bar-button'

const TICK_MS = 30_000

const UsageList = () => {
  const instances = useProviders((state) => state.instances)
  const kinds = useProviders((state) => state.kinds)
  const statuses = useProviders((state) => state.statuses)
  const usage = useProviders((state) => state.usage)
  const usageLoading = useProviders((state) => state.usageLoading)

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
      <p className="px-4 py-3 text-xs text-muted-foreground">
        No Claude or Codex instance reads usage. Turn it on in Settings → Providers.
      </p>
    )
  }
  return (
    <div className="flex max-h-[70vh] flex-col divide-y overflow-y-auto">
      {metered.map((instance) => {
        const status = statuses[instance.id]
        const label = status?.email ?? instance.displayName
        const read = usage[instance.id]
        const windows = (read?.windows ?? []).filter((limit) => limit.kind === 'fiveHour' || limit.kind === 'weekly')
        const updated = usageLoading[instance.id]
          ? 'Updating…'
          : read?.fetchedAt
            ? `Updated ${formatAge(read.fetchedAt, now)}`
            : null
        return (
          <section key={instance.id} aria-label={label} className="py-1">
            <div className="flex items-center gap-2 px-4 pt-2">
              <AgentLogo agent={instance.kind} className="size-3.5" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{label}</span>
              {updated ? (
                <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{updated}</span>
              ) : null}
            </div>
            {!isSignedIn(status) ? (
              <button
                type="button"
                onClick={handleOpenProviders}
                className="px-4 py-2 text-left text-xs text-muted-foreground hover:text-foreground"
              >
                Not signed in. Open Settings to sign in.
              </button>
            ) : windows.length > 0 ? (
              windows.map((limit) => (
                <UsageMeter key={limit.kind} limit={limit} provider={instance.kind} now={now} />
              ))
            ) : (
              <p className="px-4 py-2 text-xs text-muted-foreground">
                {read?.status === 'fresh' ? 'No usage limits reported.' : 'Reading usage…'}
              </p>
            )}
          </section>
        )
      })}
    </div>
  )
}

export const UsagePopover = () => {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <BarButton label="Usage" isActive={isOpen}>
          <GaugeIcon />
        </BarButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[440px] gap-0 p-0">
        {isOpen ? <UsageList /> : null}
      </PopoverContent>
    </Popover>
  )
}
