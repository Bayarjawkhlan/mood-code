import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { CustomFormatter } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { GripVerticalIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { moveCustomFormatter, updateCustomFormatters } from '../utils'
import { CustomFormatterDialog } from './custom-formatter-dialog'

type Drag = { id: string; beforeId: string | null }

const nextId = (list: Array<CustomFormatter>, id: string) =>
  list[list.findIndex((item) => item.id === id) + 1]?.id ?? null

export const CustomFormatterList = () => {
  const { t } = useLingui()
  const formatters = useSettings((state) => state.customFormatters)

  const listRef = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [dialog, setDialog] = useState<{ editing: CustomFormatter | null } | null>(null)

  const handleGripDown = (event: React.PointerEvent, id: string) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ id, beforeId: nextId(formatters, id) })
  }

  const handleGripMove = (event: React.PointerEvent) => {
    if (!drag || !listRef.current) return
    const below = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-formatter-row]')).find(
      (row) =>
        row.dataset.formatterRow !== drag.id && event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2
    )
    const beforeId = below?.dataset.formatterRow ?? null
    if (beforeId !== drag.beforeId) setDrag({ ...drag, beforeId })
  }

  const handleGripUp = () => {
    if (drag && drag.beforeId !== nextId(formatters, drag.id)) moveCustomFormatter(drag.id, drag.beforeId)
    setDrag(null)
  }

  const handleToggle = (id: string, enabled: boolean) =>
    updateCustomFormatters((list) => list.map((item) => (item.id === id ? { ...item, enabled } : item)))

  const handleDelete = (id: string) => updateCustomFormatters((list) => list.filter((item) => item.id !== id))

  const insertBefore = drag && drag.beforeId !== nextId(formatters, drag.id) ? (drag.beforeId ?? 'end') : null
  return (
    <div className='flex flex-col gap-3'>
      <div className='flex items-end justify-between gap-4 px-4'>
        <div className='flex flex-col gap-0.5'>
          <h3 className='text-[13px] font-medium text-foreground'>
            <Trans>Custom formatters</Trans>
          </h3>
          <p className='text-xs text-muted-foreground'>
            <Trans>
              Used in every project, ahead of the language plugin’s formatter. The higher one wins when two claim a
              file.
            </Trans>
          </p>
        </div>
        <Button variant='outline' size='sm' onClick={() => setDialog({ editing: null })}>
          <PlusIcon data-icon='inline-start' />
          <Trans>Add formatter</Trans>
        </Button>
      </div>
      {formatters.length === 0 ? (
        <div className='rounded-lg border border-dashed px-4 py-5 text-center text-xs text-muted-foreground'>
          <Trans>No custom formatters. Add one to use Black, dprint or your own script for some file types.</Trans>
        </div>
      ) : (
        <ol ref={listRef} className='divide-y divide-line rounded-sm border border-line'>
          {formatters.map((formatter) => {
            const { name } = formatter
            return (
              <li
                key={formatter.id}
                data-formatter-row={formatter.id}
                className={cn(
                  'relative flex items-center gap-2 py-2.5 pr-4 pl-2',
                  drag?.id === formatter.id && 'bg-accent/60 opacity-70',
                  insertBefore === formatter.id &&
                    'before:absolute before:inset-x-2 before:-top-px before:h-0.5 before:rounded-full before:bg-ring'
                )}
              >
                <IconTooltip label={t`Drag to reorder`} side='left'>
                  <button
                    type='button'
                    aria-label={t`Drag ${name} to reorder`}
                    onPointerDown={(event) => handleGripDown(event, formatter.id)}
                    onPointerMove={handleGripMove}
                    onPointerUp={handleGripUp}
                    onPointerCancel={() => setDrag(null)}
                    className='flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/60 hover:text-foreground active:cursor-grabbing'
                  >
                    <GripVerticalIcon className='size-3.5' />
                  </button>
                </IconTooltip>
                <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
                  <div className='flex items-center gap-2 text-[13px] leading-5'>
                    <span className='font-medium text-foreground'>{formatter.name}</span>
                    <span className='truncate text-xs text-muted-foreground'>{formatter.fileTypes.join(', ')}</span>
                  </div>
                  <code className='truncate font-mono text-xs text-muted-foreground' title={formatter.command}>
                    {formatter.command}
                  </code>
                </div>
                <IconTooltip label={t`Edit`}>
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t`Edit ${name}`}
                    onClick={() => setDialog({ editing: formatter })}
                    className='text-muted-foreground hover:text-foreground'
                  >
                    <PencilIcon />
                  </Button>
                </IconTooltip>
                <IconTooltip label={t`Delete`}>
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t`Delete ${name}`}
                    onClick={() => handleDelete(formatter.id)}
                    className='text-muted-foreground hover:text-destructive'
                  >
                    <Trash2Icon />
                  </Button>
                </IconTooltip>
                <Switch
                  aria-label={t`Use ${name} for formatting`}
                  checked={formatter.enabled}
                  onCheckedChange={(checked) => handleToggle(formatter.id, checked)}
                  className='ml-1'
                />
              </li>
            )
          })}
        </ol>
      )}
      {insertBefore === 'end' ? <div className='mx-2 -mt-3 h-0.5 rounded-full bg-ring' /> : null}
      <CustomFormatterDialog
        editing={dialog?.editing ?? null}
        open={dialog !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDialog(null)
        }}
      />
    </div>
  )
}
