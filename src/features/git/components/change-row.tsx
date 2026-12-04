import { MinusIcon, PlusIcon, Undo2Icon } from 'lucide-react'

import { FileIcon } from '@/features/files/components/file-icon'
import { baseName } from '@/features/files/utils'
import { cn } from '@/lib/utils'

import { CHANGE_TEXT } from '../constants'
import type { ChangedFile, ChangeGroup } from '../types'
import { formatCount } from '../utils'

type ChangeRowProps = {
  file: ChangedFile
  group: ChangeGroup
  onOpen: () => void
  onStage: () => void
  onUnstage: () => void
  onDiscard: () => void
}

export const ChangeRow = ({ file, group, onOpen, onStage, onUnstage, onDiscard }: ChangeRowProps) => {
  const name = baseName(file.path)
  const folder = file.path.slice(0, Math.max(0, file.path.length - name.length - 1))
  const isBinary = file.added === null
  return (
    <li className="group relative flex h-[22px] items-center rounded hover:bg-sidebar-accent focus-within:bg-sidebar-accent">
      <button
        type="button"
        title={`${file.path} (open diff)`}
        onClick={onOpen}
        className="focus-ring flex h-full min-w-0 flex-1 items-center gap-1.5 rounded pl-1 text-left text-xs"
      >
        <FileIcon name={name} className="size-3.5" />
        <span className={cn('shrink-0', file.change === 'deleted' && 'line-through decoration-git-deleted')}>
          {name}
        </span>
        {folder ? <span className="min-w-0 truncate text-[11px] text-muted-foreground">{folder}</span> : null}
      </button>
      <span className="flex shrink-0 items-center gap-1 pr-1 pl-1.5 font-mono text-[10px] tabular-nums group-focus-within:hidden group-hover:hidden">
        {isBinary ? (
          <span className="text-muted-foreground">bin</span>
        ) : (
          <>
            {file.added ? <span className="text-git-added">+{formatCount(file.added)}</span> : null}
            {file.removed ? <span className="text-git-deleted">−{formatCount(file.removed)}</span> : null}
          </>
        )}
      </span>
      <span className="hidden shrink-0 items-center gap-0.5 pl-1 group-focus-within:flex group-hover:flex">
        {group === 'unstaged' ? (
          <>
            <button
              type="button"
              aria-label={`Discard changes to ${name}`}
              title="Discard changes"
              onClick={onDiscard}
              className="icon-action focus-ring"
            >
              <Undo2Icon />
            </button>
            <button
              type="button"
              aria-label={`Stage ${name}`}
              title="Stage"
              onClick={onStage}
              className="icon-action focus-ring"
            >
              <PlusIcon />
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-label={`Unstage ${name}`}
            title="Unstage"
            onClick={onUnstage}
            className="icon-action focus-ring"
          >
            <MinusIcon />
          </button>
        )}
      </span>
      <span
        aria-label={file.change}
        className={cn('w-4 shrink-0 pr-1 text-center font-mono text-[11px] font-medium', CHANGE_TEXT[file.change])}
      >
        {file.letter}
      </span>
    </li>
  )
}
