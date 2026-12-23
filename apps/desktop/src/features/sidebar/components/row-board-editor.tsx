import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { trackPointerDrag } from '@/lib/drop-zones'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, EyeOffIcon, GripVerticalIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { BOARD_ROW_LABELS, ROW_FORM_LABELS, ROW_ITEM_LABELS } from '../constants'
import { BOARD_ROWS, carryStep, dropIndex, focusStep, isLine, moveTo, slotOf, slotsOf } from '../row-board'
import type { BoardMove, BoardRow, BoardSpot, BoardStep } from '../row-board'
import { ROW_FORMS, addSpace, canAddSpace, hideSlot, setForm } from '../row-layout'
import type { FormItem, RowLayout, RowSlot } from '../row-layout'

const STEPS: Readonly<Record<string, BoardStep>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down'
}

const HINT_ID = 'row-board-hint'

const sameSpot = (a: BoardSpot | null, b: BoardSpot) => a !== null && a.row === b.row && a.index === b.index

const hasForms = (slot: RowSlot): slot is FormItem => slot in ROW_FORMS

type DragState = { from: BoardSpot; x: number; y: number; to: BoardSpot | null }

type RowBoardEditorProps = { layout: RowLayout; onChange: (layout: RowLayout) => void }

export const RowBoardEditor = ({ layout, onChange }: RowBoardEditorProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const boardRef = useRef<HTMLDivElement>(null)
  // Set by a move, because an item that changes lines is a new element and loses the focus.
  const refocus = useRef(false)
  const [spot, setSpot] = useState<BoardSpot>({ row: 'top', index: 0 })
  const [carried, setCarried] = useState<{ before: RowLayout; from: BoardSpot } | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [menu, setMenu] = useState<BoardSpot | null>(null)
  const [message, setMessage] = useState('')

  const current: BoardSpot = slotOf(layout, spot) === undefined ? { row: 'top', index: 0 } : spot

  const chipAt = ({ row, index }: BoardSpot) =>
    boardRef.current?.querySelector<HTMLElement>(`[data-board-row='${row}'] [data-board-index='${index}']`)

  useLayoutEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    chipAt(current)?.focus()
  })

  const nameOf = (slot: RowSlot | undefined) => (slot ? translate(ROW_ITEM_LABELS[slot].label) : '')

  const describe = (next: BoardMove) => {
    const name = nameOf(slotOf(next.layout, next.spot))
    if (next.spot.row === 'hidden') return t`${name}: hidden`
    const line = translate(BOARD_ROW_LABELS[next.spot.row])
    const position = next.spot.index + 1
    const count = slotsOf(next.layout, next.spot.row).length
    return t`${name}: ${line}, ${position} of ${count}`
  }

  const apply = (next: BoardMove) => {
    onChange(next.layout)
    setSpot(next.spot)
    setMessage(describe(next))
    refocus.current = true
  }

  const drop = () => {
    const name = nameOf(slotOf(layout, current))
    setCarried(null)
    setMessage(t`${name}: dropped`)
  }

  const putBack = () => {
    if (!carried) return
    const name = nameOf(slotOf(layout, current))
    onChange(carried.before)
    setSpot(carried.from)
    setCarried(null)
    setMessage(t`${name}: back where it was`)
    refocus.current = true
  }

  // The dialog closes on Escape from a listener on the document, so this one sits above it.
  const handleEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    putBack()
  })

  const isCarrying = carried !== null
  useEffect(() => {
    if (!isCarrying) return
    window.addEventListener('keydown', handleEscape, true)
    return () => window.removeEventListener('keydown', handleEscape, true)
  }, [isCarrying])

  // WebKit gives a clicked button no focus, so a press elsewhere has to end the carrying itself.
  const handlePressElsewhere = useEffectEvent((event: PointerEvent) => {
    if (!(event.target instanceof Node && chipAt(current)?.contains(event.target))) drop()
  })

  useEffect(() => {
    if (!isCarrying) return
    window.addEventListener('pointerdown', handlePressElsewhere, true)
    return () => window.removeEventListener('pointerdown', handlePressElsewhere, true)
  }, [isCarrying])

  const hide = (at: BoardSpot) => {
    const slot = slotOf(layout, at)
    if (slot === undefined || !isLine(at.row)) return
    const name = nameOf(slot)
    if (slot === 'title') {
      setMessage(t`${name} cannot be hidden`)
      return
    }
    const next = hideSlot(layout, { line: at.row, index: at.index })
    onChange(next)
    setCarried(null)
    // The focus stays where the item was, so several can be hidden in a row.
    const left = slotsOf(next, at.row).length
    setSpot(left > 0 ? { row: at.row, index: Math.min(at.index, left - 1) } : { row: 'top', index: 0 })
    setMessage(slot === 'space' ? t`${name}: removed` : t`${name}: hidden`)
    refocus.current = true
  }

  const handleKeyDown = (event: React.KeyboardEvent, at: BoardSpot) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const step = STEPS[event.key]
    if (step) {
      event.preventDefault()
      if (carried) {
        const next = carryStep(layout, at, step)
        if (next) apply(next)
        return
      }
      setSpot(focusStep(layout, at, step))
      refocus.current = true
      return
    }
    switch (event.key) {
      case ' ': {
        event.preventDefault()
        if (carried) {
          drop()
          return
        }
        const name = nameOf(slotOf(layout, at))
        setCarried({ before: layout, from: at })
        setMessage(t`${name}: picked up`)
        return
      }
      case 'Enter':
        event.preventDefault()
        if (carried) drop()
        else setMenu(at)
        return
      case 'Delete':
      case 'Backspace':
        event.preventDefault()
        hide(at)
    }
  }

  const handleDragStart = (event: React.PointerEvent, from: BoardSpot) => {
    if (event.button !== 0) return
    let to: BoardSpot | null = null
    trackPointerDrag(event, {
      onMove: ({ clientX: x, clientY: y }) => {
        const rowElement = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-board-row]')
        const row = rowElement?.dataset.boardRow as BoardRow | undefined
        to = null
        if (rowElement && row) {
          const boxes = [...rowElement.querySelectorAll<HTMLElement>('[data-board-chip]')]
            .filter((_, index) => row !== from.row || index !== from.index)
            .map((chip) => chip.getBoundingClientRect())
          const target = { row, index: isLine(row) ? dropIndex(boxes, x, y) : 0 }
          if (moveTo(layout, from, target)) to = target
        }
        setDrag({ from, x, y, to })
      },
      onDrop: () => {
        setDrag(null)
        const next = to ? moveTo(layout, from, to) : null
        if (next) apply(next)
      },
      onCancel: () => setDrag(null)
    })
  }

  const handleChipFocus = (at: BoardSpot) => {
    if (carried && !sameSpot(current, at)) drop()
    setSpot(at)
  }

  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    // A carried item is dropped where it is when the focus leaves the board, not when a move re-made its chip.
    if (!carried || refocus.current || event.currentTarget.contains(event.relatedTarget)) return
    if (event.relatedTarget !== null) drop()
  }

  const draggedSlot = drag ? slotOf(layout, drag.from) : undefined
  return (
    <div ref={boardRef} className='flex flex-col gap-1.5' onBlur={handleBlur}>
      {BOARD_ROWS.map((row) => {
        const slots = slotsOf(layout, row)
        const rowLabel = translate(BOARD_ROW_LABELS[row])
        const isTarget = drag?.to?.row === row
        let seen = -1
        return (
          <div key={row} className='flex items-stretch gap-2'>
            <span className='w-24 shrink-0 pt-2.5 label'>{rowLabel}</span>
            <div
              role='group'
              aria-label={rowLabel}
              data-board-row={row}
              className={cn(
                'flex min-h-10 min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-[3px] border border-line p-1.5',
                !isLine(row) && 'border-dashed bg-transparent',
                isTarget && 'border-line2 bg-raise/40'
              )}
            >
              {slots.map((slot, index) => {
                const at = { row, index }
                const isDragged = drag !== null && sameSpot(drag.from, at)
                if (!isDragged) seen += 1
                return (
                  <BoardChip
                    key={
                      slot === 'space'
                        ? `space-${slots.slice(0, index).filter((other) => other === 'space').length}`
                        : slot
                    }
                    slot={slot}
                    spot={at}
                    layout={layout}
                    isFocusStop={sameSpot(current, at)}
                    isCarried={carried !== null && sameSpot(current, at)}
                    isDragged={isDragged}
                    hasMark={isTarget && isLine(row) && !isDragged && drag?.to?.index === seen}
                    isMenuOpen={sameSpot(menu, at)}
                    onFocus={() => handleChipFocus(at)}
                    onKeyDown={(event) => handleKeyDown(event, at)}
                    onPointerDown={(event) => handleDragStart(event, at)}
                    onMenu={(open) => setMenu(open ? at : null)}
                    onMenuClosed={() => chipAt(current)?.focus()}
                    onMove={apply}
                    onHide={() => hide(at)}
                    onForm={onChange}
                  />
                )
              })}
              {isTarget && isLine(row) && drag?.to?.index === slots.length - (drag.from.row === row ? 1 : 0) ? (
                <span aria-hidden className='h-6 w-0.5 bg-signal' />
              ) : null}
              {slots.length === 0 && !isTarget ? (
                <span className='px-1 text-[12px] text-muted-foreground'>
                  {isLine(row) ? <Trans>Empty, so rows leave it out</Trans> : <Trans>Nothing is hidden</Trans>}
                </span>
              ) : null}
            </div>
            {isLine(row) ? (
              <button
                type='button'
                aria-label={t`Add space to ${rowLabel}`}
                disabled={!canAddSpace(layout)}
                onClick={() => onChange(addSpace(layout, row))}
                className='flex h-10 w-20 shrink-0 items-center justify-center gap-1 rounded-[3px] text-[12px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5'
              >
                <PlusIcon />
                <Trans>Space</Trans>
              </button>
            ) : (
              <span className='w-20 shrink-0' />
            )}
          </div>
        )
      })}
      <p id={HINT_ID} className='pl-26 text-[12px] text-muted-foreground'>
        <Trans>
          Drag an item, or press Space to pick it up, the arrow keys to move it and Space to drop it. Enter opens its
          menu.
        </Trans>
      </p>
      <p aria-live='assertive' className='sr-only'>
        {message}
      </p>
      {drag && draggedSlot
        ? // The dialog is transformed, which would make a fixed element inside it follow the dialog and not the pointer.
          createPortal(
            <span
              aria-hidden
              className='pointer-events-none fixed z-60 flex h-7 items-center rounded-[3px] border border-line2 bg-popover px-2 text-[12.5px] text-foreground'
              style={{ left: drag.x + 8, top: drag.y + 8 }}
            >
              {nameOf(draggedSlot)}
            </span>,
            document.body
          )
        : null}
    </div>
  )
}

