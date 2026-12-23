import { t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, PointerEvent, Ref } from 'react'
import { toast } from 'sonner'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { latestPullRequest } from '@/features/pull-requests/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { CONTEXT_PARTS, DROPDOWN_PARTS } from '@/features/sidebar/components/menu-parts'
import type { MenuParts } from '@/features/sidebar/components/menu-parts'
import { threadRingState } from '@/features/sidebar/utils'
import { isRunAsking } from '@/features/threads/asking'
import { useWorkspace } from '@/features/workspace/store'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { Bot } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  CircleDashedIcon,
  CornerDownRightIcon,
  EllipsisIcon,
  PencilIcon,
  RotateCcwIcon,
  Trash2Icon
} from 'lucide-react'
import { isStale, safeLink } from '../board'
import { askerName } from '../caps'
import {
  BOARD_COLUMNS,
  COMMENT_MAX_CHARS,
  ITEM_NOTE_MAX_CHARS,
  ITEM_TITLE_MAX_CHARS,
  LINK_MAX_CHARS
} from '../constants'
import { commentOn, deleteItem, handToBot, moveItem, patchItem } from '../items'
import type { BoardColumn, BoardItem } from '../types'

type BoardRowProps = {
  bot: Bot
  item: BoardItem
  column: BoardColumn
  now: number
  isOpen: boolean
  mark: 'before' | 'after' | null
  above: string | null
  below: { beforeId: string | null } | null
  onToggle: () => void
  onPointerDown?: (event: PointerEvent) => void
  onOpenThread: (threadId: string) => void
}

