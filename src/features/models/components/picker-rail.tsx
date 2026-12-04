import { StarIcon } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import type { Account, AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import type { PickerTab } from '../types'
import { accountBadges, accountSummary } from '../utils'

type PickerRailProps = {
  tab: PickerTab
  accounts: ReadonlyArray<Account>
  sessionProvider: AgentKind | undefined
  onTabChange: (tab: PickerTab) => void
}

const RAIL_BUTTON =
  'relative flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50'

export const PickerRail = ({ tab, accounts, sessionProvider, onTabChange }: PickerRailProps) => {
  const badges = accountBadges(accounts)

  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      aria-label="Accounts"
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

      {accounts.map((account) => {
        const isActive = tab.kind === 'account' && tab.accountId === account.id
        const isOtherProvider = sessionProvider !== undefined && account.provider !== sessionProvider
        return (
          <Tooltip key={account.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`${accountSummary(account)}${account.signedIn ? '' : ' · not signed in'}`}
                onClick={() => onTabChange({ kind: 'account', accountId: account.id })}
                className={cn(RAIL_BUTTON, isActive && 'bg-muted', isOtherProvider && !isActive && 'opacity-55')}
              >
                <AgentLogo agent={account.provider} className="size-4" />
                <span className="absolute right-0.5 bottom-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-sm bg-background px-0.5 text-[9px] leading-none font-semibold text-muted-foreground ring-1 ring-border">
                  {badges[account.id]}
                </span>
                {account.signedIn ? null : (
                  <span className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500" aria-hidden />
                )}
                {isActive ? (
                  <span className="absolute top-2 -right-[5px] h-5 w-[2px] rounded-full bg-foreground/70" aria-hidden />
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {accountSummary(account)}
              {account.signedIn ? '' : ' · not signed in'}
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
