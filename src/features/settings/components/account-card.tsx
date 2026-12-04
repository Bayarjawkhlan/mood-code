import { RefreshCwIcon, Trash2Icon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SignInCommand } from '@/features/models/components/sign-in-command'
import type { AccountUsage } from '@/features/models/types'
import { formatAge } from '@/features/models/utils'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import type { Account } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { UsageMeter } from './usage-meter'

type AccountCardProps = {
  account: Account
  usage: AccountUsage | undefined
  isRefreshing: boolean
  now: number
  onRefresh: () => void
  onRemove: () => void
}

const usageNotice = (account: Account, usage: AccountUsage, now: number) => {
  const age = usage.fetchedAt === null ? null : formatAge(usage.fetchedAt, now)
  const showing = age === null ? 'No earlier values to show.' : `Showing values from ${age}.`
  switch (usage.status) {
    case 'fresh':
    case 'notSignedIn':
      return null
    case 'stale':
      return age === null ? 'Usage has not been read yet.' : `Could not refresh. ${showing}`
    case 'tokenExpired':
      return `The saved sign-in has expired; running a prompt with this account renews it. ${showing}`
    case 'keychainDenied':
      return account.provider === 'claude'
        ? `macOS did not let Mood Code read the Claude sign-in from the keychain. Choose Always Allow when it asks on the next refresh. ${showing}`
        : `The sign-in could not be read. ${showing}`
  }
}

export const AccountCard = ({ account, usage, isRefreshing, now, onRefresh, onRemove }: AccountCardProps) => {
  const isSignedIn = account.signedIn && usage?.status !== 'notSignedIn'
  const notice = usage && isSignedIn && !isRefreshing ? usageNotice(account, usage, now) : null
  const windows = usage?.windows ?? []

  const renderBody = () => {
    if (!isSignedIn) {
      return (
        <div className="flex flex-col gap-2 px-4 py-3 text-xs text-muted-foreground">
          <span>Not signed in. Run this in a terminal, then refresh.</span>
          {account.signInCommand ? <SignInCommand command={account.signInCommand} className="max-w-xl" /> : null}
        </div>
      )
    }
    if (windows.length > 0) {
      return windows.map((limit) => (
        <UsageMeter
          key={limit.kind === 'weeklyModel' || limit.kind === 'other' ? `${limit.kind}:${limit.label}` : limit.kind}
          limit={limit}
          provider={account.provider}
          now={now}
        />
      ))
    }
    if (usage?.status === 'fresh') {
      return <p className="px-4 py-3 text-xs text-muted-foreground">This account reports no usage limits.</p>
    }
    return isRefreshing || !usage ? (
      <p className="px-4 py-3 text-xs text-muted-foreground">Reading usage…</p>
    ) : null
  }

  return (
    <div className="divide-y rounded-lg border bg-card">
      <div className="flex min-h-14 items-center gap-3 px-4 py-3">
        <AgentLogo agent={account.provider} className="size-4" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[13px] text-foreground">{account.email ?? account.label}</span>
            {account.plan ? (
              <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">
                {account.plan}
              </Badge>
            ) : null}
          </span>
          <span className="truncate text-xs text-muted-foreground" title={account.configDir ?? undefined}>
            {account.configDir ?? 'Default config folder'}
            {' · '}
            <span className={cn(!isSignedIn && 'text-amber-500')}>{isSignedIn ? 'Signed in' : 'Not signed in'}</span>
          </span>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {isRefreshing ? 'Updating…' : usage?.fetchedAt ? `Updated ${formatAge(usage.fetchedAt, now)}` : null}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Refresh ${account.label}`}
              disabled={isRefreshing}
              onClick={onRefresh}
              className="text-muted-foreground"
            >
              <RefreshCwIcon className={cn(isRefreshing && 'animate-spin')} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">{isSignedIn ? 'Refresh usage' : 'Check sign-in again'}</TooltipContent>
        </Tooltip>
        {account.configDir === null ? null : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${account.label}`}
                onClick={onRemove}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2Icon />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Remove from Mood Code (the folder stays)</TooltipContent>
          </Tooltip>
        )}
      </div>
      {notice ? <p className="px-4 py-2.5 text-xs leading-5 text-muted-foreground">{notice}</p> : null}
      {renderBody()}
    </div>
  )
}
