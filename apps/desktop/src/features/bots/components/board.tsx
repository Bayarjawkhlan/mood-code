import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import type { FormEvent, PointerEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { useWorkspace } from '@/features/workspace/store'
import { trackPointerDrag } from '@/lib/drop-zones'
import { useTranslate } from '@/lib/i18n'
import type { Bot } from '@/lib/ipc'
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from 'lucide-react'
import { BOARD_COLUMNS, DONE_ITEMS_SHOWN, ITEMS_OPEN_MAX, ITEM_TITLE_MAX_CHARS } from '../constants'
import { addItem, itemColumn, moveItem } from '../items'
import { useBots } from '../store'
import type { BoardColumn, BoardItem } from '../types'
import { showChatOfThread } from '../utils'
import { BoardRow } from './board-row'

type DropMark = { id: string; side: 'before' | 'after' }

export const Board = ({ bot, now }: { bot: Bot; now: number }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()

  const all = useBots((state) => state.items)
  const threads = useWorkspace((state) => state.threads)
  // A worker's request moves its item to Needs you.
  useApprovals((state) => state.byThread)
  useQuestions((state) => state.byThread)

  const [openId, setOpenId] = useState<string | null>(null)
  const [mark, setMark] = useState<DropMark | null>(null)
  const [isDoneOpen, setIsDoneOpen] = useState(false)
  const justDragged = useRef(false)

  const items = all.filter((item) => item.botId === bot.id)
  const byColumn = new Map<BoardColumn, Array<BoardItem>>(BOARD_COLUMNS.map((column) => [column.id, []]))
  for (const item of items) byColumn.get(itemColumn(threads, item))?.push(item)
  const done = [...(byColumn.get('done') ?? [])].sort((a, b) => b.updatedAt - a.updatedAt)

  const handleOpenThread = (threadId: string) => {
    if (showChatOfThread(threadId) === null) void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const handleToggle = (itemId: string) => {
    if (!justDragged.current) setOpenId(openId === itemId ? null : itemId)
  }

  // Items keep their order inside their group; the group follows from the work itself.
  const handleDragStart = (item: BoardItem, siblings: ReadonlyArray<BoardItem>) => (event: PointerEvent) => {
    if (event.button !== 0) return
    let target: DropMark | null = null
    trackPointerDrag(event, {
      onMove: ({ clientX, clientY }) => {
        const row = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-item-id]')
        const overId = row?.dataset.itemId
        if (!row || !overId || overId === item.id || !siblings.some((sibling) => sibling.id === overId)) target = null
        else {
          const box = row.getBoundingClientRect()
          target = { id: overId, side: clientY < box.top + box.height / 2 ? 'before' : 'after' }
        }
        setMark(target)
      },
      onDrop: () => {
        setMark(null)
        justDragged.current = true
        setTimeout(() => {
          justDragged.current = false
        })
        const drop = target
        if (!drop) return
        const at = siblings.findIndex((sibling) => sibling.id === drop.id)
        moveItem(bot.id, item.id, drop.side === 'before' ? drop.id : (siblings[at + 1]?.id ?? null))
      },
      onCancel: () => setMark(null)
    })
  }

  const rowsOf = (list: ReadonlyArray<BoardItem>, column: BoardColumn, canMove: boolean) =>
    list.map((item, index) => (
      <BoardRow
        key={item.id}
        bot={bot}
        item={item}
        column={column}
        now={now}
        isOpen={openId === item.id}
        mark={mark?.id === item.id ? mark.side : null}
        above={canMove ? (list[index - 1]?.id ?? null) : null}
        below={canMove && index < list.length - 1 ? { beforeId: list[index + 2]?.id ?? null } : null}
        onToggle={() => handleToggle(item.id)}
        onPointerDown={canMove ? handleDragStart(item, list) : undefined}
        onOpenThread={handleOpenThread}
      />
    ))

  const name = bot.name
  const shownDone = isDoneOpen ? done : []
  return (
    <section aria-label={t`Board`} className='flex flex-col gap-4'>
      <NewItem botId={bot.id} />
      {items.length === 0 ? (
        <p className='text-[13px] text-muted-foreground'>
          <Trans>
            The board is empty. {name} puts longer work here by itself, and you can add what it should not forget.
          </Trans>
        </p>
      ) : null}
      {BOARD_COLUMNS.map((column) => {
        const list = byColumn.get(column.id) ?? []
        if (column.id === 'done' || list.length === 0) return null
        return (
          <div key={column.id} className='flex flex-col'>
            <h3 className='pb-1.5 label'>
              {translate(column.label)}{' '}
              <span className={column.id === 'needsYou' ? 'text-warn' : undefined}>{list.length}</span>
            </h3>
            <ul className='flex flex-col border-t border-line'>{rowsOf(list, column.id, true)}</ul>
          </div>
        )
      })}
      {done.length > 0 ? (
        <div className='flex flex-col'>
          <button
            type='button'
            aria-expanded={isDoneOpen}
            onClick={() => setIsDoneOpen(!isDoneOpen)}
            className='flex w-fit items-center gap-1.5 rounded-[3px] pb-1.5 label focus-ring'
          >
            {isDoneOpen ? <ChevronDownIcon className='size-3' /> : <ChevronRightIcon className='size-3' />}
            <Trans>Done</Trans> {done.length}
          </button>
          {isDoneOpen ? (
            <ul className='flex flex-col border-t border-line'>{rowsOf(shownDone, 'done', false)}</ul>
          ) : (
            <p className='truncate text-[12px] text-muted-foreground'>
              {done
                .slice(0, DONE_ITEMS_SHOWN)
                .map((item) => item.title)
                .join(' · ')}
            </p>
          )}
        </div>
      ) : null}
    </section>
  )
}

const NewItem = ({ botId }: { botId: string }) => {
  const { t } = useLingui()

  const [title, setTitle] = useState('')

  const clean = title.replace(/\s+/g, ' ').trim()

  const handleAdd = (event: FormEvent) => {
    event.preventDefault()
    if (clean === '') return
    if (addItem({ botId, title: clean, by: 'owner' })) setTitle('')
    else toast.error(t`The board has ${ITEMS_OPEN_MAX} open items. Close some first.`)
  }

  return (
    <div className='flex flex-col gap-2'>
      <h2 className='label'>
        <Trans>Board</Trans>
      </h2>
      <form onSubmit={handleAdd} className='flex items-center gap-1.5'>
        <Input
          aria-label={t`New item`}
          value={title}
          maxLength={ITEM_TITLE_MAX_CHARS}
          autoComplete='off'
          placeholder={t`Add an item, such as: review the release notes`}
          onChange={(event) => setTitle(event.target.value)}
          className='h-8 md:text-[13px]'
        />
        <Button type='submit' size='sm' variant='secondary' disabled={clean === ''}>
          <PlusIcon data-icon='inline-start' />
          <Trans>Add</Trans>
        </Button>
      </form>
    </div>
  )
}
