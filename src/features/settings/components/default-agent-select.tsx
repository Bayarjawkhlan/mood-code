import { useEffect } from 'react'

import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useProviders } from '@/features/models/store'
import { pickerModels } from '@/features/models/utils'

import { useSettings } from '../store'
import { commitInstanceOf } from '../utils'

const CLI_DEFAULT = 'cli-default'

// The next new session starts from the last pick, so a changed default replaces it.
const applyDefaultChoice = () => {
  const { defaultAgent, defaultInstance, defaultModel, access } = useSettings.getState()
  const instance = commitInstanceOf(defaultAgent, defaultInstance, useProviders.getState().instances)
  if (!instance) return
  useProviders.getState().setLastChoice({
    instanceId: instance.id,
    model: defaultModel === '' ? null : defaultModel,
    effort: null,
    fast: false,
    ultracode: false,
    access
  })
}

const useDefaultInstance = () => {
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const defaultInstance = useSettings((state) => state.defaultInstance)
  return useProviders((state) => commitInstanceOf(defaultAgent, defaultInstance, state.instances))
}

type DefaultSelectProps = { id: string; describedBy: string }

export const DefaultAgentSelect = ({ id, describedBy }: DefaultSelectProps) => {
  const instances = useProviders((state) => state.instances)
  const current = useDefaultInstance()?.id ?? ''

  const handleChange = (instanceId: string) => {
    const instance = instances.find((candidate) => candidate.id === instanceId)
    if (!instance) return
    useSettings.getState().update({ defaultAgent: instance.kind, defaultInstance: instance.id, defaultModel: '' })
    applyDefaultChoice()
  }

  return (
    <Select value={current} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className="w-52 text-[13px]">
        <SelectValue placeholder="No connection" />
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        <SelectGroup>
          {instances
            .filter((instance) => instance.enabled)
            .map((instance) => (
              <SelectItem key={instance.id} value={instance.id} className="text-[13px]">
                {instance.displayName}
              </SelectItem>
            ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export const DefaultModelSelect = ({ id, describedBy }: DefaultSelectProps) => {
  const defaultModel = useSettings((state) => state.defaultModel)
  const instance = useDefaultInstance()
  const catalog = useProviders((state) => (instance ? state.catalogs[instance.id] : undefined))
  const loadCatalog = useProviders((state) => state.loadCatalog)

  useEffect(() => {
    if (instance) void loadCatalog(instance.id)
  }, [instance, loadCatalog])

  const models = instance ? pickerModels(instance, catalog) : []
  const isListed = defaultModel === '' || models.some((model) => model.id === defaultModel)

  const handleChange = (value: string) => {
    useSettings.getState().update({ defaultModel: value === CLI_DEFAULT ? '' : value })
    applyDefaultChoice()
  }

  return (
    <Select disabled={!instance} value={defaultModel === '' ? CLI_DEFAULT : defaultModel} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className="w-52 text-[13px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end" className="max-h-80">
        <SelectGroup>
          <SelectItem value={CLI_DEFAULT} className="text-[13px]">
            CLI default
          </SelectItem>
          {isListed ? null : (
            <SelectItem value={defaultModel} className="text-[13px]">
              {defaultModel}
            </SelectItem>
          )}
          {models.map((model) => (
            <SelectItem key={model.id} value={model.id} className="text-[13px]">
              {model.displayName}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
