import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { Segmented } from '@/components/segmented'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useProviders } from '@/features/models/store'
import { effortLabel, pickerModels } from '@/features/models/utils'
import { useSettings } from '../store'
import { commitInstanceOf, defaultChoiceOf } from '../utils'

const CLI_DEFAULT = 'cli-default'

const SEGMENTED_EFFORTS_MAX = 4

// The next new thread starts from the last pick, so a changed default replaces it.
const applyDefaultChoice = () => {
  const choice = defaultChoiceOf(useSettings.getState(), useProviders.getState().instances)
  if (choice) useProviders.getState().setLastChoice(choice)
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
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue placeholder={t`No connection`} />
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          {instances
            .filter((instance) => instance.enabled)
            .map((instance) => (
              <SelectItem key={instance.id} value={instance.id} className='text-[13px]'>
                {instance.displayName}
              </SelectItem>
            ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

type DefaultModelSelectProps = DefaultSelectProps & {
  // Reading the models starts the agent's program, so a page that nobody asked for them waits for the list to open.
  loadsOnOpen?: boolean
}

export const DefaultModelSelect = ({ id, describedBy, loadsOnOpen = false }: DefaultModelSelectProps) => {
  const defaultModel = useSettings((state) => state.defaultModel)
  const instance = useDefaultInstance()
  const catalog = useProviders((state) => (instance ? state.catalogs[instance.id] : undefined))
  const loadCatalog = useProviders((state) => state.loadCatalog)

  useEffect(() => {
    if (instance && !loadsOnOpen) void loadCatalog(instance.id)
  }, [instance, loadCatalog, loadsOnOpen])

  const handleOpenChange = (isOpen: boolean) => {
    if (isOpen && instance) void loadCatalog(instance.id)
  }

  const models = instance ? pickerModels(instance, catalog) : []
  const isListed = defaultModel === '' || models.some((model) => model.id === defaultModel)

  const handleChange = (value: string) => {
    useSettings.getState().update({ defaultModel: value === CLI_DEFAULT ? '' : value, defaultEffort: '' })
    applyDefaultChoice()
  }

  return (
    <Select
      disabled={!instance}
      value={defaultModel === '' ? CLI_DEFAULT : defaultModel}
      onOpenChange={handleOpenChange}
      onValueChange={handleChange}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end' className='max-h-80'>
        <SelectGroup>
          <SelectItem value={CLI_DEFAULT} className='text-[13px]'>
            <Trans>CLI default</Trans>
          </SelectItem>
          {isListed ? null : (
            <SelectItem value={defaultModel} className='text-[13px]'>
              {defaultModel}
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

  if (efforts.length > 0 && efforts.length <= SEGMENTED_EFFORTS_MAX) {
    const shown = efforts.includes(defaultEffort) ? defaultEffort : (model?.defaultEffort ?? '')
    return (
      <Segmented
        labelledBy={`${id}-label`}
        describedBy={describedBy}
        value={shown}
        options={efforts.map((effort) => ({ id: effort, label: effortLabel(effort) }))}
        onChange={handleChange}
      />
    )
  }

  return (
    <Select
      disabled={efforts.length === 0}
      value={defaultEffort === '' || !efforts.includes(defaultEffort) ? CLI_DEFAULT : defaultEffort}
      onValueChange={handleChange}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          <SelectItem value={CLI_DEFAULT} className='text-[13px]'>
            {model?.defaultEffort ? t`Default (${effortLabel(model.defaultEffort)})` : t`CLI default`}
          </SelectItem>
          {efforts.map((effort) => (
            <SelectItem key={effort} value={effort} className='text-[13px]'>
              {effortLabel(effort)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
