import { CheckIcon, RotateCwIcon, StarIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { Spinner } from '@/components/ui/spinner'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { MODEL_SHORTCUT_COUNT } from '../constants'
import type { CatalogLoad, ModelChoice, PickerRow, PickerTab } from '../types'
import { instanceSummary } from '../utils'
import { SignInCommand } from './sign-in-command'

type PickerModelsProps = {
  tab: PickerTab
  tabInstance: ProviderInstance | undefined
  tabStatus: ProviderInstanceStatus | undefined
  rows: ReadonlyArray<PickerRow>
  isCatalogLoaded: boolean
  catalogLoad: CatalogLoad | undefined
  current: ModelChoice | null
  canStartNewSession: boolean
  searchRef: React.RefObject<HTMLInputElement | null>
  onPick: (row: PickerRow) => void
  onToggleFavorite: (row: PickerRow) => void
  onRetry: (instance: ProviderInstance) => void
}

const Message = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-col gap-2.5 px-4 py-6 text-[13px] text-muted-foreground">{children}</div>
)

export const PickerModels = ({
  tab,
  tabInstance,
  tabStatus,
  rows,
  isCatalogLoaded,
  catalogLoad,
  current,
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
    if (!tabInstance) return null
    const retry = (label: string) => (
      <Button variant="outline" size="sm" className="self-start" onClick={() => onRetry(tabInstance)}>
        <RotateCwIcon data-icon="inline-start" />
        {label}
      </Button>
    )
    if (!tabStatus) {
      return (
        <Message>
          <span className="flex items-center gap-2">
            <Spinner className="size-3.5" />
            Checking {tabInstance.displayName}…
          </span>
        </Message>
      )
    }
    if (tabStatus.state === 'notInstalled') {
      return (
        <Message>
          <span className="text-foreground">{tabInstance.displayName} is not installed.</span>
          <span>Install it in a terminal, then check again.</span>
          <SignInCommand command={tabStatus.installHint} />
          {retry('Check again')}
        </Message>
      )
    }
    if (tabStatus.state !== 'authenticated') {
      return (
        <Message>
          <span className="text-foreground">{instanceSummary(tabInstance, tabStatus)} is not signed in.</span>
          <span>Run this in a terminal, then check again.</span>
          {tabStatus.signInCommand ? <SignInCommand command={tabStatus.signInCommand} /> : null}
          {retry('Check again')}
        </Message>
      )
    }
    if (catalogLoad?.status === 'failed') {
      return (
        <Message>
          <span className="text-foreground">Could not load the model list.</span>
          <span className="break-words">{catalogLoad.message}</span>
          {retry('Try again')}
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
    return rows.length === 0 ? (
      <Message>No models to show. Hidden models come back in Settings → Providers.</Message>
    ) : null
  }

  const status = renderStatus()

  return (
    <Command className="rounded-none! bg-transparent p-0" loop>
      <CommandInput ref={searchRef} placeholder="Search models…" className="md:text-[13px]" />
      {status ?? (
        <CommandList className="max-h-none min-h-0 flex-1 p-1">
          <CommandEmpty className="py-6 text-[13px] text-muted-foreground">No models match.</CommandEmpty>
          {rows.map((row, index) => {
            const isSelected = current?.instanceId === row.instance.id && current.model === row.model.id
            const isFavorite = row.instance.models.favorites.includes(row.model.id)
            const isDisabled = row.needsNewSession && !canStartNewSession
            return (
              <CommandItem
                key={row.key}
                value={row.key}
                keywords={[row.model.displayName, row.model.id, row.instance.displayName]}
                disabled={isDisabled}
                onSelect={() => onPick(row)}
                className={cn('group h-8 gap-2 rounded-md px-2 text-[13px]', row.needsNewSession && 'text-muted-foreground')}
              >
                <span className={cn('flex', row.needsNewSession && 'opacity-50')}>
                  <AgentLogo agent={row.instance.kind} />
                </span>
                <span className="truncate">{row.model.displayName}</span>
                {isSelected ? <CheckIcon className="size-3.5 text-muted-foreground" /> : null}
                {tab.kind === 'favorites' ? (
                  <span className="truncate text-xs text-muted-foreground">{row.instance.displayName}</span>
                ) : null}
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  {row.needsNewSession ? (
                    <span className="hidden text-xs group-data-selected:inline">Start a new session with this model</span>
                  ) : (
                    <IconTooltip label={isFavorite ? 'Remove from favorites' : 'Add to favorites'} side="left">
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
                          isFavorite && 'text-git-modified opacity-100 hover:text-git-modified'
                        )}
                      >
                        <StarIcon className="pointer-events-none size-3.5" fill={isFavorite ? 'currentColor' : 'none'} />
                      </button>
                    </IconTooltip>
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
