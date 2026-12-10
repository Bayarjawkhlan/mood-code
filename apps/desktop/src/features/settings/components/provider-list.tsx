import { Trans, useLingui } from '@lingui/react/macro'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useProviders } from '@/features/models/store'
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
    <div className='flex min-h-0 flex-col border-r bg-sidebar/40'>
      <div className='flex h-11 shrink-0 items-center justify-between gap-2 border-b pr-1.5 pl-3'>
        <span className='text-xs font-medium text-muted-foreground'>
          <Trans>Instances</Trans>
        </span>
        <Button variant='ghost' size='sm' onClick={onAdd} className='text-[13px] text-muted-foreground'>
          <PlusIcon data-icon='inline-start' />
          <Trans>Add provider</Trans>
        </Button>
      </div>
      <div
        role='listbox'
        aria-label={t`Provider instances`}
        className='flex min-h-0 flex-col gap-px overflow-y-auto p-1'
      >
        {instances.map((instance) => {
          const status = statuses[instance.id]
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
                'flex cursor-default items-center gap-2.5 rounded-md px-2 py-2 focus-ring outline-none hover:bg-muted/60',
                isSelected && 'bg-muted hover:bg-muted'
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
                <span className='flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground'>
                  <StatusDot state={status?.state} />
                  <span className='truncate'>{statusLine(status)}</span>
                </span>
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
    </div>
  )
}
