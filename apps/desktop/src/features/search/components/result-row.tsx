import { useLingui } from '@lingui/react/macro'
import type { CSSProperties, ReactNode } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName } from '@/features/files/paths'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import type { SearchFile, SearchMatch } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, FolderIcon, LockIcon, ReplaceAllIcon, ReplaceIcon, TriangleAlertIcon } from 'lucide-react'
import { CAUTION_LABELS, REFUSAL_LABELS, ROW_HEIGHT } from '../constants'
import type { ResultRow as Row, TickState } from '../types'

const INDENT = 12

type ResultRowProps = {
  id: string
  row: Row
  folder: string | null
  isActive: boolean
  // Null while only finding: no ticks and no replace buttons then.
  tick: TickState | null
  ticked: number
  onOpen: (isPreview: boolean) => void
  onToggle: () => void
  onTick: (isOn: boolean) => void
  canReplace: boolean
  onReplace: () => void
  style: CSSProperties
}

const Tick = ({
  state,
  isLocked,
  onTick
}: {
  state: TickState
  isLocked: boolean
  onTick: (isOn: boolean) => void
}) => {
  const { t } = useLingui()
  return (
    <Checkbox
      tabIndex={-1}
      aria-label={t`Replace`}
      disabled={isLocked}
      checked={state === 'some' ? 'indeterminate' : state === 'on'}
      onClick={(event) => event.stopPropagation()}
      onCheckedChange={() => onTick(state !== 'on')}
      className='size-3.5 after:hidden data-[state=indeterminate]:before:absolute data-[state=indeterminate]:before:h-0.5 data-[state=indeterminate]:before:w-2 data-[state=indeterminate]:before:bg-foreground [&_svg]:size-3! data-[state=indeterminate]:[&_svg]:hidden'
    />
  )
}

const MatchText = ({ match, isOff }: { match: SearchMatch; isOff: boolean }) => {
  const { before, text, after, replacement } = match
  const isReplaced = replacement !== undefined
  // In a narrow sidebar the rest of the line gives way first, then the start of it, and the change itself last.
  return (
    <span className='flex min-w-0 font-mono text-[12px] whitespace-pre text-muted-foreground'>
      {/* Right to left, so the start gives way and the ellipsis stands there. The mark keeps a last space in its place. */}
      <span dir='rtl' className='min-w-0 overflow-hidden text-ellipsis whitespace-pre'>
        <bdi dir='ltr'>{`${before}\u200e`}</bdi>
      </span>
      <span className='flex max-w-full min-w-0 shrink-0'>
        {text === '' && !isReplaced ? <span className='border-l-2 border-(--code-cursor)' /> : null}
        <span
          className={cn(
            'min-w-0 truncate rounded-[2px]',
            isReplaced && !isOff
              ? 'bg-diff-deleted/15 text-diff-deleted line-through'
              : 'bg-(--code-selection) text-foreground'
          )}
        >
          {text}
        </span>
        {isReplaced && !isOff ? (
          <span className='min-w-0 truncate rounded-[2px] bg-diff-added/15 text-diff-added'>{replacement}</span>
        ) : null}
      </span>
      <span className='min-w-0 shrink-[1000] overflow-hidden'>{after}</span>
    </span>
  )
}

const FileNotes = ({ file }: { file: SearchFile }) => {
  const translate = useTranslate()
  if (file.locked) {
    const label = translate(REFUSAL_LABELS[file.locked.type])
    return (
      <IconTooltip label={label}>
        <LockIcon aria-label={label} className='size-3 shrink-0 text-muted-foreground' />
      </IconTooltip>
    )
  }
  if (!file.caution) return null
  const label = translate(CAUTION_LABELS[file.caution])
  return (
    <IconTooltip label={label}>
      <TriangleAlertIcon aria-label={label} className='size-3 shrink-0 text-warn' />
    </IconTooltip>
  )
}

