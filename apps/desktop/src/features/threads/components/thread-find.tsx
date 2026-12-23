import { useLingui as useLinguiContext } from '@lingui/react'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import { Segmented } from '@/components/segmented'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/features/settings/store'
import type { ChatItem, SubThread } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from 'lucide-react'
import {
  FIND_MARKS_AFTER_CLOSE_MS,
  FIND_MATCH_ROW_PX,
  FIND_MESSAGE_ROW_PX,
  FIND_PANEL_MAX_PX,
  FIND_PANEL_SHARE,
  FIND_SCOPES,
  PROMPT_RAIL_WIDE_GUTTER_PX
} from '../constants'
import {
  escapeStep,
  filterMessages,
  findInThread,
  focusAfterClose,
  matchLine,
  matchedLine,
  pickedIndex,
  queryWords,
  replyPreview,
  rowWindow,
  shownItemIds,
  shownPrompt,
  threadMessages
} from '../find'
import { jumpToTarget, removeRoomAbove } from '../find-marks'
import { useThreadFind } from '../store'
import type { FindMatch, FindScope, FindTarget, ThreadMessage } from '../types'
import { laneGutter, promptLabel, readPromptId, useClaimPointer, useThreadField } from '../utils'
import { MarkedText, SenderTag, usePlaceLabel } from './find-parts'

type ThreadFindProps = {
  chatId: string
  threadId: string
  items: Array<ChatItem>
  subThreads: ReadonlyArray<SubThread>
  scrollRef: RefObject<HTMLDivElement | null>
  hasRail: boolean
  // Runs before the thread scrolls to a match.
  onJump?: () => void
}

export const ThreadFind = (props: ThreadFindProps) => {
  const { chatId, scrollRef } = props
  const panel = useThreadFind((state) => state.panels[chatId])
  const target = useThreadFind((state) => (state.target?.chatId === chatId ? state.target : null))
  const leave = useThreadFind((state) => state.leave)

  const panelRef = useRef<HTMLDivElement>(null)
  const endJump = useRef<(() => void) | null>(null)

  const isOpen = panel !== undefined

  useEffect(() => {
    const scroller = scrollRef.current
    if (!target || !scroller) return
    const end = jumpToTarget({
      scroller,
      target,
      coveredTop: () => {
        const covering = panelRef.current?.getBoundingClientRect()
        return covering ? covering.bottom - scroller.getBoundingClientRect().top : 0
      }
    })
    endJump.current = end
    return end
  }, [target, scrollRef])

  // A jump that closed the list leaves the marks up for a while, or the person would lose the place at once.
  useEffect(() => {
    if (isOpen || !target) return
    const timer = setTimeout(() => endJump.current?.(), FIND_MARKS_AFTER_CLOSE_MS)
    return () => clearTimeout(timer)
  }, [isOpen, target])

  useEffect(() => () => leave(chatId), [leave, chatId])

  if (!panel) return null
  return (
    <FindPanel
      {...props}
      panelRef={panelRef}
      scope={panel.scope}
      asked={panel.asked}
      onClearMarks={() => endJump.current?.()}
    />
  )
}

type FindPanelProps = ThreadFindProps & {
  panelRef: RefObject<HTMLDivElement | null>
  scope: FindScope
  asked: number
  onClearMarks: () => void
}

type Entry = { id: string; index: number; rank: number } & (
  | { kind: 'message'; message: ThreadMessage }
  | { kind: 'match'; match: FindMatch }
)

const PAGE_ROWS = 8
const LIST_PADDING_PX = 4

