import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { revealInFinder } from '@/features/files/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { MemoryNote } from '@/lib/ipc'
import { EllipsisIcon, FolderInputIcon, FolderOpenIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { soulFolder } from '../tree'
import type { FolderOption } from '../types'
import { deleteMemoryNote, editMemoryNote, moveMemoryNote } from '../utils'

type NoteMenuProps = { note: MemoryNote; folders: ReadonlyArray<FolderOption> }

const targetsOf = (note: MemoryNote, folders: ReadonlyArray<FolderOption>) =>
  soulFolder(note.path) === null ? folders.filter((folder) => folder.id !== note.scope) : []

export const NoteContextMenu = ({ note, folders, children }: NoteMenuProps & { children: ReactNode }) => (
  <ContextMenu>
    <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
    <NoteContextMenuContent note={note} folders={folders} />
  </ContextMenu>
)

export const NoteContextMenuContent = ({ note, folders }: NoteMenuProps) => {
  const targets = targetsOf(note, folders)
  return (
    <ContextMenuContent className='w-52'>
      <ContextMenuItem onSelect={() => editMemoryNote(note.path)}>
        <PencilIcon />
        <Trans>Edit</Trans>
      </ContextMenuItem>
      {targets.length > 0 ? (
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <FolderInputIcon />
            <Trans>Move to</Trans>
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className='max-h-80 overflow-y-auto'>
            {targets.map((folder) => (
              <ContextMenuItem key={folder.id} onSelect={() => void moveMemoryNote(note, folder)}>
                {folder.name}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
      ) : null}
      <ContextMenuItem onSelect={() => revealInFinder(note.file)}>
        <FolderOpenIcon />
        <Trans>Reveal in Finder</Trans>
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem variant='destructive' onSelect={() => void deleteMemoryNote(note)}>
        <Trash2Icon />
        <Trans>Delete</Trans>
      </ContextMenuItem>
    </ContextMenuContent>
  )
}

export const NoteMenuButton = ({ note, folders }: NoteMenuProps) => {
  const { t } = useLingui()

  const targets = targetsOf(note, folders)
  return (
    <DropdownMenu>
      <IconTooltip label={t`More`}>
        <DropdownMenuTrigger asChild>
          <button type='button' aria-label={t`More`} className='icon-action'>
            <EllipsisIcon />
          </button>
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align='end' className='w-52'>
        {targets.length > 0 ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FolderInputIcon />
              <Trans>Move to</Trans>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className='max-h-80 overflow-y-auto'>
              {targets.map((folder) => (
                <DropdownMenuItem key={folder.id} onSelect={() => void moveMemoryNote(note, folder)}>
                  {folder.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        <DropdownMenuItem onSelect={() => revealInFinder(note.file)}>
          <FolderOpenIcon />
          <Trans>Reveal in Finder</Trans>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant='destructive' onSelect={() => void deleteMemoryNote(note)}>
          <Trash2Icon />
          <Trans>Delete</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
