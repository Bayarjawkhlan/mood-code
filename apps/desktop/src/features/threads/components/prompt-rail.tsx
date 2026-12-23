import { useLingui } from '@lingui/react/macro'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, RefObject } from 'react'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ChatItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { SearchIcon } from 'lucide-react'
import {
  PROMPT_RAIL_MIN_PROMPTS,
  PROMPT_RAIL_SPACING_PX,
  PROMPT_RAIL_WIDE_GUTTER_PX,
  RAIL_CARD_LEAVE_MS,
  RAIL_NEIGHBOURS
} from '../constants'
import { useThreadFind } from '../store'
import type { RailView } from '../types'
import {
  laneGutter,
  markdownPlainText,
  promptElements,
  promptRailItems,
  railIndexAt,
  railMarkCount,
  railMarkIndex,
  railTopPercent,
  railView,
  scrollToPrompt,
  useClaimPointer
} from '../utils'

const EMPTY_VIEW: RailView = { lit: [], current: null }

const sameView = (a: RailView, b: RailView) =>
  a.current === b.current && a.lit.length === b.lit.length && a.lit.every((lit, index) => lit === b.lit[index])

// Fisheye widths as fractions of the 24px strip, by distance from the hovered mark.
const FISHEYE = ['scale-x-100', 'scale-x-[0.667]', 'scale-x-[0.417]']

type PromptRailProps = {
  chatId: string
  items: Array<ChatItem>
  scrollRef: RefObject<HTMLDivElement | null>
  onJump: () => void
}