const FindPanel = ({
  chatId,
  threadId,
  items,
  subThreads,
  scrollRef,
  hasRail,
  onJump,
  panelRef,
  scope,
  asked,
  onClearMarks
}: FindPanelProps) => {
  const { t } = useLingui()
  const { i18n } = useLinguiContext()
  const toolCalls = useSettings((state) => state.toolCalls)
  const schedule = useThreadField(threadId, 'schedule')
  const bot = useThreadField(threadId, 'bot')
  const isOnlyMine = useThreadFind((state) => state.isOnlyMine)
  const setOnlyMine = useThreadFind((state) => state.setOnlyMine)
  const open = useThreadFind((state) => state.open)
  const close = useThreadFind((state) => state.close)
  const jump = useThreadFind((state) => state.jump)
  const baseId = useId()
  useClaimPointer(panelRef)

  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const pickedRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const [query, setQuery] = useState('')
  const [pickedId, setPickedId] = useState<string | null>(null)
  // Undefined until the chat was measured, so nothing is picked before the place being read is known.
  const [readId, setReadId] = useState<string | null | undefined>(undefined)
  const [gutter, setGutter] = useState(0)
  const [view, setView] = useState({ top: 0, height: 0 })
  const [pickedHeight, setPickedHeight] = useState(FIND_MESSAGE_ROW_PX)

  const wanted = useDeferredValue(query)
  const words = useMemo(() => queryWords(wanted), [wanted])
  const messages = useMemo(() => threadMessages(items, { schedule, bot }), [items, schedule, bot])
  const places = useMemo(() => new Map(items.map((item, index) => [item.id, index])), [items])
  const found = useMemo(
    () =>
      scope === 'messages'
        ? null
        : findInThread({ items, subThreads, shown: shownItemIds(items, toolCalls), query: wanted }),
    [scope, items, subThreads, toolCalls, wanted]
  )
  const entries = useMemo<Array<Entry>>(
    () =>
      found
        ? found.matches.map((match) => ({ kind: 'match', id: match.id, index: match.index, rank: match.rank, match }))
        : filterMessages(messages, wanted, isOnlyMine).map((message) => ({
            kind: 'message',
            id: message.item.id,
            index: places.get(message.item.id) ?? 0,
            rank: 0,
            message
          })),
    [found, messages, places, wanted, isOnlyMine]
  )

  const picked = readId === undefined ? -1 : pickedIndex(entries, pickedId, places.get(readId ?? '') ?? 0)
  const pickedEntry = entries[picked]
  // Held by id, so a list that grows under a running turn keeps what was picked.
  if (pickedEntry && pickedEntry.id !== pickedId) setPickedId(pickedEntry.id)

  const rowHeight = scope === 'messages' ? FIND_MESSAGE_ROW_PX : FIND_MATCH_ROW_PX
  const rows = rowWindow(
    entries.length,
    rowHeight,
    { index: picked, height: scope === 'messages' ? pickedHeight : rowHeight },
    view.top,
    view.height
  )

  useLayoutEffect(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement && !panelRef.current?.contains(active)) openerRef.current = active
    inputRef.current?.focus({ preventScroll: true })
    inputRef.current?.select()
  }, [asked, panelRef])

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    setReadId(readPromptId(scroller))
    setGutter(laneGutter(scroller))
    return () => removeRoomAbove(scroller)
  }, [scrollRef])

  useEffect(() => {
    const scroller = scrollRef.current
    const list = listRef.current
    if (!scroller || !list) return
    const observer = new ResizeObserver(() => {
      setGutter(laneGutter(scroller))
      setView((current) => ({ ...current, height: list.clientHeight }))
    })
    observer.observe(scroller)
    observer.observe(list)
    return () => observer.disconnect()
  }, [scrollRef])

  useLayoutEffect(() => {
    const height = pickedRef.current?.offsetHeight
    if (scope === 'messages' && height) setPickedHeight(height)
  }, [scope, picked, entries, gutter, words, view])

  // Keeps the picked row in view as it moves; the first time it goes to the middle.
  const lastPicked = useRef<string | null>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || !pickedEntry) return
    const top = rows.topOf(picked)
    const bottom = top + (scope === 'messages' ? pickedHeight : rowHeight) + 2 * LIST_PADDING_PX
    const isFirst = lastPicked.current === null
    lastPicked.current = pickedEntry.id
    if (isFirst) list.scrollTop = (top + bottom - list.clientHeight) / 2
    else if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
    // Only a move of the pick scrolls the list, not the person's own scrolling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedEntry?.id, picked, pickedHeight, scope])

  const handleQuery = (next: string) => {
    setQuery(next)
    if (scrollRef.current) setReadId(readPromptId(scrollRef.current))
  }

  const handleClose = () => {
    close(chatId)
    const composer = panelRef.current
      ?.closest('[data-shortcut-context]')
      ?.querySelector<HTMLElement>('[data-composer-input]')
    focusAfterClose(openerRef.current, document.body, composer ?? null)?.focus({ preventScroll: true })
  }

  const targetOf = (entry: Entry): Omit<FindTarget, 'at'> => {
    if (entry.kind === 'message') {
      const text = shownPrompt(entry.message.item)
      const [first] = queryWords(query)
      const line = first === undefined ? '' : (matchedLine(text, first) ?? '')
      return { chatId, itemId: entry.id, rowId: entry.id, part: 'text', query, line }
    }
    const { itemId, rowId, part } = entry.match
    return { chatId, itemId, rowId, part, query, line: matchLine(entry.match) }
  }

  const handleJump = (entry: Entry | undefined, isClosing: boolean) => {
    if (!entry) return
    setPickedId(entry.id)
    onJump?.()
    if (isClosing) handleClose()
    jump(targetOf(entry))
  }

  const handleMove = (step: number) => {
    const next = entries[Math.max(0, Math.min(entries.length - 1, picked + step))]
    if (next) setPickedId(next.id)
    return next
  }

  const handleFieldKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    const steps: Record<string, number> = {
      ArrowDown: 1,
      ArrowUp: -1,
      PageDown: PAGE_ROWS,
      PageUp: -PAGE_ROWS
    }
    const step = steps[event.key]
    if (step !== undefined && !event.metaKey && !event.altKey) {
      event.preventDefault()
      handleMove(step)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      handleJump(pickedEntry, event.metaKey)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    if (escapeStep(query) === 'clear') {
      handleQuery('')
      inputRef.current?.focus()
      return
    }
    onClearMarks()
    handleClose()
  }

  const optionId = (id: string) => `${baseId}-${id}`
  const isMessages = scope === 'messages'
  const label = isMessages ? t`Filter your messages` : t`Find in this thread`
  const count = i18n.number(entries.length)
  const hasOthers = messages.some((message) => !message.isMine)
  const isRowShown = picked >= rows.from && picked < rows.to
  return (
    <div
      ref={panelRef}
      role='search'
      aria-label={label}
      onKeyDown={handleKeyDown}
      style={{
        left: hasRail ? (gutter >= PROMPT_RAIL_WIDE_GUTTER_PX ? 48 : 30) : 8,
        maxHeight: `min(${FIND_PANEL_MAX_PX}px, ${FIND_PANEL_SHARE * 100}%)`
      }}
      className='absolute top-2 z-30 flex w-[min(24rem,calc(100cqw-3.5rem))] flex-col overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-line2 @max-[26rem]:inset-x-0! @max-[26rem]:top-0 @max-[26rem]:w-full @max-[26rem]:rounded-none'
    >
      <div className='flex shrink-0 flex-col gap-2 border-b border-line p-2'>
        <div className='flex items-center gap-1'>
          <InputGroup className='flex-1'>
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              ref={inputRef}
              role='combobox'
              aria-expanded
              aria-controls={`${baseId}-list`}
              aria-activedescendant={pickedEntry && isRowShown ? optionId(pickedEntry.id) : undefined}
              aria-autocomplete='list'
              aria-label={label}
              placeholder={label}
              value={query}
              spellCheck={false}
              autoComplete='off'
              onChange={(event) => handleQuery(event.target.value)}
              onKeyDown={handleFieldKeyDown}
            />
            {isMessages || words.length > 0 ? (
              <span aria-hidden className='shrink-0 pr-2 font-mono text-[11px] text-muted-foreground tabular-nums'>
                {entries.length === 0 ? '0' : `${picked + 1}/${entries.length}${found?.isCut ? '+' : ''}`}
              </span>
            ) : null}
          </InputGroup>
          <div className='flex shrink-0 items-center gap-0.5'>
            <button
              type='button'
              aria-label={t`Previous`}
              disabled={picked <= 0}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => handleJump(handleMove(-1), false)}
              className='icon-action focus-ring disabled:pointer-events-none disabled:opacity-40'
            >
              <ChevronUpIcon />
            </button>
            <button
              type='button'
              aria-label={t`Next`}
              disabled={picked === -1 || picked === entries.length - 1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => handleJump(handleMove(1), false)}
              className='icon-action focus-ring disabled:pointer-events-none disabled:opacity-40'
            >
              <ChevronDownIcon />
            </button>
            <button
              type='button'
              aria-label={t`Close`}
              onClick={() => {
                onClearMarks()
                handleClose()
              }}
              className='icon-action focus-ring'
            >
              <XIcon />
            </button>
          </div>
        </div>
        <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-2'>
          <Segmented
            value={scope}
            options={FIND_SCOPES}
            label={t`Where to look`}
            onChange={(next) => open(chatId, next)}
          />
          {isMessages && hasOthers ? (
            <label className='flex items-center gap-1.5 text-[12px] text-fg2'>
              <Switch size='sm' checked={isOnlyMine} onCheckedChange={setOnlyMine} />
              <Trans>Only mine</Trans>
            </label>
          ) : null}
        </div>
      </div>
      <span role='status' className='sr-only'>
        {isMessages || words.length > 0 ? (
          <Plural value={entries.length} one={`${count} result`} other={`${count} results`} />
        ) : null}
      </span>
      <div
        ref={listRef}
        id={`${baseId}-list`}
        role='listbox'
        aria-label={isMessages ? t`Your messages` : t`Matches`}
        onScroll={(event) => {
          const { scrollTop, clientHeight } = event.currentTarget
          setView({ top: scrollTop, height: clientHeight })
        }}
        className='min-h-0 flex-1 overflow-y-auto overscroll-contain'
      >
        {entries.length === 0 ? (
          <p className='px-3 py-3 text-[12.5px] text-muted-foreground'>
            <EmptyText scope={scope} hasQuery={words.length > 0} hasMessages={messages.length > 0} />
          </p>
        ) : (
          <div className='relative' style={{ height: rows.height, marginBlock: LIST_PADDING_PX }}>
            {entries.slice(rows.from, rows.to).map((entry, offset) => {
              const index = rows.from + offset
              const isPicked = index === picked
              return (
                <div
                  key={entry.id}
                  ref={isPicked ? pickedRef : undefined}
                  id={optionId(entry.id)}
                  role='option'
                  aria-selected={isPicked}
                  aria-setsize={entries.length}
                  aria-posinset={index + 1}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleJump(entry, true)}
                  style={{ top: rows.topOf(index), ...(isMessages && isPicked ? {} : { height: rowHeight }) }}
                  className={cn('absolute inset-x-0 cursor-default px-3', isPicked ? 'bg-raise' : 'hover:bg-raise/60')}
                >
                  {entry.kind === 'message' ? (
                    <MessageRow message={entry.message} words={words} isPicked={isPicked} />
                  ) : (
                    <MatchRow
                      match={entry.match}
                      words={words}
                      sender={
                        entry.match.place.kind === 'message'
                          ? (messages.find((message) => message.item.id === entry.match.itemId)?.sender ?? null)
                          : null
                      }
                    />
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

type EmptyTextProps = { scope: FindScope; hasQuery: boolean; hasMessages: boolean }

const EmptyText = ({ scope, hasQuery, hasMessages }: EmptyTextProps) => {
  if (scope === 'everything')
    return hasQuery ? (
      <Trans>Nothing in this thread has these words.</Trans>
    ) : (
      <Trans>Type to find words in messages, replies, tool calls, questions and file names.</Trans>
    )
  return hasMessages && hasQuery ? <Trans>No message has these words.</Trans> : <Trans>No messages yet.</Trans>
}

type MessageRowProps = { message: ThreadMessage; words: ReadonlyArray<string>; isPicked: boolean }

const MessageRow = ({ message, words, isPicked }: MessageRowProps) => {
  const { item, sender } = message
  const text = shownPrompt(item).trim() || promptLabel(item)
  const reply = isPicked ? replyPreview(message.reply) : ''
  return (
    <div className={cn('flex min-w-0 gap-2', isPicked ? 'items-start py-1.5' : 'h-full items-center')}>
      <div className='min-w-0 flex-1'>
        <div
          className={cn(
            'text-[13px] leading-5 wrap-anywhere',
            isPicked ? 'line-clamp-2 font-medium' : 'line-clamp-1 text-fg2'
          )}
        >
          <MarkedText text={text} words={words} />
        </div>
        {reply ? <div className='mt-0.5 line-clamp-2 text-[12px] leading-4 text-muted-foreground'>{reply}</div> : null}
      </div>
      {sender ? <SenderTag sender={sender} /> : null}
    </div>
  )
}

type MatchRowProps = { match: FindMatch; words: ReadonlyArray<string>; sender: ThreadMessage['sender'] }

const MatchRow = ({ match, words, sender }: MatchRowProps) => {
  const placeLabel = usePlaceLabel()

  return (
    <div className='flex h-full min-w-0 flex-col justify-center'>
      <div className='flex min-w-0 items-center gap-2 text-[11px] leading-4 text-muted-foreground'>
        <span className='truncate'>
          <MarkedText text={placeLabel(match)} words={match.place.kind === 'tool' ? words : []} />
        </span>
        {sender ? <SenderTag sender={sender} /> : null}
        {match.isHidden ? (
          <span className='ml-auto shrink-0 text-warn'>
            <Trans>Hidden in the thread</Trans>
          </span>
        ) : null}
      </div>
      <div className={cn('truncate text-[12.5px] leading-5', match.place.kind === 'tool' && 'font-mono text-[12px]')}>
        <MarkedText text={matchLine(match)} words={words} />
      </div>
    </div>
  )
}
