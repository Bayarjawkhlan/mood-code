import { memo } from 'react'
import { ROW_HEIGHT } from '@/features/search/constants'
import type { SymbolKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { SymbolIcon } from './symbol-icon'

const INDENT = 12

type OutlineRowProps = {
  id: string
  index: number
  name: string
  kind: SymbolKind
  depth: number
  hasChildren: boolean
  isFolded: boolean
  isHere: boolean
  isActive: boolean
}

// The symbols are new with every key, so a row takes only plain values and the list handles its clicks.
export const OutlineRow = memo(
  ({ id, index, name, kind, depth, hasChildren, isFolded, isHere, isActive }: OutlineRowProps) => {
    return (
      <div
        id={id}
        role='treeitem'
        data-index={index}
        aria-level={depth + 1}
        aria-label={name}
        aria-selected={isActive}
        aria-current={isHere ? 'location' : undefined}
        aria-expanded={hasChildren ? !isFolded : undefined}
        title={name}
        style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT, paddingLeft: 4 + depth * INDENT }}
        className={cn(
          'absolute inset-x-0 flex cursor-default items-center gap-1.5 pr-2 text-[13px] hover:bg-sidebar-accent',
          isHere && 'bg-sidebar-accent text-foreground',
          isActive &&
            'group-focus-visible/outline:ring-2 group-focus-visible/outline:ring-ring group-focus-visible/outline:ring-inset'
        )}
      >
        <span
          aria-hidden
          data-toggle={hasChildren || undefined}
          className='flex size-4 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground'
        >
          {hasChildren ? <ChevronRightIcon className={cn('size-4', !isFolded && 'rotate-90')} /> : null}
        </span>
        <SymbolIcon kind={kind} />
        <span className='min-w-0 truncate'>{name}</span>
      </div>
    )
  }
)
