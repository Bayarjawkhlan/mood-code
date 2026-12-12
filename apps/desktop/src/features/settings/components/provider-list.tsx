import { Trans, useLingui } from '@lingui/react/macro'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useProviders } from '@/features/models/store'
import { pendingUpdate } from '@/features/models/update-rules'
import { errorMessage, statusLine } from '@/features/models/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { PlusIcon } from 'lucide-react'
import { StatusDot } from './status-dot'

type ProviderListProps = {
  instances: ReadonlyArray<ProviderInstance>
  statuses: Record<string, ProviderInstanceStatus>
  selectedId: string | null
  onSelect: (id: string) => void
  onAdd: () => void
}

export const ProviderList = ({ instances, statuses, selectedId, onSelect, onAdd }: ProviderListProps) => {
  const { t } = useLingui()
  const update = useProviders((state) => state.update)

  const handleToggle = async (instance: ProviderInstance, enabled: boolean) => {
    try {
      await update(instance.id, { enabled })
    } catch (error) {
      const name = instance.displayName
      toast.error(enabled ? t`Could not turn ${name} on` : t`Could not turn ${name} off`, {
        description: errorMessage(error)
      })
    }
  }

  return (
    <div className='flex flex-col gap-2.5'>
      <div
        role='listbox'
        aria-label={t`Provider instances`}
        className='flex flex-col overflow-hidden rounded-sm border border-line'
      >
        {instances.map((instance) => {
          const status = statuses[instance.id]
          const cliUpdate = pendingUpdate(status)
          const version = status?.version ?? ''
          const latest = cliUpdate?.latest ?? ''
          const isSelected = instance.id === selectedId
          return (
            <div
              key={instance.id}
              role='option'
              aria-selected={isSelected}
              tabIndex={0}
              onClick={() => onSelect(instance.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onSelect(instance.id)
                }
              }}
              className={cn(
                'flex cursor-default items-center gap-2.5 border-b border-line px-3 py-2.5 focus-ring outline-none last:border-b-0 hover:bg-raise focus-visible:ring-inset',
                isSelected && 'bg-raise'
              )}
            >
              <span className='relative flex shrink-0'>
                <AgentLogo
                  agent={instance.kind}
                  icon={instance.icon}
                  className={cn('size-4', !instance.enabled && 'opacity-50')}
                />
                {instance.color ? (
                  <span
                    className='absolute -right-1 -bottom-1 size-2 rounded-full ring-2 ring-card'
                    style={{ backgroundColor: instance.color }}
                    aria-hidden
                  />
                ) : null}
              </span>
              <span className='flex min-w-0 flex-1 flex-col'>
                <span className='flex min-w-0 items-baseline gap-1.5'>
                  <span
                    className={cn(
                      'truncate text-[13px]',
                      instance.enabled ? 'text-foreground' : 'text-muted-foreground'
                    )}
                  >
                    {instance.displayName}
                  </span>
                  {status?.version ? (
                    <span className='shrink-0 text-[11px] text-muted-foreground tabular-nums'>v{status.version}</span>
                  ) : null}
                </span>
                <span className='flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-muted-foreground'>
                  <StatusDot state={status?.state} />
                  <span className='truncate'>{statusLine(status)}</span>
                </span>
                {cliUpdate ? (
                  <span className='truncate font-mono text-[11px] text-signal tabular-nums'>
                    <Trans>
                      Update available: {version} → {latest}
                    </Trans>
                  </span>
                ) : null}
              </span>
              <Switch
                size='sm'
                checked={instance.enabled}
                aria-label={t`${instance.displayName} on`}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
                onCheckedChange={(checked) => void handleToggle(instance, checked)}
              />
            </div>
          )
        })}
      </div>
      <Button variant='outline' size='sm' onClick={onAdd} className='w-full text-[13px]'>
        <PlusIcon data-icon='inline-start' />
        <Trans>Add provider</Trans>
      </Button>
    </div>
  )
}
