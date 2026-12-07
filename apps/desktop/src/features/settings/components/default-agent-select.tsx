import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'

import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useProviders } from '@/features/models/store'
import { effortLabel, pickerModels } from '@/features/models/utils'

import { useSettings } from '../store'
import { commitInstanceOf } from '../utils'

const CLI_DEFAULT = 'cli-default'

// The next new thread starts from the last pick, so a changed default replaces it.
const applyDefaultChoice = () => {
  const { defaultAgent, defaultInstance, defaultModel, defaultEffort, access } = useSettings.getState()
  const instance = commitInstanceOf(defaultAgent, defaultInstance, useProviders.getState().instances)
  if (!instance) return
  useProviders.getState().setLastChoice({
    instanceId: instance.id,
    model: defaultModel === '' ? null : defaultModel,
    effort: defaultModel === '' || defaultEffort === '' ? null : defaultEffort,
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
  const { t } = useLingui()
  const instances = useProviders((state) => state.instances)
  const current = useDefaultInstance()?.id ?? ''

  const handleChange = (instanceId: string) => {
    const instance = instances.find((candidate) => candidate.id === instanceId)
    if (!instance) return
    useSettings
      .getState()
      .update({ defaultAgent: instance.kind, defaultInstance: instance.id, defaultModel: '', defaultEffort: '' })
    applyDefaultChoice()
  }

  return (
    <Select value={current} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className="w-52 text-[13px]">
        <SelectValue placeholder={t`No connection`} />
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
    useSettings.getState().update({ defaultModel: value === CLI_DEFAULT ? '' : value, defaultEffort: '' })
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
            <Trans>CLI default</Trans>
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

export const DefaultEffortSelect = ({ id, describedBy }: DefaultSelectProps) => {
  const { t } = useLingui()
  const defaultModel = useSettings((state) => state.defaultModel)
  const defaultEffort = useSettings((state) => state.defaultEffort)
  const instance = useDefaultInstance()
  const catalog = useProviders((state) => (instance ? state.catalogs[instance.id] : undefined))

  const model = catalog?.models.find((candidate) => candidate.id === defaultModel)
  const efforts = model?.efforts ?? []

  const handleChange = (value: string) => {
    useSettings.getState().update({ defaultEffort: value === CLI_DEFAULT ? '' : value })
    applyDefaultChoice()
  }

  return (
    <Select
      disabled={efforts.length === 0}
      value={defaultEffort === '' || !efforts.includes(defaultEffort) ? CLI_DEFAULT : defaultEffort}
      onValueChange={handleChange}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className="w-52 text-[13px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        <SelectGroup>
          <SelectItem value={CLI_DEFAULT} className="text-[13px]">
            {model?.defaultEffort ? t`Default (${effortLabel(model.defaultEffort)})` : t`CLI default`}
          </SelectItem>
          {efforts.map((effort) => (
            <SelectItem key={effort} value={effort} className="text-[13px]">
              {effortLabel(effort)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

const NO_FALLBACK = 'none'

export const FallbackModelSelect = ({ id, describedBy }: DefaultSelectProps) => {
  const { t } = useLingui()
  const instances = useProviders((state) => state.instances)
  const fallbackInstance = useSettings((state) => state.fallbackInstance)
  const fallbackModel = useSettings((state) => state.fallbackModel)
  const instance = instances.find((candidate) => candidate.id === fallbackInstance && candidate.enabled)
  const catalog = useProviders((state) => (instance ? state.catalogs[instance.id] : undefined))
  const loadCatalog = useProviders((state) => state.loadCatalog)

  useEffect(() => {
    if (instance) void loadCatalog(instance.id)
  }, [instance, loadCatalog])

  const handleInstanceChange = (value: string) =>
    useSettings.getState().update({ fallbackInstance: value === NO_FALLBACK ? '' : value, fallbackModel: '' })

  const handleModelChange = (value: string) =>
    useSettings.getState().update({ fallbackModel: value === CLI_DEFAULT ? '' : value })

  const models = instance ? pickerModels(instance, catalog) : []
  const isListed = fallbackModel === '' || models.some((model) => model.id === fallbackModel)
  return (
    <div className="flex items-center gap-2">
      <Select value={instance?.id ?? NO_FALLBACK} onValueChange={handleInstanceChange}>
        <SelectTrigger id={id} aria-describedby={describedBy} className="w-40 text-[13px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="end">
          <SelectGroup>
            <SelectItem value={NO_FALLBACK} className="text-[13px]">
              <Trans>None</Trans>
            </SelectItem>
            {instances
              .filter((candidate) => candidate.enabled)
              .map((candidate) => (
                <SelectItem key={candidate.id} value={candidate.id} className="text-[13px]">
                  {candidate.displayName}
                </SelectItem>
              ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {instance ? (
        <Select value={fallbackModel === '' ? CLI_DEFAULT : fallbackModel} onValueChange={handleModelChange}>
          <SelectTrigger aria-label={t`Fallback model`} className="w-44 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end" className="max-h-80">
            <SelectGroup>
              <SelectItem value={CLI_DEFAULT} className="text-[13px]">
                <Trans>CLI default</Trans>
              </SelectItem>
              {isListed ? null : (
                <SelectItem value={fallbackModel} className="text-[13px]">
                  {fallbackModel}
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
      ) : null}
    </div>
  )
}
