import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, RefObject } from 'react'
import type { ChatItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import {
  PROMPT_FLASH_MS,
  PROMPT_RAIL_MIN_PROMPTS,
  PROMPT_RAIL_SPACING_PX,
  PROMPT_RAIL_TARGET_OFFSET_PX,
  PROMPT_RAIL_WIDE_GUTTER_PX
} from '../constants'
import type { RailView } from '../types'
import {
  markdownPlainText,
  promptRailItems,
  railIndexAt,
  railMarkCount,
  railMarkIndex,
  railTopPercent,
  railView
} from '../utils'

const EMPTY_VIEW: RailView = { lit: [], current: null }

const sameView = (a: RailView, b: RailView) =>
  a.current === b.current && a.lit.length === b.lit.length && a.lit.every((lit, index) => lit === b.lit[index])

// Fisheye widths as fractions of the 24px strip, by distance from the hovered mark.
const FISHEYE = ['scale-x-100', 'scale-x-[0.667]', 'scale-x-[0.417]']

const promptElements = (scroller: HTMLElement) => {
  const elements = new Map<string, HTMLElement>()
  for (const element of scroller.querySelectorAll<HTMLElement>('[data-prompt-id]')) {
    if (element.dataset.promptId) elements.set(element.dataset.promptId, element)
  }
  return elements
}

type PromptRailProps = { items: Array<ChatItem>; scrollRef: RefObject<HTMLDivElement | null>; onJump: () => void }

export const PromptRail = ({ items, scrollRef, onJump }: PromptRailProps) => {
  const { t } = useLingui()

  const railRef = useRef<HTMLButtonElement>(null)
  const flashRef = useRef<{ element: HTMLElement; timer: number } | null>(null)
  const [view, setView] = useState<RailView>(EMPTY_VIEW)
  const [gutter, setGutter] = useState(0)
  const [railHeight, setRailHeight] = useState(0)
  const [active, setActive] = useState<number | null>(null)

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
      const padding = Number.parseFloat(getComputedStyle(lane).paddingLeft) || 0
      setGutter(Math.round(lane.getBoundingClientRect().left - box.left + padding))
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
    // The panels library resizes on any unprevented pointerdown near a separator, which covers a split's left edge.
    const claim = (event: PointerEvent) => {
      if (event.target instanceof Node && rail.contains(event.target)) event.preventDefault()
    }
    window.addEventListener('pointerdown', claim, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('pointerdown', claim, true)
    }
  }, [isShown])

  useEffect(
    () => () => {
      const flash = flashRef.current
      if (!flash) return
      clearTimeout(flash.timer)
      delete flash.element.dataset.flash
    },
    []
  )

  const jumpTo = (index: number) => {
    const scroller = scrollRef.current
    const item = railItems[index]
    const element = scroller && item ? promptElements(scroller).get(item.id) : undefined
    if (!scroller || !element) return
    onJump()
    const top =
      element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop -
      PROMPT_RAIL_TARGET_OFFSET_PX
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    scroller.scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' })
    const previous = flashRef.current
    if (previous) {
      clearTimeout(previous.timer)
      delete previous.element.dataset.flash
    }
    element.dataset.flash = 'true'
    const timer = window.setTimeout(() => delete element.dataset.flash, PROMPT_FLASH_MS)
    flashRef.current = { element, timer }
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
    setActive(null)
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
  const preview = shownActive === null ? null : railItems[shownActive]
  const reply = preview?.reply ? markdownPlainText(preview.reply) : ''
  const jumpTarget = preview?.prompt ?? railItems[view.current ?? 0]?.prompt ?? ''
  return (
    <div className='pointer-events-none absolute inset-y-0 left-0 z-20 w-0 select-none'>
      <button
        ref={railRef}
        type='button'
        aria-label={t`Jump to prompt: ${jumpTarget}`}
        className="pointer-events-auto absolute top-1/2 -translate-y-1/2 cursor-pointer rounded-sm opacity-0 transition-opacity duration-150 group-hover/chat:opacity-100 before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        style={{
          left: isWide ? 12 : 2,
          width: isWide ? 32 : 12,
          height: `min(${(count - 1) * PROMPT_RAIL_SPACING_PX}px, calc(100% - 4rem))`
        }}
        onMouseMove={(event) => setActive(indexAt(event))}
        onMouseLeave={() => setActive(null)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={handleClick}
        onFocus={() => setActive((current) => current ?? view.current ?? 0)}
        onBlur={() => setActive(null)}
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
      {preview ? (
        <div
          className='absolute -translate-y-1/2'
          style={{
            left: isWide ? 44 : 30,
            top: `calc(50% + (${railTopPercent(shownActive ?? 0, count) / 100} - 0.5) * ${railHeight}px)`,
            width: 'min(20rem, calc(100cqw - 3rem))'
          }}
        >
          <div className='rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl shadow-black/25'>
            <div className='truncate text-sm font-medium'>{preview.prompt}</div>
            {reply ? <div className='mt-1 line-clamp-3 text-sm text-muted-foreground'>{reply}</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
