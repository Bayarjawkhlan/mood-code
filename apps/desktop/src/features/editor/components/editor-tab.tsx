import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { MouseEvent, PointerEvent } from 'react'
import { FileIcon } from '@/features/files/components/file-icon'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import { LayoutListIcon, PinIcon, XIcon } from 'lucide-react'
import { useEditor } from '../store'
import { startTabDrag } from '../tab-drag'
import { hasAny, isPinned, isPreview } from '../tabs'
import type { EditorTab as EditorTabData } from '../types'
import { closeTab, tabLabel, tabTooltip, togglePinned } from '../utils'
import { TabContextMenu } from './tab-context-menu'

type EditorTabProps = { groupId: string; tab: EditorTabData; isActive: boolean; isGroupFocused: boolean }

export const EditorTab = ({ groupId, tab, isActive, isGroupFocused }: EditorTabProps) => {
  const { t } = useLingui()
  const isDirty = useEditor((state) => hasAny(tab, state.dirty))
  const isWaiting = useEditor((state) => hasAny(tab, state.diskChanges))
  const isDragged = useEditor((state) => state.drag?.from.groupId === groupId && state.drag.from.tabId === tab.id)
  const setActive = useEditor((state) => state.setActive)
  const keepTab = useEditor((state) => state.keepTab)

  const tabRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isActive) tabRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [isActive])

  const ref = { groupId, tabId: tab.id }
  const hasPin = isPinned(tab)

  // Control-click is the context menu on macOS, so it neither activates nor drags.
  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || event.ctrlKey) return
    setActive(groupId, tab.id)
    startTabDrag(event, ref)
  }

  const handleMouseDown = (event: MouseEvent) => {
    if (event.button !== 1) return
    event.preventDefault()
    if (!hasPin) closeTab(ref)
  }

  const isMarked = isDirty || isWaiting
  const label = tabLabel(tab)
  const Icon = hasPin ? PinIcon : XIcon
  return (
    <TabContextMenu groupId={groupId} tab={tab}>
      <div
        ref={tabRef}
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
          onDoubleClick={() => keepTab(ref)}
        >
          {tab.kind === 'excerpts' ? (
            <LayoutListIcon aria-hidden className='size-3.5 shrink-0' />
          ) : (
            <FileIcon name={tab.name} className='size-3.5' />
          )}
          <span className={cn(isPreview(tab) && 'italic')}>{label}</span>
        </button>
        <IconTooltip
          label={hasPin ? t`Unpin tab` : t`Close tab`}
          command={hasPin ? 'editor.togglePinned' : 'editor.closeTab'}
        >
          <button
            type='button'
            aria-label={hasPin ? t`Unpin ${label}` : t`Close ${label}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => (hasPin ? togglePinned(tab, ref) : closeTab(ref))}
            className={cn(
              'flex size-5 items-center justify-center rounded hover:bg-accent',
              !isActive && !isMarked && !hasPin && 'invisible group-hover/tab:visible'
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
            <Icon className={cn('size-3', isMarked && 'hidden group-hover/tab:block')} />
          </button>
        </IconTooltip>
      </div>
    </TabContextMenu>
  )
}
