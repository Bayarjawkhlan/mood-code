import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import type { Project } from '@/features/workspace/types'
import type { MemoryNote } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, FolderIcon, NotebookIcon, PlusIcon, UserIcon } from 'lucide-react'
import { useMemory } from '../store'
import { buildTree, changedPaths, folderOf, soulFolder, soulLines } from '../tree'
import type { FolderNode, FolderOption, VaultView } from '../types'
import { useSoulState } from '../use-soul-state'
import { folderName, writeSoul } from '../utils'
import { NoteContextMenu } from './note-menu'
import { RecentChanges } from './recent-changes'

type MemorySidebarProps = { vault: VaultView | null; folders: ReadonlyArray<FolderOption>; now: number }

export const MemorySidebar = ({ vault, folders, now }: MemorySidebarProps) => {
  const { t } = useLingui()
  const query = useMemory((state) => state.query)
  const selectedFolder = useMemory((state) => state.selectedFolder)
  const dotsSince = useMemory((state) => state.dotsSince)
  const seenPaths = useMemory((state) => state.seenPaths)

  useEffect(() => {
    document.querySelector(`[data-memory-folder="${CSS.escape(selectedFolder)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selectedFolder])

  const tree = vault ? buildTree(vault, query) : []
  const changed = vault ? changedPaths(vault.changes, dotsSince) : new Set<string>()
  for (const path of seenPaths) changed.delete(path)
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 py-2.5'>
        {vault && vault.changes.length > 0 && query.trim() === '' ? (
          <div className='xl:hidden'>
            <RecentChanges changes={vault.changes} now={now} />
          </div>
        ) : null}
        {vault && tree.length === 0 ? (
          <p className='px-2 py-4 text-center text-xs text-muted-foreground'>
            <Trans>No notes match.</Trans>
          </p>
        ) : null}
        <ul aria-label={t`Memory folders`} className='flex flex-col gap-0.5'>
          {tree.map((folder) => (
            <FolderRow key={folder.id} folder={folder} vault={vault} folders={folders} changed={changed} />
          ))}
        </ul>
      </div>
    </div>
  )
}

type FolderRowProps = {
  folder: FolderNode
  vault: VaultView | null
  folders: ReadonlyArray<FolderOption>
  changed: ReadonlySet<string>
}

const FolderRow = ({ folder, vault, folders, changed }: FolderRowProps) => {
  const { t } = useLingui()
  const isCollapsed = useMemory((state) => state.collapsed.includes(folder.id))
  const isSelected = useMemory((state) => state.selectedFolder === folder.id && state.selectedPath === null)
  const isSearching = useMemory((state) => state.query.trim() !== '')
  const toggleFolder = useMemory((state) => state.toggleFolder)
  const selectFolder = useMemory((state) => state.selectFolder)
  const setDraft = useMemory((state) => state.setDraft)

  const handleToggle = () => {
    if (isCollapsed) selectFolder(folder.id)
    else toggleFolder(folder.id)
  }

  const isOpen = !isCollapsed || isSearching
  const hasSoul = folder.notes.some((note) => soulFolder(note.path) !== null)
  const name = folderName(folder.id, vault)
  const isOrphan = folder.id !== 'me' && folder.id !== 'notes' && folder.project === null
  return (
    <li data-memory-folder={folder.id} className='flex flex-col gap-0.5'>
      <div
        className={cn(
          'group/folder flex h-7 items-center gap-1 rounded-sm pr-1 pl-1.5 hover:bg-raise',
          isSelected && 'bg-raise'
        )}
      >
        <button
          type='button'
          aria-expanded={isOpen}
          onClick={handleToggle}
          className={cn('flex min-w-0 flex-1 items-center gap-1.5 text-[13px]', isOrphan && 'text-muted-foreground')}
        >
          <ChevronRightIcon
            className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-90')}
          />
          <FolderMark folder={folder} />
          <span className='truncate font-medium'>{name}</span>
          <span className='shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums'>
            {folder.notes.length}
          </span>
        </button>
        <IconTooltip label={t`New note in ${name}`}>
          <button
            type='button'
            aria-label={t`New note in ${name}`}
            onClick={() => {
              selectFolder(folder.id)
              setDraft({ kind: 'new', folder: folder.id })
            }}
            className='icon-action opacity-0 group-hover/folder:opacity-100 focus-visible:opacity-100'
          >
            <PlusIcon />
          </button>
        </IconTooltip>
      </div>
      {isOpen && folder.project && !hasSoul && !isSearching ? <NoSoulRow project={folder.project} /> : null}
      {isOpen ? (
        folder.notes.length === 0 ? (
          <p className='py-1 pl-7 text-xs text-muted-foreground'>
            <Trans>No notes yet</Trans>
          </p>
        ) : (
          <ul className='flex flex-col gap-0.5'>
            {folder.notes.map((note) => (
              <NoteRow key={note.path} note={note} folders={folders} hasDot={changed.has(note.path)} />
            ))}
          </ul>
        )
      ) : null}
    </li>
  )
}

const FolderMark = ({ folder }: { folder: FolderNode }) => {
  if (folder.project) return <ProjectAvatar project={folder.project} size='sm' />
  const Icon = folder.id === 'me' ? UserIcon : folder.id === 'notes' ? NotebookIcon : FolderIcon
  return <Icon className='size-4 shrink-0 text-muted-foreground' />
}

const NoSoulRow = ({ project }: { project: Project }) => {
  const { isOn, isDrafting } = useSoulState(project)

  if (!isOn) return null

  return (
    <p className='flex items-center gap-1 py-1 pl-7 text-xs text-muted-foreground'>
      {isDrafting ? (
        <Trans>Writing the soul…</Trans>
      ) : (
        <>
          <Trans>No soul yet</Trans>
          <span aria-hidden>·</span>
          <button
            type='button'
            onClick={() => void writeSoul(project, true)}
            className='rounded-sm text-foreground underline-offset-2 hover:underline'
          >
            <Trans>Write it</Trans>
          </button>
        </>
      )}
    </p>
  )
}

type NoteRowProps = { note: MemoryNote; folders: ReadonlyArray<FolderOption>; hasDot: boolean }

const NoteRow = ({ note, folders, hasDot }: NoteRowProps) => {
  const { t } = useLingui()
  const isSelected = useMemory((state) => state.selectedPath === note.path)
  const selectNote = useMemory((state) => state.selectNote)

  const isSoul = soulFolder(note.path) !== null
  return (
    <li>
      <NoteContextMenu note={note} folders={folders}>
        <button
          type='button'
          aria-current={isSelected ? 'true' : undefined}
          onClick={() => selectNote(note.path, folderOf(note.path))}
          className={cn(
            'flex w-full min-w-0 flex-col rounded-sm py-1 pr-2 pl-7 text-left text-fg2 hover:bg-raise hover:text-foreground',
            isSelected && 'bg-raise text-foreground'
          )}
        >
          <span className='flex w-full min-w-0 items-center gap-1.5'>
            <span className='truncate text-[13px]'>{note.title}</span>
            {isSoul ? (
              <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>
                <Trans>Soul</Trans>
              </span>
            ) : null}
            {hasDot ? (
              <span
                role='img'
                aria-label={t`Changed by an agent`}
                className='size-1.5 shrink-0 rounded-full bg-signal'
              />
            ) : null}
          </span>
          <span className='w-full truncate font-mono text-[11px] text-muted-foreground'>
            {(isSoul ? soulLines(note.body)[0] : undefined) ?? note.label}
          </span>
        </button>
      </NoteContextMenu>
    </li>
  )
}
