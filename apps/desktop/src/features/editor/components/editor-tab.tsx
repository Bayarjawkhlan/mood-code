import { useLingui } from '@lingui/react/macro'
import type { MouseEvent, PointerEvent } from 'react'
import { FileIcon } from '@/features/files/components/file-icon'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import { XIcon } from 'lucide-react'
import { useEditor } from '../store'
import { startTabDrag } from '../tab-drag'
import type { EditorTab as EditorTabData } from '../types'
import { closeTab, tabLabel, tabTooltip } from '../utils'
import { TabContextMenu } from './tab-context-menu'

type EditorTabProps = { groupId: string; tab: EditorTabData; isActive: boolean; isGroupFocused: boolean }

export const EditorTab = ({ groupId, tab, isActive, isGroupFocused }: EditorTabProps) => {
  const { t } = useLingui()
  const isDirty = useEditor((state) => state.dirty[tab.id] === true)
  const isWaiting = useEditor((state) => state.diskChanges[tab.id] !== undefined)
  const isDragged = useEditor((state) => state.drag?.from.groupId === groupId && state.drag.from.tabId === tab.id)
  const setActive = useEditor((state) => state.setActive)

  const ref = { groupId, tabId: tab.id }

  // Control-click is the context menu on macOS, so it neither activates nor drags.
  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || event.ctrlKey) return
    setActive(groupId, tab.id)
    startTabDrag(event, ref)
  }

  const handleMouseDown = (event: MouseEvent) => {
    if (event.button !== 1) return
    event.preventDefault()
    closeTab(ref)
  }

  const isMarked = isDirty || isWaiting
  const label = tabLabel(tab)
  return (
    <TabContextMenu groupId={groupId} tab={tab}>
      <div
        data-tab-id={tab.id}
        title={tabTooltip(tab)}
        onPointerDown={handlePointerDown}
        onMouseDown={handleMouseDown}
        className={cn(
          'group/tab flex shrink-0 cursor-default items-center gap-1.5 border-r border-b pr-1 pl-3 text-muted-foreground',
          isActive && 'border-b-transparent bg-background',
          isActive && (isGroupFocused ? 'text-foreground' : 'text-foreground/75'),
          isDragged && 'opacity-50'
        )}
      >
        <button
          type='button'
          className='flex items-center gap-1.5 whitespace-nowrap'
          onClick={() => setActive(groupId, tab.id)}
        >
          <FileIcon name={tab.name} className='size-3.5' />
          {label}
        </button>
        <IconTooltip label={t`Close tab`} command='editor.closeTab'>
          <button
            type='button'
            aria-label={t`Close ${label}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => closeTab(ref)}
            className={cn(
              'flex size-5 items-center justify-center rounded hover:bg-accent',
              !isActive && !isMarked && 'invisible group-hover/tab:visible'
            )}
          >
            {isMarked ? (
              <span
                className={cn(
                  'size-2 rounded-full group-hover/tab:hidden',
                  isWaiting ? 'bg-(--code-warning)' : 'bg-foreground'
                )}
              />
            ) : null}
            <XIcon className={cn('size-3', isMarked && 'hidden group-hover/tab:block')} />
          </button>
        </IconTooltip>
      </div>
    </TabContextMenu>
  )
}
