import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { AgentKind, Environment } from '@/lib/ipc'
import { CheckIcon, ChevronDownIcon, LaptopIcon, ServerIcon, TriangleAlertIcon } from 'lucide-react'
import { fetchLoad, loadLabel } from '../compute'
import type { EnvironmentLoad } from '../compute'
import { useEnvironments } from '../store'
import { isConnected, providersOf, statusLabel } from '../utils'

type EnvironmentPickerProps = {
  value: string | null
  agent: AgentKind
  isRunning?: boolean
  isCompact?: boolean
  onChange: (environmentId: string | null) => void
}

export const EnvironmentPicker = ({ value, agent, isRunning, isCompact, onChange }: EnvironmentPickerProps) => {
  const { t } = useLingui()
  const environments = useEnvironments((state) => state.environments)
  const providers = useEnvironments((state) => state.providers)
  const [isOpen, setIsOpen] = useState(false)
  const [loads, setLoads] = useState<Record<string, EnvironmentLoad>>({})

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open)
    if (!open) return
    for (const environment of environments) {
      if (!isConnected(environment.status)) continue
      void fetchLoad(environment.id).then((load) => {
        if (load) setLoads((current) => ({ ...current, [environment.id]: load }))
      })
    }
  }

  const handleSelect = (environmentId: string | null) => {
    setIsOpen(false)
    if (environmentId !== value) onChange(environmentId)
  }

  if (environments.length === 0) return null

  const current = environments.find((environment) => environment.id === value) ?? null
  const name = current?.name ?? t`This Mac`
  const label = t`Runs on: ${name}`
  const Icon = current ? ServerIcon : LaptopIcon

  const hasAccount = (environment: Environment) =>
    providersOf(providers[environment.id]).some(({ instance, status }) => instance.kind === agent && status?.signedIn)

  const detail = (environment: Environment) => {
    if (environment.via !== 'ssh') return t`Needs SSH for now`
    if (!isConnected(environment.status)) return statusLabel(environment.status)
    const load = loads[environment.id]
    return load ? loadLabel(load) : statusLabel(environment.status)
  }

  const trigger = (
    <Button
      variant='ghost'
      size={isCompact ? 'icon-xs' : 'xs'}
      disabled={isRunning}
      aria-label={label}
      className='max-w-48 min-w-0 text-muted-foreground hover:text-foreground'
    >
      <Icon />
      {isCompact ? null : (
        <>
          <span className='truncate'>{name}</span>
          <ChevronDownIcon className='opacity-60' />
        </>
      )}
    </Button>
  )

  if (isRunning) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className='inline-flex rounded-md focus-ring'>
            {trigger}
          </span>
        </TooltipTrigger>
        <TooltipContent side='top'>
          <Trans>Change after this turn</Trans>
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      {isCompact ? (
        <IconTooltip label={label} side='top'>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        </IconTooltip>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <PopoverContent side='top' align='start' className='w-80 p-0'>
        <Command className='bg-transparent'>
          <CommandList>
            <CommandGroup heading={t`Run the agent on`}>
              <CommandItem value='local' onSelect={() => handleSelect(null)}>
                <LaptopIcon />
                <span className='min-w-0 flex-1 truncate'>
                  <Trans>This Mac</Trans>
                </span>
                {value === null ? <CheckIcon className='size-3.5' /> : null}
              </CommandItem>
              {environments.map((environment) => {
                const canRun = environment.via === 'ssh' && isConnected(environment.status)
                const isMissingAccount = canRun && !hasAccount(environment)
                return (
                  <CommandItem
                    key={environment.id}
                    value={environment.id}
                    disabled={!canRun}
                    onSelect={() => handleSelect(environment.id)}
                  >
                    <ServerIcon />
                    <span className='flex min-w-0 flex-1 flex-col'>
                      <span className='truncate'>{environment.name}</span>
                      <span className='truncate text-xs text-muted-foreground'>{detail(environment)}</span>
                      {isMissingAccount ? (
                        <span className='flex items-center gap-1 text-xs text-amber-500'>
                          <TriangleAlertIcon className='size-3' />
                          <Trans>No signed-in account for this agent there</Trans>
                        </span>
                      ) : null}
                    </span>
                    {value === environment.id ? <CheckIcon className='size-3.5' /> : null}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
          <p className='border-t px-3 py-2 text-xs text-muted-foreground'>
            <Trans>
              The project is copied there for each turn and the changed files come back here. Git stays on this Mac.
            </Trans>
          </p>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
