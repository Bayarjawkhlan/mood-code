import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useProviders } from '@/features/models/store'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import type { ProviderInstance } from '@/lib/ipc'
import { CHEAPEST_MODEL } from '../constants'
import { commitInstanceOf, hasSmallModel } from '../utils'

const DEFAULT = 'default'
const CHEAPEST = 'cheapest'

type WriterKind = keyof typeof CHEAPEST_MODEL

const WRITER_KINDS = Object.keys(CHEAPEST_MODEL).filter((kind): kind is WriterKind => kind in CHEAPEST_MODEL)

type WriterPick = { agent: WriterKind; instanceId: string } | { agent: typeof DEFAULT; instanceId: '' }

type WriterAgentSelectProps = {
  id: string
  describedBy: string
  agent: WriterKind | typeof DEFAULT
  instanceId: string
  defaultLabel: ReactNode
  onPick: (pick: WriterPick) => void
}

export const WriterAgentSelect = ({
  id,
  describedBy,
  agent,
  instanceId,
  defaultLabel,
  onPick
}: WriterAgentSelectProps) => {
  const instances = useProviders((state) => state.instances)

  const handleChange = (value: string) => {
    const instance = instances.find((candidate) => candidate.id === value)
    if (!instance || !hasSmallModel(instance.kind)) onPick({ agent: DEFAULT, instanceId: '' })
    else onPick({ agent: instance.kind, instanceId: instance.id })
  }

  const shown = agent === DEFAULT ? DEFAULT : (commitInstanceOf(agent, instanceId, instances)?.id ?? DEFAULT)
  return (
    <Select value={shown} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          <SelectItem value={DEFAULT} className='text-[13px]'>
            {defaultLabel}
          </SelectItem>
          {WRITER_KINDS.flatMap((kind) =>
            instances
              .filter((instance) => instance.kind === kind && instance.enabled)
              .map((instance) => (
                <SelectItem key={instance.id} value={instance.id} className='text-[13px]'>
                  <AgentLogo agent={instance.kind} icon={instance.icon} />
                  {instance.displayName}
                </SelectItem>
              ))
          )}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

type WriterModelSelectProps = {
  id: string
  describedBy: string
  instance: ProviderInstance | undefined
  isLocked: boolean
  cheapestLabel: ReactNode
  model: string
  onPick: (model: string) => void
}

export const WriterModelSelect = ({
  id,
  describedBy,
  instance,
  isLocked,
  cheapestLabel,
  model,
  onPick
}: WriterModelSelectProps) => {
  const instanceId = instance?.id ?? null
  const models = useProviders((state) => (instanceId ? state.catalogs[instanceId]?.models : undefined))
  const loadCatalog = useProviders((state) => state.loadCatalog)

  useEffect(() => {
    if (instanceId) void loadCatalog(instanceId)
  }, [instanceId, loadCatalog])

  const known = models ?? []
  const isListed = model === '' || known.some((candidate) => candidate.id === model)
  return (
    <Select
      disabled={isLocked}
      value={model === '' || isLocked ? CHEAPEST : model}
      onValueChange={(value) => onPick(value === CHEAPEST ? '' : value)}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end' className='max-h-80'>
        <SelectGroup>
          <SelectItem value={CHEAPEST} className='text-[13px]'>
            {cheapestLabel}
          </SelectItem>
          {isListed ? null : (
            <SelectItem value={model} className='text-[13px]'>
              {model}
            </SelectItem>
          )}
          {known.map((candidate) => (
            <SelectItem key={candidate.id} value={candidate.id} className='text-[13px]'>
              {candidate.displayName}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