export const ResultRow = ({
  id,
  row,
  folder,
  isActive,
  tick,
  ticked,
  onOpen,
  onToggle,
  onTick,
  canReplace,
  onReplace,
  style
}: ResultRowProps) => {
  const { t } = useLingui()
  const isLocked = row.kind !== 'folder' && row.file.locked !== undefined
  const isGroup = row.kind !== 'match'
  const count = row.kind === 'folder' ? row.count : row.kind === 'file' ? row.file.count : 0
  const isPartial = tick === 'some'

  const chevron = isGroup ? (
    <button
      type='button'
      tabIndex={-1}
      aria-hidden
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      className='flex size-4 shrink-0 items-center justify-center text-muted-foreground'
    >
      <ChevronRightIcon className={cn('size-4', !row.isCollapsed && 'rotate-90')} />
    </button>
  ) : null

  let label: string
  let title: string
  let content: ReactNode
  switch (row.kind) {
    case 'folder':
      label = row.name
      title = row.path
      content = (
        <>
          <FolderIcon className='size-3.5 shrink-0 text-muted-foreground' />
          <span className='min-w-0 truncate'>{row.name}</span>
        </>
      )
      break
    case 'file': {
      const name = baseName(row.file.path)
      label = name
      title = row.file.path
      content = (
        <>
          <FileIcon name={name} className='shrink-0' />
          <span className={cn('min-w-0 truncate', folder && 'max-w-[70%] shrink-0')}>{name}</span>
          <FileNotes file={row.file} />
          {folder ? <span className='min-w-0 truncate text-[12px] text-muted-foreground'>{folder}</span> : null}
        </>
      )
      break
    }
    case 'match': {
      const { line, column, before, text, after, replacement } = row.match
      const name = baseName(row.file.path)
      const whole = `${before}${text}${after}`.trim()
      label =
        replacement === undefined
          ? t`Line ${line}: ${whole}`
          : t`Line ${line}: ${whole}. ${text} becomes ${replacement}`
      title = `${name}:${line}:${column + 1}`
      content = <MatchText match={row.match} isOff={tick === 'off'} />
    }
  }

  return (
    <div
      id={id}
      role='treeitem'
      aria-level={row.depth + 1}
      aria-label={label}
      aria-selected={isActive}
      aria-expanded={isGroup ? !row.isCollapsed : undefined}
      aria-checked={tick === null ? undefined : tick === 'some' ? 'mixed' : tick === 'on'}
      title={title}
      onClick={(event) => onOpen(event.detail < 2)}
      style={{ ...style, height: ROW_HEIGHT, paddingLeft: 4 + row.depth * INDENT + (isGroup ? 0 : 6) }}
      className={cn(
        'group absolute inset-x-0 flex cursor-default items-center gap-1 pr-2 text-[13px] hover:bg-sidebar-accent',
        isActive &&
          'bg-sidebar-accent group-focus-visible/results:ring-2 group-focus-visible/results:ring-ring group-focus-visible/results:ring-inset'
      )}
    >
      {chevron}
      {tick === null ? null : <Tick state={isLocked ? 'off' : tick} isLocked={isLocked} onTick={onTick} />}
      {content}
      <span className='flex-1' />
      {canReplace && tick !== null && tick !== 'off' && !isLocked ? (
        <span
          className={cn(
            'absolute inset-y-0 hidden items-center bg-sidebar-accent px-0.5 group-hover:flex',
            isGroup ? 'right-11' : 'right-1',
            isActive && 'flex'
          )}
        >
          <IconTooltip
            label={isGroup ? (row.kind === 'file' ? t`Replace in this file` : t`Replace in this folder`) : t`Replace`}
          >
            <button
              type='button'
              tabIndex={-1}
              aria-label={
                isGroup ? (row.kind === 'file' ? t`Replace in this file` : t`Replace in this folder`) : t`Replace`
              }
              onClick={(event) => {
                event.stopPropagation()
                onReplace()
              }}
              className='icon-action'
            >
              {isGroup ? <ReplaceAllIcon /> : <ReplaceIcon />}
            </button>
          </IconTooltip>
        </span>
      ) : null}
      {isGroup ? (
        <span className='shrink-0 rounded-sm bg-secondary px-1.5 text-[11px] leading-4 text-secondary-foreground tabular-nums'>
          {isPartial ? `${ticked}/${count}` : count}
        </span>
      ) : null}
    </div>
  )
}
