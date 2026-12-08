import { Trans, useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { revealInFinder } from '@/features/files/utils'
import { useProviders } from '@/features/models/store'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { CHEAPEST_MODEL } from '@/features/settings/constants'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { MemoryNote } from '@/lib/ipc'
import { FolderOpenIcon, PencilIcon, SearchIcon, Trash2Icon } from 'lucide-react'
import { useMemory } from '../store'
import {
  chooseVaultFolder,
  deleteNote,
  groupNotes,
  isCuratorKind,
  loadProjectNames,
  openNote,
  scopeLabel
} from '../utils'

const DEFAULT_INSTANCE = 'default'
const CHEAPEST = 'cheapest'

export const MemorySection = () => {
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

      <MemoryNotes vaultPath={vaultPath} />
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

type MemoryNotesProps = { vaultPath: string | null }

const MemoryNotes = ({ vaultPath }: MemoryNotesProps) => {
  const { t } = useLingui()
  const projects = useWorkspace((state) => state.projects)
  const query = useMemory((state) => state.noteQuery)
  const setQuery = useMemory((state) => state.setNoteQuery)

  const [notes, setNotes] = useState<Array<MemoryNote> | null>(null)

  const refresh = useCallback(() => {
    ipc
      .memoryNotes()
      .then(setNotes)
      .catch((error: unknown) => console.error('Could not list memory notes', error))
  }, [])

  useEffect(() => {
    if (vaultPath !== null) refresh()
  }, [vaultPath, refresh])

  const [projectNames, setProjectNames] = useState<ReadonlyMap<string, string>>(new Map())

  useEffect(() => {
    loadProjectNames(localProjects(projects))
      .then(setProjectNames)
      .catch((error: unknown) => console.error('Could not read memory project folders', error))
  }, [projects, notes])
  const groups = groupNotes(notes ?? [], query)
  return (
    <section className='flex flex-col gap-2'>
      <div className='flex items-center gap-2 px-4'>
        <h3 className='flex-1 text-xs font-medium text-muted-foreground'>
          <Trans>Notes</Trans>
        </h3>
        <div className='relative w-64'>
          <SearchIcon className='pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground' />
          <Input
            aria-label={t`Search memory notes`}
            placeholder={t`Search notes`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            spellCheck={false}
            autoComplete='off'
            className='h-7 pl-7 md:text-[13px]'
          />
        </div>
      </div>
      {notes === null ? null : groups.length === 0 ? (
        <div className='rounded-lg border bg-card px-4 py-6 text-center text-xs text-muted-foreground'>
          {notes.length === 0
            ? t`Nothing saved yet. The curator adds notes after threads go idle, or ask an agent to remember something.`
            : t`No notes match.`}
        </div>
      ) : (
        groups.map(([scope, scopeNotes]) => (
          <div key={scope} className='flex flex-col gap-1'>
            <h4 className='px-4 pt-1 text-xs text-muted-foreground'>{scopeLabel(scope, projectNames)}</h4>
            <ul className='divide-y rounded-lg border bg-card'>
              {scopeNotes.map((note) => {
                const { label } = note
                return (
                  <li key={note.path} className='flex items-center gap-3 px-4 py-2'>
                    <div className='flex min-w-0 flex-1 flex-col'>
                      <span className='truncate text-[13px] text-foreground'>{note.label}</span>
                      <span className='truncate font-mono text-[11px] text-muted-foreground'>
                        {note.path}
                        {note.date ? ` · ${note.date}` : ''}
                      </span>
                    </div>
                    <IconTooltip label={t`Edit`}>
                      <Button
                        variant='ghost'
                        size='icon-sm'
                        aria-label={t`Edit ${label}`}
                        onClick={() => openNote(note)}
                      >
                        <PencilIcon />
                      </Button>
                    </IconTooltip>
                    <IconTooltip label={t`Delete`}>
                      <Button
                        variant='ghost'
                        size='icon-sm'
                        aria-label={t`Delete ${label}`}
                        onClick={() => void deleteNote(note, refresh)}
                        className='text-muted-foreground hover:text-destructive'
                      >
                        <Trash2Icon />
                      </Button>
                    </IconTooltip>
                  </li>
                )
              })}
            </ul>
          </div>
        ))
      )}
    </section>
  )
}