export const BoardRow = ({
  bot,
  item,
  column,
  now,
  isOpen,
  mark,
  above,
  below,
  onToggle,
  onPointerDown,
  onOpenThread
}: BoardRowProps) => {
  const { t } = useLingui()
  const worker = useWorkspace((state) => state.threads.find((thread) => thread.id === item.threadId) ?? null)
  const threads = useWorkspace((state) => state.threads)
  useDateFormat()

  const [isEditing, setIsEditing] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const isEditPicked = useRef(false)

  // An open menu holds the focus and gives it back to its button when it closes, so the title gets it only then.
  const handleMenuClosed = (event: Event) => {
    if (!isEditPicked.current) return
    isEditPicked.current = false
    event.preventDefault()
    titleRef.current?.focus()
  }

  const handleEditDone = () => {
    setIsEditing(false)
    toggleRef.current?.focus()
  }

  const name = bot.name
  const menu = {
    bot,
    item,
    column,
    above,
    below,
    onEdit: () => {
      isEditPicked.current = true
      setIsEditing(true)
      if (!isOpen) onToggle()
    }
  }

  const { title, link, threadId } = item
  const pullRequest = worker ? latestPullRequest(worker) : null
  const stale = isStale(item, column, now)
  return (
    <li
      data-item-id={item.id}
      className={cn(
        'relative border-b border-line',
        mark === 'before' && 'before:absolute before:inset-x-0 before:-top-px before:h-0.5 before:bg-signal',
        mark === 'after' && 'after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-signal'
      )}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className='group/item relative flex min-h-10 items-center gap-2.5 px-1 text-[13px] hover:bg-raise/50 has-data-[state=open]:bg-raise/50 data-[state=open]:bg-raise/50'>
            <button
              ref={toggleRef}
              type='button'
              aria-expanded={isOpen}
              aria-label={title}
              onClick={onToggle}
              onPointerDown={onPointerDown}
              className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring'
            />
            {worker ? (
              <StatusRing
                state={threadRingState(worker, isRunAsking(threads, worker.id))}
                className='pointer-events-none size-3.5 shrink-0'
              />
            ) : item.state === 'done' ? (
              <CheckIcon aria-hidden className='pointer-events-none size-3.5 shrink-0 text-ok' />
            ) : (
              <CircleDashedIcon aria-hidden className='pointer-events-none size-3.5 shrink-0 text-muted-foreground' />
            )}
            <span
              className={cn(
                'pointer-events-none min-w-0 flex-1 truncate',
                item.state === 'done' && 'text-muted-foreground'
              )}
            >
              {title}
            </span>
            {stale ? (
              <span
                title={t`Nobody touched it for 5 days`}
                className='pointer-events-none shrink-0 rounded-[3px] border border-line2 px-1 font-mono text-[10.5px] text-warn'
              >
                <Trans>stale</Trans>
              </span>
            ) : null}
            {item.request === null ? null : (
              <span className='pointer-events-none max-w-32 shrink-0 truncate text-[12px] text-muted-foreground'>
                {askerName(item.request)}
              </span>
            )}
            {pullRequest ? (
              <button
                type='button'
                onClick={() => void openUrl(pullRequest.url)}
                className='relative shrink-0 font-mono text-[11.5px] text-signal hover:underline'
              >
                #{pullRequest.number}
              </button>
            ) : null}
            <span className='pointer-events-none w-20 shrink-0 text-right font-mono text-[11.5px] whitespace-nowrap text-muted-foreground tabular-nums group-focus-within/item:hidden group-hover/item:hidden'>
              {timeAgo(item.updatedAt, now)}
            </span>
            <span className='relative hidden w-20 shrink-0 justify-end group-focus-within/item:flex group-hover/item:flex has-[[aria-expanded=true]]:flex'>
              <DropdownMenu>
                <IconTooltip label={t`Item options`}>
                  <DropdownMenuTrigger asChild>
                    <button type='button' aria-label={t`${title} options`} className='icon-action'>
                      <EllipsisIcon />
                    </button>
                  </DropdownMenuTrigger>
                </IconTooltip>
                <DropdownMenuContent align='end' className='min-w-48' onCloseAutoFocus={handleMenuClosed}>
                  <ItemMenu parts={DROPDOWN_PARTS} {...menu} />
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className='min-w-48' onCloseAutoFocus={handleMenuClosed}>
          <ItemMenu parts={CONTEXT_PARTS} {...menu} />
        </ContextMenuContent>
      </ContextMenu>
      {isOpen ? (
        <div className='flex flex-col gap-3 pt-1 pr-1 pb-3.5 pl-7'>
          {isEditing ? (
            <EditItem titleRef={titleRef} item={item} onClose={handleEditDone} />
          ) : (
            <>
              {item.note === '' ? null : (
                <p className='text-[13px] wrap-anywhere whitespace-pre-wrap text-fg2'>{item.note}</p>
              )}
              {link === null ? null : (
                <button
                  type='button'
                  onClick={() => void openUrl(link)}
                  className='w-fit max-w-full truncate text-left font-mono text-[12px] text-signal hover:underline'
                >
                  {link}
                </button>
              )}
            </>
          )}
          {item.comments.length === 0 ? null : (
            <ul className='flex flex-col gap-1.5'>
              {item.comments.map((comment) => (
                <li key={comment.id} className='flex gap-2 text-[12.5px]'>
                  <span className='shrink-0 text-muted-foreground'>
                    {comment.by === 'owner' ? <Trans>You</Trans> : name} · {timeAgo(comment.at, now)}
                  </span>
                  <span className='min-w-0 wrap-anywhere whitespace-pre-wrap text-fg2'>{comment.text}</span>
                </li>
              ))}
            </ul>
          )}
          <Comment botId={bot.id} itemId={item.id} />
          <div className='flex flex-wrap items-center gap-1.5'>
            {item.state === 'done' || column === 'working' ? null : (
              <Button size='sm' variant='secondary' onClick={() => handOver(bot, item)}>
                <CornerDownRightIcon data-icon='inline-start' />
                <Trans>Hand to {name}</Trans>
              </Button>
            )}
            {worker && threadId !== null ? (
              <Button size='sm' variant='ghost' onClick={() => onOpenThread(threadId)}>
                {worker.bot?.role === 'chat' ? <Trans>Open the chat</Trans> : <Trans>Open the worker</Trans>}
              </Button>
            ) : null}
            {isEditing ? null : (
              <Button size='sm' variant='ghost' onClick={() => setIsEditing(true)}>
                <Trans>Edit</Trans>
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </li>
  )
}

const handOver = (bot: Bot, item: BoardItem) => {
  handToBot(bot, item)
  const name = bot.name
  toast.success(t`Sent to ${name}`, { description: item.title })
}

const remove = (item: BoardItem) => {
  const undo = deleteItem(item.botId, item.id)
  toast(t`Deleted from the board`, { description: item.title, action: { label: t`Undo`, onClick: undo } })
}

type ItemMenuProps = {
  parts: MenuParts
  bot: Bot
  item: BoardItem
  column: BoardColumn
  above: string | null
  below: { beforeId: string | null } | null
  onEdit: () => void
}

const ItemMenu = ({ parts: { Group, Item, Separator }, bot, item, column, above, below, onEdit }: ItemMenuProps) => {
  const translate = useTranslate()

  const name = bot.name
  const isDone = item.state === 'done'
  return (
    <>
      <Group>
        {isDone || column === 'working' ? null : (
          <Item onSelect={() => handOver(bot, item)}>
            <CornerDownRightIcon />
            <Trans>Hand to {name}</Trans>
          </Item>
        )}
        <Item onSelect={onEdit}>
          <PencilIcon />
          <Trans>Edit</Trans>
        </Item>
        <Item onSelect={() => patchItem(bot.id, item.id, { state: isDone ? 'planned' : 'done' })}>
          {isDone ? <RotateCcwIcon /> : <CheckIcon />}
          {isDone ? <Trans>Open again</Trans> : <Trans>Mark as done</Trans>}
        </Item>
      </Group>
      {isDone ? null : (
        <>
          <Separator />
          <Group>
            {BOARD_COLUMNS.filter((option) => option.id !== 'done' && option.id !== column).map((option) => {
              const label = translate(option.label)
              return (
                <Item key={option.id} onSelect={() => patchItem(bot.id, item.id, { state: option.id })}>
                  <Trans>Move to {label}</Trans>
                </Item>
              )
            })}
          </Group>
          <Separator />
          <Group>
            <Item disabled={above === null} onSelect={() => moveItem(bot.id, item.id, above)}>
              <ArrowUpIcon />
              <Trans>Move up</Trans>
            </Item>
            <Item disabled={below === null} onSelect={() => moveItem(bot.id, item.id, below?.beforeId ?? null)}>
              <ArrowDownIcon />
              <Trans>Move down</Trans>
            </Item>
          </Group>
        </>
      )}
      <Separator />
      <Group>
        <Item variant='destructive' onSelect={() => remove(item)}>
          <Trash2Icon />
          <Trans>Delete</Trans>
        </Item>
      </Group>
    </>
  )
}

type EditItemProps = { titleRef: Ref<HTMLInputElement>; item: BoardItem; onClose: () => void }

const EditItem = ({ titleRef, item, onClose }: EditItemProps) => {
  const { t } = useLingui()

  const [title, setTitle] = useState(item.title)
  const [note, setNote] = useState(item.note)
  const [link, setLink] = useState(item.link ?? '')

  const cleanTitle = title.replace(/\s+/g, ' ').trim()
  const isLinkBad = link.trim() !== '' && safeLink(link) === null

  const handleSave = (event: FormEvent) => {
    event.preventDefault()
    if (cleanTitle === '' || isLinkBad) return
    patchItem(item.botId, item.id, { title: cleanTitle, note: note.trim(), link: safeLink(link) })
    onClose()
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    // Escape that ends an input method's word belongs to the word.
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  return (
    <form onSubmit={handleSave} onKeyDown={handleKeyDown} className='flex flex-col gap-2'>
      <Input
        ref={titleRef}
        autoFocus
        aria-label={t`Title`}
        value={title}
        maxLength={ITEM_TITLE_MAX_CHARS}
        autoComplete='off'
        onChange={(event) => setTitle(event.target.value)}
        className='h-8 md:text-[13px]'
      />
      <Textarea
        aria-label={t`Note`}
        value={note}
        maxLength={ITEM_NOTE_MAX_CHARS}
        placeholder={t`What it needs to go on`}
        onChange={(event) => setNote(event.target.value)}
        className='min-h-20 md:text-[13px]'
      />
      <Input
        aria-label={t`Link`}
        value={link}
        maxLength={LINK_MAX_CHARS}
        placeholder='https://'
        autoComplete='off'
        spellCheck={false}
        aria-invalid={isLinkBad}
        onChange={(event) => setLink(event.target.value)}
        className='h-8 font-mono md:text-[12px]'
      />
      <div className='flex gap-1.5'>
        <Button type='submit' size='sm' disabled={cleanTitle === '' || isLinkBad}>
          <Trans>Save</Trans>
        </Button>
        <Button type='button' size='sm' variant='ghost' onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </form>
  )
}

const Comment = ({ botId, itemId }: { botId: string; itemId: string }) => {
  const { t } = useLingui()

  const [text, setText] = useState('')

  const handleAdd = (event: FormEvent) => {
    event.preventDefault()
    if (text.trim() === '') return
    commentOn(botId, itemId, 'owner', text)
    setText('')
  }

  return (
    <form onSubmit={handleAdd} className='flex items-center gap-1.5'>
      <Input
        aria-label={t`Comment`}
        value={text}
        maxLength={COMMENT_MAX_CHARS}
        autoComplete='off'
        placeholder={t`Add a comment; the bot reads it with its board`}
        onChange={(event) => setText(event.target.value)}
        className='h-7 md:text-[12.5px]'
      />
      <Button type='submit' size='sm' variant='ghost' disabled={text.trim() === ''}>
        <Trans>Add</Trans>
      </Button>
    </form>
  )
}
