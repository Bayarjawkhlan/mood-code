import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import type { AgentKind, ProviderInstance } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, ZapIcon } from 'lucide-react'
import { MODEL_SHORTCUT_COUNT } from '../constants'
import { useProviders } from '../store'
import type { ModelChoice, PickerRow, PickerTab } from '../types'
import { choiceForModel, choiceLabel, fastBlocker, isSignedIn, pickerRows, toggleFavoritePref } from '../utils'
import { PickerEfforts } from './picker-efforts'
import { PickerFooter } from './picker-footer'
import { PickerModels } from './picker-models'
import { PickerRail } from './picker-rail'

type ModelPickerProps = {
  value: ModelChoice | null
  onChange: (choice: ModelChoice) => void
  threadProvider?: AgentKind
  onStartNewThread?: (choice: ModelChoice) => void
  disabled?: boolean
  isCompact?: boolean
  className?: string
}

export const ModelPicker = ({
  value,
  onChange,
  threadProvider,
  onStartNewThread,
  disabled,
  isCompact,
  className
}: ModelPickerProps) => {
  const { t } = useLingui()
  const allInstances = useProviders((state) => state.instances)
  const kinds = useProviders((state) => state.kinds)
  const statuses = useProviders((state) => state.statuses)
  const catalogs = useProviders((state) => state.catalogs)
  const catalogLoads = useProviders((state) => state.catalogLoads)
  const lastChoice = useProviders((state) => state.lastChoice)
  const loadCatalog = useProviders((state) => state.loadCatalog)
  const setModels = useProviders((state) => state.setModels)
  const setLastChoice = useProviders((state) => state.setLastChoice)
  const detect = useProviders((state) => state.detect)
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const defaultAccess = useSettings((state) => state.access)

  const searchRef = useRef<HTMLInputElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [tab, setTab] = useState<PickerTab>({ kind: 'favorites' })

  const instances = allInstances.filter((instance) => instance.enabled)
  const provider = threadProvider ?? defaultAgent
  const isUsable = (choice: ModelChoice | null) => {
    const instance = instances.find((entry) => entry.id === choice?.instanceId)
    return instance !== undefined && instance.kind === provider
  }
  const fallbackInstance =
    instances.find((instance) => instance.kind === provider && instance.configDir === null) ??
    instances.find((instance) => instance.kind === provider) ??
    (threadProvider ? undefined : instances[0])
  const current: ModelChoice | null =
    value ??
    (isUsable(lastChoice) ? lastChoice : null) ??
    (fallbackInstance
      ? {
          instanceId: fallbackInstance.id,
          model: null,
          effort: null,
          fast: false,
          ultracode: false,
          access: defaultAccess
        }
      : null)
  const currentInstance = allInstances.find((instance) => instance.id === current?.instanceId)
  const tabInstanceId = tab.kind === 'instance' ? tab.instanceId : null

  useEffect(() => {
    if (!isOpen) return
    const wanted = tabInstanceId
      ? [tabInstanceId]
      : allInstances.filter((instance) => instance.enabled && instance.models.favorites.length > 0).map((i) => i.id)
    if (currentInstance) wanted.push(currentInstance.id)
    for (const id of new Set(wanted)) {
      if (isSignedIn(statuses[id])) void loadCatalog(id)
    }
  }, [isOpen, tabInstanceId, currentInstance, allInstances, statuses, loadCatalog])

  const capabilities = (kind: AgentKind) => kinds.find((info) => info.kind === kind)?.capabilities ?? null
  const needsNewThread = (instance: ProviderInstance) =>
    threadProvider !== undefined &&
    (instance.kind !== threadProvider ||
      (instance.id !== current?.instanceId && capabilities(instance.kind)?.moveSession !== true))

  const commit = (choice: ModelChoice) => {
    setLastChoice(choice)
    onChange(choice)
  }

  const handleOpenChange = (next: boolean) => {
    if (next) {
      const isListed = instances.some((instance) => instance.id === current?.instanceId)
      setTab(current && isListed ? { kind: 'instance', instanceId: current.instanceId } : { kind: 'favorites' })
    }
    setIsOpen(next)
  }

  const handlePick = (row: PickerRow) => {
    if (!current) return
    const choice = choiceForModel(current, row.instance, row.model, catalogs[row.instance.id])
    if (row.needsNewThread) {
      if (!onStartNewThread) return
      onStartNewThread(choice)
      setIsOpen(false)
      return
    }
    commit(choice)
  }

  const handleRetry = async (instance: ProviderInstance) => {
    await detect([instance.id]).catch((error: unknown) => console.error('Could not check the provider', error))
    await loadCatalog(instance.id, { force: true })
  }

  const handleToggleFavorite = (row: PickerRow) => {
    setModels(row.instance.id, toggleFavoritePref(row.instance.models, row.model.id)).catch((error: unknown) =>
      console.error('Could not save the favourite', error)
    )
  }

  const handleOpenProviders = () => {
    setIsOpen(false)
    useSettingsDialog.getState().open('accounts')
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!event.metaKey || event.altKey || event.ctrlKey || !/^[1-9]$/.test(event.key)) return
    const index = Number(event.key) - 1
    const row = rows[index]
    if (!row || index >= MODEL_SHORTCUT_COUNT) return
    event.preventDefault()
    handlePick(row)
  }

  const rows = pickerRows(tab, instances, catalogs, needsNewThread)
  const tabInstance = instances.find((instance) => instance.id === tabInstanceId)
  const currentCatalog = currentInstance ? catalogs[currentInstance.id] : undefined
  const currentModel = currentCatalog?.models.find((model) => model.id === current?.model)
  const isDefaultModel = current?.model === null
  const blocker = fastBlocker(currentModel, currentCatalog, isDefaultModel)
  const currentCapabilities = currentInstance ? capabilities(currentInstance.kind) : null

  const choiceName = choiceLabel(current, currentCatalog?.models)
  const label = t`Model: ${choiceName}`
  const showsLogoOnly = isCompact === true && currentInstance !== undefined
  const trigger = (
    <PopoverTrigger asChild>
      <Button
        type='button'
        variant='ghost'
        size='sm'
        disabled={disabled}
        aria-label={label}
        data-model-picker
        className={cn(
          'h-7 gap-1.5 rounded-full px-2.5 text-[13px] font-normal text-muted-foreground',
          showsLogoOnly && 'w-7 px-0',
          className
        )}
      >
        {currentInstance ? <AgentLogo agent={currentInstance.kind} icon={currentInstance.icon} /> : null}
        {showsLogoOnly ? null : (
          <>
            <span className='truncate text-foreground'>{choiceName}</span>
            {current?.fast ? <ZapIcon className='size-3 text-foreground' aria-label={t`Fast`} /> : null}
            <ChevronDownIcon className='size-3 opacity-60' />
          </>
        )}
      </Button>
    </PopoverTrigger>
  )
  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      {showsLogoOnly ? (
        <IconTooltip label={label} side='top'>
          {trigger}
        </IconTooltip>
      ) : (
        trigger
      )}
      <PopoverContent
        side='top'
        align='end'
        sideOffset={8}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchRef.current?.focus()
        }}
        onKeyDown={handleKeyDown}
        data-shortcut-context='palette'
        className='w-[640px] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0 text-[13px]'
      >
        {instances.length === 0 || !current ? (
          <div className='flex flex-col items-start gap-2 px-4 py-6'>
            <span className='text-foreground'>
              {instances.length === 0 ? t`No provider is turned on.` : t`No provider of this agent is turned on.`}
            </span>
            <Button variant='outline' size='sm' onClick={handleOpenProviders}>
              <Trans>Open Settings → Providers</Trans>
            </Button>
          </div>
        ) : (
          <>
            <div
              className={cn(
                'grid h-[320px]',
                currentCapabilities?.effort === false
                  ? 'grid-cols-[52px_minmax(0,1fr)]'
                  : 'grid-cols-[52px_minmax(0,1fr)_208px]'
              )}
            >
              <PickerRail
                tab={tab}
                instances={instances}
                statuses={statuses}
                needsNewThread={needsNewThread}
                onTabChange={setTab}
              />
              <PickerModels
                tab={tab}
                tabInstance={tabInstance}
                tabStatus={tabInstance ? statuses[tabInstance.id] : undefined}
                rows={rows}
                isCatalogLoaded={tabInstance ? catalogs[tabInstance.id] !== undefined : true}
                catalogLoad={tabInstance ? catalogLoads[tabInstance.id] : undefined}
                current={current}
                canStartNewThread={onStartNewThread !== undefined}
                searchRef={searchRef}
                onPick={handlePick}
                onToggleFavorite={handleToggleFavorite}
                onRetry={(instance) => void handleRetry(instance)}
              />
              {currentCapabilities?.effort === false ? null : (
                <PickerEfforts
                  model={currentModel}
                  isDefaultModel={isDefaultModel}
                  effort={current.effort}
                  onEffortChange={(effort) => commit({ ...current, effort })}
                />
              )}
            </div>
            {currentCapabilities?.fast || currentCapabilities?.ultracode ? (
              <PickerFooter
                showFast={currentCapabilities.fast}
                fast={current.fast}
                fastBlocker={blocker}
                showUltracode={currentCapabilities.ultracode}
                ultracode={current.ultracode}
                onFastChange={(fast) => commit({ ...current, fast })}
                onUltracodeChange={(ultracode) => commit({ ...current, ultracode })}
              />
            ) : null}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
