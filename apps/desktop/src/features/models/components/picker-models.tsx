import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { Spinner } from '@/components/ui/spinner'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CheckIcon, RotateCwIcon, StarIcon } from 'lucide-react'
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
  canStartNewThread: boolean
  searchRef: React.RefObject<HTMLInputElement | null>
  onPick: (row: PickerRow) => void
  onToggleFavorite: (row: PickerRow) => void
  onRetry: (instance: ProviderInstance) => void
}

const Message = ({ children }: { children: React.ReactNode }) => (
  <div className='flex flex-col gap-2.5 px-4 py-6 text-[13px] text-muted-foreground'>{children}</div>
)

export const PickerModels = ({
  tab,
  tabInstance,
  tabStatus,
  rows,
  isCatalogLoaded,
  catalogLoad,
  current,
  canStartNewThread,
  searchRef,
  onPick,
  onToggleFavorite,
  onRetry
}: PickerModelsProps) => {
  const { t } = useLingui()
  const renderStatus = () => {
    if (tab.kind === 'favorites') {
      return rows.length === 0 ? (
        <Message>
          <Trans>No favorites yet. Star a model to keep it here.</Trans>
        </Message>
      ) : null
    }
    if (!tabInstance) return null
    const name = tabInstance.displayName
    const summary = tabStatus ? instanceSummary(tabInstance, tabStatus) : ''
    const retry = (label: string) => (
      <Button variant='outline' size='sm' className='self-start' onClick={() => onRetry(tabInstance)}>
        <RotateCwIcon data-icon='inline-start' />
        {label}
      </Button>
    )
    if (!tabStatus) {
      return (
        <Message>
          <span className='flex items-center gap-2'>
            <Spinner className='size-3.5' />
            <Trans>Checking {name}…</Trans>
          </span>
        </Message>
      )
    }
    if (tabStatus.state === 'notInstalled') {
      return (
        <Message>
          <span className='text-foreground'>
            <Trans>{name} is not installed.</Trans>
          </span>
          <span>
            <Trans>Install it in a terminal, then check again.</Trans>
          </span>
          <SignInCommand command={tabStatus.installHint} />
          {retry(t`Check again`)}
        </Message>
      )
    }
    if (tabStatus.state !== 'authenticated') {
      return (
        <Message>
          <span className='text-foreground'>
            <Trans>{summary} is not signed in.</Trans>
          </span>
          <span>
            <Trans>Run this in a terminal, then check again.</Trans>
          </span>
          {tabStatus.signInCommand ? <SignInCommand command={tabStatus.signInCommand} /> : null}
          {retry(t`Check again`)}
        </Message>
      )
    }
    if (catalogLoad?.status === 'failed') {
      return (
        <Message>
          <span className='text-foreground'>
            <Trans>Could not load the model list.</Trans>
          </span>
          <span className='break-words'>{catalogLoad.message}</span>
          {retry(t`Try again`)}
        </Message>
      )
    }
    if (!isCatalogLoaded) {
      return (
        <Message>
          <span className='flex items-center gap-2'>
            <Spinner className='size-3.5' />
            <Trans>Asking the CLI for its models…</Trans>
          </span>
        </Message>
      )
    }
    return rows.length === 0 ? (
      <Message>
        <Trans>No models to show. Hidden models come back in Settings → Providers.</Trans>
      </Message>
    ) : null
  }

  const status = renderStatus()

  return (
    <Command className='rounded-none! bg-transparent p-0' loop>
      <CommandInput ref={searchRef} placeholder={t`Search models…`} className='md:text-[13px]' />
      {status ?? (
        <CommandList className='max-h-none min-h-0 flex-1 p-1'>
          <CommandEmpty className='py-6 text-[13px] text-muted-foreground'>
            <Trans>No models match.</Trans>
          </CommandEmpty>
          {rows.map((row, index) => {
            const isSelected = current?.instanceId === row.instance.id && current.model === row.model.id
            const isFavorite = row.instance.models.favorites.includes(row.model.id)
            const modelName = row.model.displayName
            const isDisabled = row.needsNewThread && !canStartNewThread
            return (
              <CommandItem
                key={row.key}
                value={row.key}
                keywords={[row.model.displayName, row.model.id, row.instance.displayName]}
                disabled={isDisabled}
                onSelect={() => onPick(row)}
                className={cn(
                  'group h-8 gap-2 rounded-md px-2 text-[13px]',
                  row.needsNewThread && 'text-muted-foreground'
                )}
              >
                <span className={cn('flex', row.needsNewThread && 'opacity-50')}>
                  <AgentLogo agent={row.instance.kind} icon={row.instance.icon} />
                </span>
                <span className='truncate'>{row.model.displayName}</span>
                {isSelected ? <CheckIcon className='size-3.5 text-muted-foreground' /> : null}
                {tab.kind === 'favorites' ? (
                  <span className='truncate text-xs text-muted-foreground'>{row.instance.displayName}</span>
                ) : null}
                <span className='ml-auto flex shrink-0 items-center gap-1.5'>
                  {row.needsNewThread ? (
                    <span className='hidden text-xs group-data-selected:inline'>
                      <Trans>Start a new thread with this model</Trans>
                    </span>
                  ) : (
                    <IconTooltip label={isFavorite ? t`Remove from favorites` : t`Add to favorites`} side='left'>
                      <button
                        type='button'
                        aria-label={
                          isFavorite ? t`Remove ${modelName} from favorites` : t`Add ${modelName} to favorites`
                        }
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
                        <StarIcon
                          className='pointer-events-none size-3.5'
                          fill={isFavorite ? 'currentColor' : 'none'}
                        />
                      </button>
                    </IconTooltip>
                  )}
                  {index < MODEL_SHORTCUT_COUNT ? (
                    <CommandShortcut className='ml-0 rounded bg-muted px-1 py-0.5 text-[11px] tracking-normal'>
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
