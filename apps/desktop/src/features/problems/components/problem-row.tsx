import { useLingui } from '@lingui/react/macro'
import type { CSSProperties, MouseEvent } from 'react'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName } from '@/features/files/paths'
import { ROW_HEIGHT } from '@/features/search/constants'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, CircleXIcon, TriangleAlertIcon, WandSparklesIcon } from 'lucide-react'
import type { ProblemRow as Row } from '../types'

type ProblemRowProps = {
  id: string
  row: Row
  folder: string
  isActive: boolean
  onOpen: (isPreview: boolean) => void
  // Null where no thread can be started.
  onFix: (() => void) | null
  style: CSSProperties
}

export const ProblemRow = ({ id, row, folder, isActive, onOpen, onFix, style }: ProblemRowProps) => {
  const { t } = useLingui()
  const isFile = row.kind === 'file'
  const { file } = row
  const name = baseName(file.path)

  let label = name
  let title = file.isStale ? `${file.path}\n${t`Changed since it was checked`}` : file.path
  if (!isFile) {
    const { line, column, message, code, severity } = row.problem
    label = severity === 'error' ? t`Error in line ${line}: ${message}` : t`Warning in line ${line}: ${message}`
    title = `${message}${code ? ` (${code})` : ''}\n${name}:${line}:${column + 1}`
  }

  const handleFix = (event: MouseEvent) => {
    event.stopPropagation()
    onFix?.()
  }

  return (
    <div
      id={id}
      role='treeitem'
      aria-level={isFile ? 1 : 2}
      aria-label={label}
      aria-selected={isActive}
      aria-expanded={isFile ? !row.isCollapsed : undefined}
      title={title}
      onClick={(event) => onOpen(event.detail < 2)}
      style={{ ...style, height: ROW_HEIGHT }}
      className={cn(
        'group absolute inset-x-0 flex cursor-default items-center gap-1.5 pr-2 text-[13px] hover:bg-sidebar-accent',
        isFile ? 'pl-1' : 'pl-6',
        isActive &&
          'bg-sidebar-accent group-focus-visible/results:ring-2 group-focus-visible/results:ring-ring group-focus-visible/results:ring-inset'
      )}
    >
      {isFile ? (
        <>
          <ChevronRightIcon className={cn('size-4 shrink-0 text-muted-foreground', !row.isCollapsed && 'rotate-90')} />
          <FileIcon name={name} className='shrink-0' />
          <span className={cn('min-w-0 truncate', folder && 'max-w-[70%] shrink-0', file.isStale && 'opacity-60')}>
            {name}
          </span>
          <span className='min-w-0 flex-1 truncate text-[12px] text-muted-foreground'>{folder}</span>
          {onFix ? (
            <IconTooltip label={t`Fix this file with an agent`}>
              <button
                type='button'
                tabIndex={-1}
                aria-label={t`Fix this file with an agent`}
                onClick={handleFix}
                className={cn('icon-action size-5! opacity-0 group-hover:opacity-100', isActive && 'opacity-100')}
              >
                <WandSparklesIcon />
              </button>
            </IconTooltip>
          ) : null}
          <span className='shrink-0 rounded-sm bg-secondary px-1.5 text-[11px] leading-4 text-secondary-foreground tabular-nums'>
            {row.count}
          </span>
        </>
      ) : (
        <>
          {row.problem.severity === 'error' ? (
            <CircleXIcon className='size-3.5 shrink-0 text-destructive' />
          ) : (
            <TriangleAlertIcon className='size-3.5 shrink-0 text-warn' />
          )}
          <span className={cn('min-w-0 flex-1 truncate', file.isStale && 'opacity-60')}>{row.problem.message}</span>
          <span className='shrink-0 text-[12px] text-muted-foreground tabular-nums'>{row.problem.line}</span>
        </>
      )}
    </div>
  )
}
