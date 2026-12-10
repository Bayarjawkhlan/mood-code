import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { ModelChoice } from '@/features/models/types'
import { choiceLabel, effortLabel, instanceSummary } from '@/features/models/utils'
import { useSettings } from '@/features/settings/store'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import type { AgentKind } from '@/lib/ipc'
import { ChevronDownIcon } from 'lucide-react'
import { useEnvironments } from '../store'
import { providersOf } from '../utils'

const DEFAULT_ITEM = 'default'

type RemoteModelPickerProps = {
  environmentId: string
  value: ModelChoice | null
  onChange: (choice: ModelChoice) => void
  threadProvider?: AgentKind
}

export const RemoteModelPicker = ({ environmentId, value, onChange, threadProvider }: RemoteModelPickerProps) => {
  const { t } = useLingui()
  const providers = useEnvironments((state) => state.providers[environmentId])
  const defaultAccess = useSettings((state) => state.access)

  const choices = providersOf(providers).filter(
    ({ instance }) => threadProvider === undefined || instance.kind === threadProvider
  )
  const current = value ?? providers?.lastChoice ?? null
  const currentInstance = choices.find(({ instance }) => instance.id === current?.instanceId)?.instance ?? null
  const models = current ? providers?.models[current.instanceId] : undefined
  const currentModel = models?.find((model) => model.id === current?.model) ?? null

  const pick = (instanceId: string, model: string | null) =>
    onChange({
      instanceId,
      model,
      effort: null,
      fast: false,
      ultracode: false,
      access: current?.access ?? defaultAccess
    })

  const handleModel = (key: string) => {
    const [instanceId, model] = JSON.parse(key) as [string, string | null]
    pick(instanceId, model)
  }

  const handleEffort = (effort: string) => {
    if (current) onChange({ ...current, effort: effort === DEFAULT_ITEM ? null : effort })
  }

  const label = choiceLabel(current, models)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant='ghost'
          size='xs'
          aria-label={t`Model: ${label}`}
          className='min-w-0 text-muted-foreground hover:text-foreground'
        >
          {currentInstance ? <AgentLogo agent={currentInstance.kind} icon={currentInstance.icon} /> : null}
          <span className='truncate text-foreground'>{label}</span>
          <ChevronDownIcon className='size-3 opacity-60' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side='top' align='end' className='max-h-96 w-72 overflow-y-auto'>
        {choices.length === 0 ? (
          <DropdownMenuLabel className='font-normal text-muted-foreground'>
            <Trans>No provider of this agent is turned on in that environment.</Trans>
          </DropdownMenuLabel>
        ) : null}
        <DropdownMenuRadioGroup
          value={current ? JSON.stringify([current.instanceId, current.model]) : ''}
          onValueChange={handleModel}
        >
          {choices.map(({ instance, status }) => (
            <div key={instance.id}>
              <DropdownMenuLabel className='flex items-center gap-1.5 text-xs text-muted-foreground'>
                <AgentLogo agent={instance.kind} icon={instance.icon} />
                <span className='truncate'>{instanceSummary(instance, status ?? undefined)}</span>
              </DropdownMenuLabel>
              <DropdownMenuRadioItem value={JSON.stringify([instance.id, null])}>
                <Trans>Default</Trans>
              </DropdownMenuRadioItem>
              {(providers?.models[instance.id] ?? []).map((model) => (
                <DropdownMenuRadioItem key={model.id} value={JSON.stringify([instance.id, model.id])}>
                  {model.displayName}
                </DropdownMenuRadioItem>
              ))}
            </div>
          ))}
        </DropdownMenuRadioGroup>
        {currentModel && currentModel.efforts.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className='text-xs text-muted-foreground'>
              <Trans>Effort</Trans>
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup value={current?.effort ?? DEFAULT_ITEM} onValueChange={handleEffort}>
              <DropdownMenuRadioItem value={DEFAULT_ITEM}>
                <Trans>Default</Trans>
              </DropdownMenuRadioItem>
              {currentModel.efforts.map((effort) => (
                <DropdownMenuRadioItem key={effort} value={effort}>
                  {effortLabel(effort)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
