import { useLingui } from '@lingui/react/macro'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName } from '@/features/files/paths'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { MinusIcon, PlusIcon, Undo2Icon } from 'lucide-react'
import { CHANGE_LABELS, CHANGE_TEXT } from '../constants'
import type { ChangeGroup, ChangedFile } from '../types'

type ChangeRowProps = {
  file: ChangedFile
  group: ChangeGroup
  onOpen: (isPreview: boolean) => void
  onStage: () => void
  onUnstage: () => void
  onDiscard: () => void
}

export const ChangeRow = ({ file, group, onOpen, onStage, onUnstage, onDiscard }: ChangeRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const name = baseName(file.path)
  const { path } = file
  const folder = file.path.slice(0, Math.max(0, file.path.length - name.length - 1))
  return (
    <li className='group relative flex h-[22px] items-center rounded focus-within:bg-sidebar-accent hover:bg-sidebar-accent'>
      <button
        type='button'
        title={t`${path} (open diff)`}
        onClick={(event) => onOpen(event.detail < 2)}
        className='flex h-full min-w-0 flex-1 items-center gap-1.5 rounded pl-1 text-left text-xs focus-ring'
      >
        <FileIcon name={name} className='size-3.5' />
        <span className={cn('shrink-0', file.change === 'deleted' && 'line-through decoration-git-deleted')}>
          {name}
        </span>
        {folder ? <span className='min-w-0 truncate text-[11px] text-muted-foreground'>{folder}</span> : null}
      </button>
      <span className='hidden shrink-0 items-center gap-0.5 pl-1 group-focus-within:flex group-hover:flex'>
        {group === 'unstaged' ? (
          <>
            <IconTooltip label={t`Discard changes`}>
              <button
                type='button'
                aria-label={t`Discard changes to ${name}`}
                onClick={onDiscard}
                className='icon-action focus-ring'
              >
                <Undo2Icon />
              </button>
            </IconTooltip>
            <IconTooltip label={t`Stage`}>
              <button type='button' aria-label={t`Stage ${name}`} onClick={onStage} className='icon-action focus-ring'>
                <PlusIcon />
              </button>
            </IconTooltip>
          </>
        ) : (
          <IconTooltip label={t`Unstage`}>
            <button
              type='button'
              aria-label={t`Unstage ${name}`}
              onClick={onUnstage}
              className='icon-action focus-ring'
            >
              <MinusIcon />
            </button>
          </IconTooltip>
        )}
      </span>
      <span
        aria-label={translate(CHANGE_LABELS[file.change])}
        className={cn('w-4 shrink-0 pr-1 text-center font-mono text-[11px] font-medium', CHANGE_TEXT[file.change])}
      >
        {file.letter}
      </span>
    </li>
  )
}
