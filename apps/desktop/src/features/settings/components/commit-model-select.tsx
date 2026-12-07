import { Trans } from '@lingui/react/macro'
import { useEffect } from 'react'

import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useProviders } from '@/features/models/store'

import { CHEAPEST_MODEL } from '../constants'
import { useSettings } from '../store'
import { commitInstanceOf, commitProvider } from '../utils'

const CHEAPEST = 'cheapest'

type CommitModelSelectProps = { id: string; describedBy: string }

export const CommitModelSelect = ({ id, describedBy }: CommitModelSelectProps) => {
  const commitAgent = useSettings((state) => state.commitAgent)
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const commitModel = useSettings((state) => state.commitModel)
  const commitInstance = useSettings((state) => state.commitInstance)
  const update = useSettings((state) => state.update)
  const provider = commitProvider(commitAgent, defaultAgent)
  const instanceId = useProviders(
    (state) => commitInstanceOf(provider, commitInstance, state.instances)?.id ?? null
  )
  const models = useProviders((state) => (instanceId ? state.catalogs[instanceId]?.models : undefined))
  const loadCatalog = useProviders((state) => state.loadCatalog)

  useEffect(() => {
    if (instanceId) void loadCatalog(instanceId)
  }, [instanceId, loadCatalog])

  const isFollowingDefault = commitAgent === 'default'
  const known = models ?? []
  const isListed = commitModel === '' || known.some((model) => model.id === commitModel)
  return (
    <Select
      disabled={isFollowingDefault}
      value={commitModel === '' || isFollowingDefault ? CHEAPEST : commitModel}
      onValueChange={(value) => update({ commitModel: value === CHEAPEST ? '' : value })}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className="w-52 text-[13px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end" className="max-h-80">
        <SelectGroup>
          <SelectItem value={CHEAPEST} className="text-[13px]">
            <Trans>Cheapest ({CHEAPEST_MODEL[provider]})</Trans>
          </SelectItem>
          {isListed ? null : (
            <SelectItem value={commitModel} className="text-[13px]">
              {commitModel}
            </SelectItem>
          )}
          {known.map((model) => (
            <SelectItem key={model.id} value={model.id} className="text-[13px]">
              {model.displayName}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