type BoardChipProps = {
  slot: RowSlot
  spot: BoardSpot
  layout: RowLayout
  isFocusStop: boolean
  isCarried: boolean
  isDragged: boolean
  hasMark: boolean
  isMenuOpen: boolean
  onFocus: () => void
  onKeyDown: (event: React.KeyboardEvent) => void
  onPointerDown: (event: React.PointerEvent) => void
  onMenu: (open: boolean) => void
  onMenuClosed: () => void
  onMove: (next: BoardMove) => void
  onHide: () => void
  onForm: (layout: RowLayout) => void
}

const BoardChip = ({
  slot,
  spot,
  layout,
  isFocusStop,
  isCarried,
  isDragged,
  hasMark,
  isMenuOpen,
  onFocus,
  onKeyDown,
  onPointerDown,
  onMenu,
  onMenuClosed,
  onMove,
  onHide,
  onForm
}: BoardChipProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const { label, icon: Icon } = ROW_ITEM_LABELS[slot]
  const name = translate(label)
  return (
    <span
      data-board-chip
      className={cn(
        'relative flex h-7 max-w-full items-center rounded-[3px] border border-line bg-raise/60 text-[12.5px] text-fg2',
        slot === 'space' && 'border-dashed bg-transparent text-muted-foreground',
        spot.row === 'hidden' && 'bg-transparent text-muted-foreground',
        isCarried && 'border-signal text-foreground',
        isDragged && 'opacity-40',
        hasMark && 'before:absolute before:-inset-y-px before:-left-1 before:w-0.5 before:bg-signal'
      )}
    >
      <button
        type='button'
        data-board-index={spot.index}
        aria-describedby={HINT_ID}
        aria-pressed={isCarried}
        tabIndex={isFocusStop ? 0 : -1}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        className='flex h-full min-w-0 cursor-grab touch-none items-center gap-1.5 rounded-[3px] pr-1 pl-1 outline-none focus-visible:ring-1 focus-visible:ring-ring'
      >
        <GripVerticalIcon aria-hidden className='size-3 shrink-0 text-muted-foreground' />
        <Icon aria-hidden className='size-3.5 shrink-0' />
        <span className='truncate'>{name}</span>
      </button>
      <DropdownMenu open={isMenuOpen} onOpenChange={onMenu}>
        <DropdownMenuTrigger asChild>
          <button
            type='button'
            tabIndex={-1}
            aria-label={t`Options of ${name}`}
            className='flex h-full w-5 shrink-0 items-center justify-center rounded-[3px] text-muted-foreground outline-none hover:text-foreground [&_svg]:size-3'
          >
            <ChevronDownIcon />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align='end'
          className='min-w-48'
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            onMenuClosed()
          }}
        >
          {hasForms(slot) ? <FormItems item={slot} layout={layout} onForm={onForm} /> : null}
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              <Trans>Move to</Trans>
            </DropdownMenuLabel>
            {BOARD_ROWS.filter(isLine).map((line) => (
              <DropdownMenuItem
                key={line}
                disabled={line === spot.row}
                onSelect={() => {
                  const next = moveTo(layout, spot, { row: line, index: layout[line].length })
                  if (next) onMove(next)
                }}
              >
                {translate(BOARD_ROW_LABELS[line])}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          {slot === 'title' || spot.row === 'hidden' ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onHide}>
                {slot === 'space' ? <Trash2Icon /> : <EyeOffIcon />}
                {slot === 'space' ? <Trans>Remove</Trans> : <Trans>Hide</Trans>}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

type FormItemsProps = { item: FormItem; layout: RowLayout; onForm: (layout: RowLayout) => void }

const FormItems = ({ item, layout, onForm }: FormItemsProps) => {
  const translate = useTranslate()

  return (
    <>
      <DropdownMenuRadioGroup value={layout.forms[item]} onValueChange={(form) => onForm(setForm(layout, item, form))}>
        {Object.entries(ROW_FORM_LABELS[item]).map(([form, label]) => (
          <DropdownMenuRadioItem key={form} value={form}>
            {translate(label)}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
    </>
  )
}
