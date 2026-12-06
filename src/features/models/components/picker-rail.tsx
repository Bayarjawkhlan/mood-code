import { StarIcon } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import type { PickerTab } from '../types'
import { instanceBadges, instanceSummary, isSignedIn } from '../utils'

type PickerRailProps = {
  tab: PickerTab
  instances: ReadonlyArray<ProviderInstance>
  statuses: Record<string, ProviderInstanceStatus>
  needsNewSession: (instance: ProviderInstance) => boolean
  onTabChange: (tab: PickerTab) => void
}

const RAIL_BUTTON =
  'relative flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground focus-ring hover:bg-muted hover:text-foreground'

export const PickerRail = ({ tab, instances, statuses, needsNewSession, onTabChange }: PickerRailProps) => {
  const badges = instanceBadges(instances)

  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      aria-label="Providers"
      className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto border-r bg-sidebar/60 py-2"
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            role="tab"
            aria-selected={tab.kind === 'favorites'}
            aria-label="Favorites"
            onClick={() => onTabChange({ kind: 'favorites' })}
            className={cn(RAIL_BUTTON, tab.kind === 'favorites' && 'bg-muted text-foreground')}
          >
            <StarIcon className="size-4" fill={tab.kind === 'favorites' ? 'currentColor' : 'none'} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">Favorites</TooltipContent>
      </Tooltip>

      <div className="my-1 h-px w-6 shrink-0 bg-border" />

      {instances.map((instance) => {
        const isActive = tab.kind === 'instance' && tab.instanceId === instance.id
        const status = statuses[instance.id]
        const signedIn = isSignedIn(status)
        const label = `${instanceSummary(instance, status)}${signedIn || !status ? '' : ' · not signed in'}`
        const badge = badges[instance.id]
        return (
          <Tooltip key={instance.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={label}
                onClick={() => onTabChange({ kind: 'instance', instanceId: instance.id })}
                className={cn(
                  RAIL_BUTTON,
                  isActive && 'bg-muted',
                  needsNewSession(instance) && !isActive && 'opacity-55'
                )}
              >
                <AgentLogo agent={instance.kind} className="size-4" />
                {badge ? (
                  <span
                    className="absolute right-0.5 bottom-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-sm bg-background px-0.5 text-[9px] leading-none font-semibold text-muted-foreground ring-1 ring-border"
                    style={instance.color ? { color: instance.color } : undefined}
                  >
                    {badge}
                  </span>
                ) : null}
                {signedIn || !status ? null : (
                  <span className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500" aria-hidden />
                )}
                {isActive ? (
                  <span className="absolute top-2 -right-[5px] h-5 w-[2px] rounded-full bg-foreground/70" aria-hidden />
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
