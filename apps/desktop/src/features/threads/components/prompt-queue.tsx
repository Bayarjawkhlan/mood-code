import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { QueuedPrompt } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { CornerDownLeftIcon, GripVerticalIcon, ImageIcon, PencilIcon, XIcon } from 'lucide-react'

type Drag = { id: string; beforeId: string | null }

type PromptQueueProps = {
  queue: Array<QueuedPrompt>
  isRunning: boolean
  onEdit: (item: QueuedPrompt, text: string) => void
  onRemove: (id: string) => void
  onMove: (id: string, beforeId: string | null) => void
  onSendNow: (id: string) => void
}

const nextId = (queue: Array<QueuedPrompt>, id: string) =>
  queue[queue.findIndex((item) => item.id === id) + 1]?.id ?? null

export const PromptQueue = ({ queue, isRunning, onEdit, onRemove, onMove, onSendNow }: PromptQueueProps) => {
  const { t } = useLingui()

  const listRef = useRef<HTMLOListElement>(null)
  const [dragState, setDrag] = useState<Drag | null>(null)
  const [editing, setEditing] = useState<{ item: QueuedPrompt; text: string } | null>(null)
  const committedSentId = useRef<string | null>(null)

  const sentEdit = editing !== null && !queue.some((item) => item.id === editing.item.id) ? editing : null
  // The row of a prompt sent mid-edit unmounts without a blur, so its edit is committed here, once.
  useEffect(() => {
    if (!sentEdit || committedSentId.current === sentEdit.item.id) return
    committedSentId.current = sentEdit.item.id
    const text = sentEdit.text.trim()
    if (text && text !== sentEdit.item.text) onEdit(sentEdit.item, text)
  }, [sentEdit, onEdit])

  const drag = dragState && queue.some((item) => item.id === dragState.id) ? dragState : null

  const handleGripDown = (event: React.PointerEvent, id: string) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ id, beforeId: nextId(queue, id) })
  }

  const handleGripMove = (event: React.PointerEvent) => {
    if (!drag || !listRef.current) return
    const below = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-queue-row]')).find(
      (row) =>
        row.dataset.queueRow !== drag.id && event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2
    )
    const beforeId = below?.dataset.queueRow ?? null
    if (beforeId !== drag.beforeId) setDrag({ ...drag, beforeId })
  }

  const handleGripUp = () => {
    if (drag && drag.beforeId !== nextId(queue, drag.id)) onMove(drag.id, drag.beforeId)
    setDrag(null)
  }

  const commitEdit = () => {
    if (!editing) return
    const text = editing.text.trim()
    if (text) onEdit(editing.item, text)
    setEditing(null)
  }

  const handleEditKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      setEditing(null)
    } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      commitEdit()
    }
  }

  if (queue.length === 0) return null

  const insertBefore = drag && drag.beforeId !== nextId(queue, drag.id) ? (drag.beforeId ?? 'end') : null
  const queued = queue.length
  return (
    <div className='flex items-start gap-3 pb-1'>
      <div className='flex h-7 shrink-0 items-center gap-1.5'>
        <span className='label'>
          <Trans>Queued</Trans>
        </span>
        <span className='font-mono text-[11.5px] text-fg2 tabular-nums'>{queued}</span>
        {isRunning ? null : (
          <span className='text-[11.5px] text-muted-foreground'>
            <Trans>paused until you send</Trans>
          </span>
        )}
      </div>
      <ol ref={listRef} className='flex min-w-0 flex-1 flex-col'>
        {queue.map((item, index) => (
          <li
            key={item.id}
            data-queue-row={item.id}
            className={cn(
              'group/queue relative flex min-h-7 items-start gap-1 rounded px-1 py-0.5 hover:bg-raise',
              drag?.id === item.id && 'bg-raise opacity-70',
              insertBefore === item.id &&
                'before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:rounded-full before:bg-ring',
              insertBefore === 'end' &&
                index === queue.length - 1 &&
                'after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ring'
            )}
          >
            <IconTooltip label={t`Drag to reorder`} side='left'>
              <button
                type='button'
                aria-label={t`Drag to reorder`}
                onPointerDown={(event) => handleGripDown(event, item.id)}
                onPointerMove={handleGripMove}
                onPointerUp={handleGripUp}
                onPointerCancel={() => setDrag(null)}
                className='mt-1 flex size-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/60 hover:text-foreground active:cursor-grabbing'
              >
                <GripVerticalIcon className='size-3.5' />
              </button>
            </IconTooltip>
            {editing?.item.id === item.id ? (
              <textarea
                autoFocus
                value={editing.text}
                rows={Math.min(6, editing.text.split('\n').length)}
                onChange={(event) => setEditing({ item, text: event.target.value })}
                onKeyDown={handleEditKeyDown}
                onBlur={commitEdit}
                aria-label={t`Queued prompt`}
                className='min-w-0 flex-1 resize-none input-field px-2 py-1 text-[13px] leading-5'
              />
            ) : (
              <button
                type='button'
                onClick={() => setEditing({ item, text: item.text })}
                title={t`Click to edit`}
                className='min-w-0 flex-1 cursor-text truncate py-1 text-left text-[13px] leading-5 text-fg2'
              >
                {item.text || (
                  <span className='text-muted-foreground'>
                    <Trans>(images only)</Trans>
                  </span>
                )}
              </button>
            )}
            {item.images.length > 0 ? (
              <span className='mt-1.5 flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground'>
                <ImageIcon className='size-3' />
                {item.images.length}
              </span>
            ) : null}
            <div className='mt-0.5 flex shrink-0 items-center gap-0.5 opacity-0 group-focus-within/queue:opacity-100 group-hover/queue:opacity-100'>
              <Button
                type='button'
                variant='ghost'
                size='xs'
                onClick={() => onSendNow(item.id)}
                className='text-muted-foreground hover:text-foreground'
              >
                <CornerDownLeftIcon />
                <Trans>Send now</Trans>
              </Button>
              <IconTooltip label={t`Edit`} side='top'>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-xs'
                  aria-label={t`Edit`}
                  onClick={() => setEditing({ item, text: item.text })}
                  className='text-muted-foreground hover:text-foreground'
                >
                  <PencilIcon />
                </Button>
              </IconTooltip>
            </div>
            <IconTooltip label={t`Remove`} side='top'>
              <Button
                type='button'
                variant='ghost'
                size='icon-xs'
                aria-label={t`Remove from queue`}
                onClick={() => onRemove(item.id)}
                className='mt-0.5 shrink-0 text-muted-foreground hover:text-bad'
              >
                <XIcon />
              </Button>
            </IconTooltip>
          </li>
        ))}
      </ol>
    </div>
  )
}
