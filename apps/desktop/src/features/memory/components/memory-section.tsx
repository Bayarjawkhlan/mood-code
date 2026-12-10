import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { revealInFinder } from '@/features/files/utils'
import { useProviders } from '@/features/models/store'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { CHEAPEST_MODEL } from '@/features/settings/constants'
import { useSettingsDialog } from '@/features/settings/store'
import { openPage } from '@/features/shell/utils'
import { ipc } from '@/lib/ipc'
import { BrainIcon, FolderOpenIcon } from 'lucide-react'
import { useMemory } from '../store'
import { chooseVaultFolder, isCuratorKind } from '../utils'

const DEFAULT_INSTANCE = 'default'
const CHEAPEST = 'cheapest'

export const MemorySection = () => {
  const navigate = useNavigate()
  const { t } = useLingui()
  const isEnabled = useMemory((state) => state.enabled)
  const vaultDir = useMemory((state) => state.vaultDir)
  const update = useMemory((state) => state.update)

  const [vaultPath, setVaultPath] = useState<string | null>(null)

  // Configured here as well, so the path asked for next is the one this setting picks.
  useEffect(() => {
    let isCurrent = true
    ipc
      .memoryConfigure(vaultDir)
      .then(() => ipc.memoryVault())
      .then((path) => {
        if (isCurrent) setVaultPath(path)
      })
      .catch((error: unknown) => console.error('Could not read the vault folder', error))
    return () => {
      isCurrent = false
    }
  }, [vaultDir])

  const handleOpenPage = () => {
    useSettingsDialog.getState().close()
    openPage('memory', navigate)
  }

  const handleChangeVault = async () => {
    const folder = await chooseVaultFolder(vaultPath)
    if (folder) update({ vaultDir: folder })
  }

  return (
    <div className='flex flex-col gap-6'>
      <div className='divide-y rounded-lg border bg-card'>
        <SettingsRowFrame
          id='memory-enabled'
          title={t`Use Mood Code memory`}
          description={t`Threads start with the labels of saved notes and get tools to read them; a cheap model saves what stays useful. Turn it off if you keep your own memory.`}
        >
          <Switch
            id='memory-enabled'
            aria-describedby='memory-enabled-description'
            checked={isEnabled}
            onCheckedChange={(enabled) => update({ enabled })}
          />
        </SettingsRowFrame>
        <SettingsRowFrame
          id='memory-vault'
          title={t`Vault location`}
          description={<span className='font-mono break-all'>{vaultPath ?? '…'}</span>}
        >
          <div className='flex items-center gap-1'>
            {vaultDir !== null ? (
              <Button variant='ghost' size='sm' onClick={() => update({ vaultDir: null })}>
                <Trans>Default</Trans>
              </Button>
            ) : null}
            <Button
              variant='ghost'
              size='sm'
              disabled={vaultPath === null}
              onClick={() => vaultPath && revealInFinder(vaultPath)}
            >
              <FolderOpenIcon data-icon='inline-start' />
              <Trans>Reveal</Trans>
            </Button>
            <Button id='memory-vault' variant='outline' size='sm' onClick={() => void handleChangeVault()}>
              <Trans>Change…</Trans>
            </Button>
          </div>
        </SettingsRowFrame>
        <SettingsRowFrame
          id='memory-curator'
          title={t`Curator`}
          description={t`The provider that decides, after a thread has been idle for 10 minutes or is settled, what is worth keeping.`}
        >
          <CuratorInstanceSelect id='memory-curator' />
        </SettingsRowFrame>
        <SettingsRowFrame
          id='memory-curator-model'
          title={t`Curator model`}
          description={t`Cheapest is fast and low-cost.`}
        >
          <CuratorModelSelect id='memory-curator-model' />
        </SettingsRowFrame>
      </div>

      <div className='divide-y rounded-lg border bg-card'>
        <SettingsRowFrame
          id='memory-page'
          title={t`Notes`}
          description={t`Read, write, move and delete notes, and undo what agents saved, on the Memory page.`}
        >
          <Button id='memory-page' variant='outline' size='sm' onClick={handleOpenPage}>
            <BrainIcon data-icon='inline-start' />
            <Trans>Open Memory page</Trans>
          </Button>
        </SettingsRowFrame>
      </div>
    </div>
  )
}

type SelectProps = { id: string }

const CuratorInstanceSelect = ({ id }: SelectProps) => {
  const instances = useProviders((state) => state.instances)
  const curatorInstanceId = useMemory((state) => state.curatorInstanceId)
  const update = useMemory((state) => state.update)

  const choices = instances.filter((instance) => isCuratorKind(instance.kind))
  const isKnown = choices.some((instance) => instance.id === curatorInstanceId)
  return (
    <Select
      value={isKnown && curatorInstanceId ? curatorInstanceId : DEFAULT_INSTANCE}
      onValueChange={(value) =>
        update({ curatorInstanceId: value === DEFAULT_INSTANCE ? null : value, curatorModel: '' })
      }
    >
      <SelectTrigger id={id} aria-describedby={`${id}-description`} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          <SelectItem value={DEFAULT_INSTANCE} className='text-[13px]'>
            <Trans>Default Claude</Trans>
          </SelectItem>
          {choices.map((instance) => (
            <SelectItem key={instance.id} value={instance.id} className='text-[13px]'>
              {instance.displayName}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

const CuratorModelSelect = ({ id }: SelectProps) => {
  const curatorModel = useMemory((state) => state.curatorModel)
  const curatorInstanceId = useMemory((state) => state.curatorInstanceId)
  const update = useMemory((state) => state.update)
  const instances = useProviders((state) => state.instances)
  const defaultInstance = useProviders((state) => state.defaultInstance)
  const catalogs = useProviders((state) => state.catalogs)
  const loadCatalog = useProviders((state) => state.loadCatalog)

  const instance =
    instances.find((candidate) => candidate.id === curatorInstanceId && isCuratorKind(candidate.kind)) ??
    defaultInstance('claude') ??
    null
  const instanceId = instance?.id ?? null

  useEffect(() => {
    if (instanceId) void loadCatalog(instanceId)
  }, [instanceId, loadCatalog])

  const models = (instanceId ? catalogs[instanceId]?.models : undefined) ?? []
  const kind = instance && isCuratorKind(instance.kind) ? instance.kind : 'claude'
  const cheapest = CHEAPEST_MODEL[kind]
  const isListed = curatorModel === '' || models.some((model) => model.id === curatorModel)
  return (
    <Select
      value={curatorModel === '' ? CHEAPEST : curatorModel}
      onValueChange={(value) => update({ curatorModel: value === CHEAPEST ? '' : value })}
    >
      <SelectTrigger id={id} aria-describedby={`${id}-description`} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end' className='max-h-80'>
        <SelectGroup>
          <SelectItem value={CHEAPEST} className='text-[13px]'>
            <Trans>Cheapest ({cheapest})</Trans>
          </SelectItem>
          {isListed ? null : (
            <SelectItem value={curatorModel} className='text-[13px]'>
              {curatorModel}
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