export const PromptRail = ({ chatId, items, scrollRef, onJump }: PromptRailProps) => {
  const { t } = useLingui()
  const isListOpen = useThreadFind((state) => chatId in state.panels)
  const openList = useThreadFind((state) => state.open)

  const wrapperRef = useRef<HTMLDivElement>(null)
  const railRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const leaveTimer = useRef(0)
  useClaimPointer(wrapperRef)
  const [view, setView] = useState<RailView>(EMPTY_VIEW)
  const [gutter, setGutter] = useState(0)
  const [railHeight, setRailHeight] = useState(0)
  const [active, setActive] = useState<number | null>(null)
  const [cardTop, setCardTop] = useState(0)

  const railItems = promptRailItems(items)
  const ids = railItems.map((item) => item.id).join('\n')
  const isShown = railItems.length >= PROMPT_RAIL_MIN_PROMPTS

  useEffect(() => {
    const scroller = scrollRef.current
    const lane = scroller?.firstElementChild
    if (!isShown || !scroller || !(lane instanceof HTMLElement)) return
    const promptIds = ids.split('\n')
    let frame = 0
    const measure = () => {
      frame = 0
      const box = scroller.getBoundingClientRect()
      const elements = promptElements(scroller)
      let previous = -scroller.scrollTop
      const tops = promptIds.map((id) => {
        const element = elements.get(id)
        previous = element ? element.getBoundingClientRect().top - box.top : previous
        return previous
      })
      const next = railView(tops, scroller.scrollHeight - scroller.scrollTop, box.height)
      setView((current) => (sameView(current, next) ? current : next))
      setGutter(laneGutter(scroller))
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure)
    }
    measure()
    scroller.addEventListener('scroll', schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(scroller)
    observer.observe(lane)
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', schedule)
      observer.disconnect()
    }
  }, [scrollRef, ids, isShown])

  useEffect(() => {
    const rail = railRef.current
    if (!rail) return
    setRailHeight(rail.getBoundingClientRect().height)
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRailHeight(entry.contentRect.height)
    })
    observer.observe(rail)
    return () => observer.disconnect()
  }, [isShown])

  const jumpTo = (index: number) => {
    const scroller = scrollRef.current
    const item = railItems[index]
    const element = scroller && item ? promptElements(scroller).get(item.id) : undefined
    if (!scroller || !element) return
    onJump()
    scrollToPrompt(scroller, element)
  }

  const show = (index: number | null) => {
    clearTimeout(leaveTimer.current)
    setActive(index)
  }

  // The pointer crosses a gap on its way from the marks to the card.
  const handleLeave = () => {
    clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => setActive(null), RAIL_CARD_LEAVE_MS)
  }

  const indexAt = (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return railIndexAt(railItems.length, box.top, box.height, event.clientY)
  }

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    // A keyboard click reports no pointer position; the keydown handler already jumped.
    if (event.detail === 0) return
    jumpTo(indexAt(event))
    // The chat scrolls under a still pointer, so no mouseleave may follow; the next move brings the preview back.
    show(null)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = railItems.length - 1
    const moves: Record<string, () => number> = {
      ArrowDown: () => Math.min(last, (active ?? view.current ?? -1) + 1),
      ArrowUp: () => Math.max(0, (active ?? view.current ?? 1) - 1),
      Home: () => 0,
      End: () => last
    }
    const move = moves[event.key]
    if (move) {
      event.preventDefault()
      setActive(move())
    } else if ((event.key === 'Enter' || event.key === ' ') && active !== null) {
      event.preventDefault()
      jumpTo(active)
    } else if (event.key === 'Escape' && active !== null) {
      event.preventDefault()
      event.stopPropagation()
      setActive(null)
    }
  }

  // Beside its mark, but never past the edges of the chat.
  useLayoutEffect(() => {
    const card = cardRef.current
    const chat = wrapperRef.current?.clientHeight ?? 0
    if (!card || active === null) return
    const mark = (chat - railHeight) / 2 + (railTopPercent(active, railItems.length) / 100) * railHeight
    setCardTop(Math.max(8, Math.min(chat - card.offsetHeight - 8, mark - card.offsetHeight / 2)))
  }, [active, railHeight, railItems.length])

  useEffect(() => () => clearTimeout(leaveTimer.current), [])

  if (!isShown) return null

  const count = railItems.length
  const isWide = gutter >= PROMPT_RAIL_WIDE_GUTTER_PX
  const markCount = railMarkCount(count, railHeight)
  const marks = Array.from({ length: markCount }, () => ({ lit: false, current: false, id: null as string | null }))
  railItems.forEach((item, index) => {
    const mark = marks[railMarkIndex(index, count, markCount)]
    if (!mark) return
    mark.id ??= item.id
    mark.lit ||= view.lit[index] === true
    mark.current ||= view.current === index
  })
  const shownActive = active !== null && active < count ? active : null
  const activeMark = shownActive === null ? null : railMarkIndex(shownActive, count, markCount)
  const jumpTarget = railItems[shownActive ?? view.current ?? 0]?.prompt ?? ''
  const from = shownActive === null ? 0 : Math.max(0, shownActive - RAIL_NEIGHBOURS)
  const neighbours = shownActive === null ? [] : railItems.slice(from, shownActive + RAIL_NEIGHBOURS + 1)
  const above = from
  const below = count - from - neighbours.length
  const fade = cn(
    'opacity-0 transition-opacity duration-150 group-hover/chat:opacity-100 focus-visible:opacity-100',
    isListOpen && 'opacity-100'
  )
  const railTop = `calc(50% - ${railHeight / 2}px)`
  return (
    <div ref={wrapperRef} className='pointer-events-none absolute inset-y-0 left-0 z-20 w-0 select-none'>
      <div
        className={cn('pointer-events-auto absolute -translate-y-full pb-7', fade, 'focus-within:opacity-100')}
        style={{ left: isWide ? 10 : 1, top: railTop }}
      >
        <IconTooltip label={t`Filter your messages`} command='thread.myMessages' side='right'>
          <button
            type='button'
            aria-label={t`Filter your messages`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => openList(chatId, 'messages')}
            className='icon-action focus-ring'
          >
            <SearchIcon />
          </button>
        </IconTooltip>
      </div>
      {above > 0 ? (
        <span
          aria-hidden
          className='absolute -translate-y-full pb-2 font-mono text-[10px] leading-4 text-muted-foreground tabular-nums'
          style={{ left: isWide ? 12 : 3, top: railTop }}
        >
          {above}
        </span>
      ) : null}
      <button
        ref={railRef}
        type='button'
        aria-label={t`Jump to prompt: ${jumpTarget}`}
        className={cn(
          "pointer-events-auto absolute top-1/2 -translate-y-1/2 cursor-pointer rounded-sm before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none",
          fade
        )}
        style={{
          left: isWide ? 12 : 2,
          width: isWide ? 32 : 12,
          height: `min(${(count - 1) * PROMPT_RAIL_SPACING_PX}px, calc(100% - 7rem))`
        }}
        onMouseMove={(event) => show(indexAt(event))}
        onMouseLeave={handleLeave}
        onMouseDown={(event) => event.preventDefault()}
        onClick={handleClick}
        onFocus={() => setActive((current) => current ?? view.current ?? 0)}
        onBlur={() => show(null)}
        onKeyDown={handleKeyDown}
        onWheel={(event) => scrollRef.current?.scrollBy({ top: event.deltaY })}
      >
        {marks.map((mark, index) => {
          const distance = activeMark === null ? null : Math.abs(index - activeMark)
          return (
            <span
              key={mark.id ?? index}
              aria-hidden
              className={cn(
                'absolute left-0 h-0.5 w-6 origin-left -translate-y-1/2 transition-[scale,background-color] duration-150',
                mark.current ? 'bg-foreground' : mark.lit ? 'bg-foreground/45' : 'bg-muted-foreground/35',
                distance === null
                  ? mark.current
                    ? 'scale-x-50'
                    : 'scale-x-[0.333]'
                  : (FISHEYE[distance] ?? 'scale-x-[0.333]')
              )}
              style={{ top: `${railTopPercent(index, markCount)}%` }}
            />
          )
        })}
      </button>
      {below > 0 && shownActive !== null ? (
        <span
          aria-hidden
          className='absolute pt-2 font-mono text-[10px] leading-4 text-muted-foreground tabular-nums'
          style={{ left: isWide ? 12 : 3, top: `calc(50% + ${railHeight / 2}px)` }}
        >
          {below}
        </span>
      ) : null}
      {shownActive !== null && !isListOpen ? (
        <div
          ref={cardRef}
          onMouseEnter={() => clearTimeout(leaveTimer.current)}
          onMouseLeave={handleLeave}
          onWheel={(event) => scrollRef.current?.scrollBy({ top: event.deltaY })}
          className='pointer-events-auto absolute flex flex-col rounded-lg bg-popover py-1 text-popover-foreground shadow-md ring-1 ring-line2'
          style={{
            left: isWide ? 48 : 30,
            top: cardTop,
            width: 'min(22rem, calc(100cqw - 3rem))'
          }}
        >
          {neighbours.map((item, offset) => {
            const index = from + offset
            const isActive = index === shownActive
            const reply = isActive && item.reply ? markdownPlainText(item.reply) : ''
            return (
              <button
                key={item.id}
                type='button'
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  jumpTo(index)
                  show(null)
                }}
                className={cn(
                  'flex w-full min-w-0 flex-col px-3 text-left text-[13px] leading-5 hover:bg-raise',
                  isActive ? 'py-1.5' : 'py-1 text-muted-foreground hover:text-foreground'
                )}
              >
                <span
                  className={cn('max-w-full wrap-anywhere', isActive ? 'line-clamp-2 font-medium' : 'line-clamp-1')}
                >
                  {item.prompt}
                </span>
                {reply ? (
                  <span className='mt-0.5 line-clamp-2 text-[12px] leading-4 text-muted-foreground'>{reply}</span>
                ) : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
