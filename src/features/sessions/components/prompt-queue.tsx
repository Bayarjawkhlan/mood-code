import { CornerDownLeftIcon, GripVerticalIcon, ImageIcon, PencilIcon, XIcon } from 'lucide-react'
import { useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { QueuedPrompt } from '@/features/workspace/types'
import { cn } from '@/lib/utils'

type Drag = { id: string; from: number; to: number }

type PromptQueueProps = {
  queue: Array<QueuedPrompt>
  isRunning: boolean
  onEdit: (id: string, text: string) => void
  onRemove: (id: string) => void
  onMove: (from: number, to: number) => void
  onSendNow: (id: string) => void
}

export const PromptQueue = ({ queue, isRunning, onEdit, onRemove, onMove, onSendNow }: PromptQueueProps) => {
  const listRef = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)

  const handleGripDown = (event: React.PointerEvent, id: string, index: number) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ id, from: index, to: index })
  }

  // `to` is the position among the other items, which is where `splice` puts the dragged one back.
  const handleGripMove = (event: React.PointerEvent) => {
    if (!drag || !listRef.current) return
    const rows = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-queue-row]'))
    const to = rows.filter(
      (row) =>
        row.dataset.queueRow !== drag.id && event.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2
    ).length
    if (to !== drag.to) setDrag({ ...drag, to })
  }

  const handleGripUp = () => {
    if (drag && drag.to !== drag.from) onMove(drag.from, drag.to)
    setDrag(null)
  }

  const commitEdit = () => {
    if (!editing) return
    const text = editing.text.trim()
    if (text) onEdit(editing.id, text)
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

  const others = drag ? queue.filter((item) => item.id !== drag.id) : queue
  const insertBefore = drag && drag.to !== drag.from ? (others[drag.to]?.id ?? 'end') : null
  return (
    <div className="mx-3 rounded-t-xl border border-b-0 bg-card/60 px-1.5 pt-1.5 pb-1">
      <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
        Queued · {queue.length}
        {isRunning ? null : <span className="font-normal"> · paused until you send</span>}
      </div>
      <ol ref={listRef} className="flex flex-col">
        {queue.map((item, index) => (
          <li
            key={item.id}
            data-queue-row={item.id}
            className={cn(
              'group/queue relative flex min-h-7 items-start gap-1 rounded-md px-1 py-0.5 hover:bg-accent/50',
              drag?.id === item.id && 'bg-accent/60 opacity-70',
              insertBefore === item.id &&
                'before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:rounded-full before:bg-ring'
            )}
          >
            <button
              type="button"
              aria-label="Drag to reorder"
              title="Drag to reorder"
              onPointerDown={(event) => handleGripDown(event, item.id, index)}
              onPointerMove={handleGripMove}
              onPointerUp={handleGripUp}
              onPointerCancel={() => setDrag(null)}
              className="mt-1 flex size-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/60 hover:text-foreground active:cursor-grabbing"
            >
              <GripVerticalIcon className="size-3.5" />
            </button>
            {editing?.id === item.id ? (
              <textarea
                autoFocus
                value={editing.text}
                rows={Math.min(6, editing.text.split('\n').length)}
                onChange={(event) => setEditing({ id: item.id, text: event.target.value })}
                onKeyDown={handleEditKeyDown}
                onBlur={commitEdit}
                aria-label="Queued prompt"
                className="min-w-0 flex-1 resize-none rounded-md border bg-input/40 px-2 py-1 text-[13px] leading-5 outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            ) : (
              <button
                type="button"
                onClick={() => setEditing({ id: item.id, text: item.text })}
                title="Click to edit"
                className="min-w-0 flex-1 cursor-text truncate py-1 text-left text-[13px] leading-5"
              >
                {item.text || <span className="text-muted-foreground">(images only)</span>}
              </button>
            )}
            {item.images.length > 0 ? (
              <span className="mt-1.5 flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
                <ImageIcon className="size-3" />
                {item.images.length}
              </span>
            ) : null}
            <div className="mt-0.5 flex shrink-0 items-center gap-0.5 opacity-0 group-focus-within/queue:opacity-100 group-hover/queue:opacity-100">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => onSendNow(item.id)}
                className="text-muted-foreground hover:text-foreground"
              >
                <CornerDownLeftIcon />
                Send now
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Edit"
                    onClick={() => setEditing({ id: item.id, text: item.text })}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <PencilIcon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Edit</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Remove from queue"
                    onClick={() => onRemove(item.id)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <XIcon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Remove</TooltipContent>
              </Tooltip>
            </div>
          </li>
        ))}
      </ol>
      {insertBefore === 'end' ? <div className="mx-1 h-0.5 rounded-full bg-ring" /> : null}
    </div>
  )
}
