import { CheckIcon, RotateCwIcon, StarIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { Spinner } from '@/components/ui/spinner'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import type { Account } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { MODEL_SHORTCUT_COUNT } from '../constants'
import type { CatalogLoad, ModelChoice, PickerRow, PickerTab } from '../types'
import { accountSummary } from '../utils'
import { SignInCommand } from './sign-in-command'

type PickerModelsProps = {
  tab: PickerTab
  tabAccount: Account | undefined
  rows: ReadonlyArray<PickerRow>
  isCatalogLoaded: boolean
  catalogLoad: CatalogLoad | undefined
  current: ModelChoice | null
  favorites: ReadonlyArray<string>
  canStartNewSession: boolean
  searchRef: React.RefObject<HTMLInputElement | null>
  onPick: (row: PickerRow) => void
  onToggleFavorite: (row: PickerRow) => void
  onRetry: (account: Account) => void
}

const Message = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-col gap-2.5 px-4 py-6 text-[13px] text-muted-foreground">{children}</div>
)

export const PickerModels = ({
  tab,
  tabAccount,
  rows,
  isCatalogLoaded,
  catalogLoad,
  current,
  favorites,
  canStartNewSession,
  searchRef,
  onPick,
  onToggleFavorite,
  onRetry
}: PickerModelsProps) => {
  const renderStatus = () => {
    if (tab.kind === 'favorites') {
      return rows.length === 0 ? <Message>No favorites yet. Star a model to keep it here.</Message> : null
    }
    if (!tabAccount) return null
    if (!tabAccount.signedIn) {
      return (
        <Message>
          <span className="text-foreground">{accountSummary(tabAccount)} is not signed in.</span>
          <span>Run this in a terminal, then check again.</span>
          {tabAccount.signInCommand ? <SignInCommand command={tabAccount.signInCommand} /> : null}
          <Button variant="outline" size="sm" className="self-start" onClick={() => onRetry(tabAccount)}>
            <RotateCwIcon data-icon="inline-start" />
            Check again
          </Button>
        </Message>
      )
    }
    if (catalogLoad?.status === 'failed') {
      return (
        <Message>
          <span className="text-foreground">Could not load the model list.</span>
          <span className="break-words">{catalogLoad.message}</span>
          <Button variant="outline" size="sm" className="self-start" onClick={() => onRetry(tabAccount)}>
            <RotateCwIcon data-icon="inline-start" />
            Try again
          </Button>
        </Message>
      )
    }
    if (!isCatalogLoaded) {
      return (
        <Message>
          <span className="flex items-center gap-2">
            <Spinner className="size-3.5" />
            Asking the CLI for its models…
          </span>
        </Message>
      )
    }
    return rows.length === 0 ? <Message>The CLI reported no models for this account.</Message> : null
  }

  const status = renderStatus()

  return (
    <Command className="rounded-none! bg-transparent p-0" loop>
      <CommandInput ref={searchRef} placeholder="Search models…" className="md:text-[13px]" />
      {status ?? (
        <CommandList className="max-h-none min-h-0 flex-1 p-1">
          <CommandEmpty className="py-6 text-[13px] text-muted-foreground">No models match.</CommandEmpty>
          {rows.map((row, index) => {
            const isSelected = current?.accountId === row.account.id && current.model === row.model.id
            const isFavorite = favorites.includes(row.key)
            const isDisabled = row.needsNewSession && !canStartNewSession
            return (
              <CommandItem
                key={row.key}
                value={row.key}
                keywords={[row.model.displayName, row.model.id, row.account.label]}
                disabled={isDisabled}
                onSelect={() => onPick(row)}
                className={cn('group h-8 gap-2 rounded-md px-2 text-[13px]', row.needsNewSession && 'text-muted-foreground')}
              >
                <span className={cn('flex', row.needsNewSession && 'opacity-50')}>
                  <AgentLogo agent={row.account.provider} />
                </span>
                <span className="truncate">{row.model.displayName}</span>
                {isSelected ? <CheckIcon className="size-3.5 text-muted-foreground" /> : null}
                {tab.kind === 'favorites' ? (
                  <span className="truncate text-xs text-muted-foreground">{row.account.email ?? row.account.label}</span>
                ) : null}
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  {row.needsNewSession ? (
                    <span className="hidden text-xs group-data-selected:inline">Start a new session with this model</span>
                  ) : (
                    <button
                      type="button"
                      aria-label={isFavorite ? `Remove ${row.model.displayName} from favorites` : `Add ${row.model.displayName} to favorites`}
                      aria-pressed={isFavorite}
                      onClick={(event) => {
                        event.stopPropagation()
                        onToggleFavorite(row)
                      }}
                      className={cn(
                        'pointer-events-auto flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100',
                        isFavorite && 'text-amber-400 opacity-100 hover:text-amber-300'
                      )}
                    >
                      <StarIcon className="pointer-events-none size-3.5" fill={isFavorite ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  {index < MODEL_SHORTCUT_COUNT ? (
                    <CommandShortcut className="ml-0 rounded bg-muted px-1 py-0.5 text-[11px] tracking-normal">
                      ⌘{index + 1}
                    </CommandShortcut>
                  ) : null}
                </span>
              </CommandItem>
            )
          })}
        </CommandList>
      )}
    </Command>
  )
}
