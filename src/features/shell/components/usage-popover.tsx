import { GaugeIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAccounts } from '@/features/models/store'
import { formatAge } from '@/features/models/utils'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { UsageMeter } from '@/features/settings/components/usage-meter'
import { useSettingsDialog } from '@/features/settings/store'

import { BarButton } from './bar-button'

const TICK_MS = 30_000

const UsageList = () => {
  const accounts = useAccounts((state) => state.accounts)
  const usage = useAccounts((state) => state.usage)
  const usageLoading = useAccounts((state) => state.usageLoading)

  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    for (const account of useAccounts.getState().accounts) {
      if (account.signedIn) void useAccounts.getState().refreshUsage(account.id)
    }
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  const handleOpenAccounts = () => useSettingsDialog.getState().open('accounts')

  if (accounts.length === 0) {
    return <p className="px-4 py-3 text-xs text-muted-foreground">No accounts found. Add one in Settings.</p>
  }
  return (
    <div className="flex max-h-[70vh] flex-col divide-y overflow-y-auto">
      {accounts.map((account) => {
        const read = usage[account.id]
        const windows = (read?.windows ?? []).filter((limit) => limit.kind === 'fiveHour' || limit.kind === 'weekly')
        const status = usageLoading[account.id]
          ? 'Updating…'
          : read?.fetchedAt
            ? `Updated ${formatAge(read.fetchedAt, now)}`
            : null
        return (
          <section key={account.id} aria-label={account.email ?? account.label} className="py-1">
            <div className="flex items-center gap-2 px-4 pt-2">
              <AgentLogo agent={account.provider} className="size-3.5" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                {account.email ?? account.label}
              </span>
              {status ? (
                <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{status}</span>
              ) : null}
            </div>
            {!account.signedIn ? (
              <button
                type="button"
                onClick={handleOpenAccounts}
                className="px-4 py-2 text-left text-xs text-muted-foreground hover:text-foreground"
              >
                Not signed in. Open Settings to sign in.
              </button>
            ) : windows.length > 0 ? (
              windows.map((limit) => (
                <UsageMeter key={limit.kind} limit={limit} provider={account.provider} now={now} />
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
