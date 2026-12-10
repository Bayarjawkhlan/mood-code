import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useProviders } from '@/features/models/store'
import { pickerModels } from '@/features/models/utils'
import type { ProviderInstance } from '@/lib/ipc'
import { ArrowDownIcon, ArrowUpIcon, XIcon } from 'lucide-react'
import { MAX_FALLBACK_ENTRIES, moveFallbackEntry } from '../fallback-chain'
import { useSettings } from '../store'
import type { FallbackEntry } from '../types'

const CLI_DEFAULT = 'cli-default'
const ADD = 'add'

type FallbackChainEditorProps = { id: string; describedBy: string }

export const FallbackChainEditor = ({ id, describedBy }: FallbackChainEditorProps) => {
  const { t } = useLingui()
  const chain = useSettings((state) => state.fallbackChain)
  const instances = useProviders((state) => state.instances)

  const save = (fallbackChain: Array<FallbackEntry>) => useSettings.getState().update({ fallbackChain })

  const handleAdd = (instanceId: string) => {
    if (instanceId !== ADD) save([...chain, { instanceId, model: null }])
  }

  const addable = instances.filter(
    (instance) => instance.enabled && !chain.some((entry) => entry.instanceId === instance.id)
  )
  return (
    <div id={id} role='group' aria-describedby={describedBy} className='flex w-full flex-col gap-1.5'>
      {chain.length === 0 ? (
        <p className='text-xs text-muted-foreground'>
          <Trans>No fallback: a thread stops at a usage limit and can resume after the reset.</Trans>
        </p>
      ) : null}
      {chain.map((entry, index) => (
        <ChainRow
          key={entry.instanceId}
          entry={entry}
          position={index + 1}
          instance={instances.find((instance) => instance.id === entry.instanceId)}
          isFirst={index === 0}
          isLast={index === chain.length - 1}
          onChange={(next) => save(chain.map((current) => (current.instanceId === next.instanceId ? next : current)))}
          onMove={(by) => save(moveFallbackEntry(chain, entry.instanceId, by))}
          onRemove={() => save(chain.filter((current) => current.instanceId !== entry.instanceId))}
        />
      ))}
      <div>
        <Select value={ADD} onValueChange={handleAdd}>
          <SelectTrigger
            aria-label={t`Add an account to the fallback chain`}
            disabled={addable.length === 0 || chain.length >= MAX_FALLBACK_ENTRIES}
            className='w-52 text-[13px]'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position='popper' align='start'>
            <SelectGroup>
              <SelectItem value={ADD} disabled className='text-[13px]'>
                <Trans>Add account…</Trans>
              </SelectItem>
              {addable.map((instance) => (
                <SelectItem key={instance.id} value={instance.id} className='text-[13px]'>
                  {instance.displayName}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

type ChainRowProps = {
  entry: FallbackEntry
  position: number
  instance: ProviderInstance | undefined
  isFirst: boolean
  isLast: boolean
  onChange: (entry: FallbackEntry) => void
  onMove: (by: -1 | 1) => void
  onRemove: () => void
}

const ChainRow = ({ entry, position, instance, isFirst, isLast, onChange, onMove, onRemove }: ChainRowProps) => {
  const { t } = useLingui()
  const catalog = useProviders((state) => (instance ? state.catalogs[instance.id] : undefined))
  const loadCatalog = useProviders((state) => state.loadCatalog)
  const name = instance?.displayName ?? entry.instanceId

  useEffect(() => {
    if (instance?.enabled) void loadCatalog(instance.id)
  }, [instance, loadCatalog])

  const handleModelChange = (value: string) => onChange({ ...entry, model: value === CLI_DEFAULT ? null : value })

  const models = instance ? pickerModels(instance, catalog) : []
  const isListed = entry.model === null || models.some((model) => model.id === entry.model)
  return (
    <div role='group' aria-label={t`Fallback ${position}: ${name}`} className='flex items-center gap-2'>
      <span className='w-4 text-right text-xs text-muted-foreground tabular-nums'>{position}</span>
      <span className='min-w-0 flex-1 truncate text-[13px]'>
        {name}
        {instance?.enabled === false || !instance ? (
          <span className='ps-2 text-xs text-muted-foreground'>
            {instance ? <Trans>turned off, skipped</Trans> : <Trans>removed, skipped</Trans>}
          </span>
        ) : null}
      </span>
      <Select value={entry.model ?? CLI_DEFAULT} onValueChange={handleModelChange} disabled={!instance}>
        <SelectTrigger aria-label={t`Model for ${name}`} className='w-44 text-[13px]'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position='popper' align='end' className='max-h-80'>
          <SelectGroup>
            <SelectItem value={CLI_DEFAULT} className='text-[13px]'>
              <Trans>Default model</Trans>
            </SelectItem>
            {isListed || entry.model === null ? null : (
              <SelectItem value={entry.model} className='text-[13px]'>
                {entry.model}
              </SelectItem>
            )}
            {models.map((model) => (
              <SelectItem key={model.id} value={model.id} className='text-[13px]'>
                {model.displayName}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Button
        variant='ghost'
        size='icon-xs'
        aria-label={t`Move ${name} up`}
        disabled={isFirst}
        onClick={() => onMove(-1)}
      >
        <ArrowUpIcon />
      </Button>
      <Button
        variant='ghost'
        size='icon-xs'
        aria-label={t`Move ${name} down`}
        disabled={isLast}
        onClick={() => onMove(1)}
      >
        <ArrowDownIcon />
      </Button>
      <Button variant='ghost' size='icon-xs' aria-label={t`Remove ${name}`} onClick={onRemove}>
        <XIcon />
      </Button>
    </div>
  )
}
