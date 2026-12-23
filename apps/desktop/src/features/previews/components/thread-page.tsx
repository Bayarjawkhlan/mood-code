import { Trans, useLingui } from '@lingui/react/macro'
import { use, useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { flushSync } from 'react-dom'
import { Button } from '@/components/ui/button'
import { baseName, relativeTo } from '@/features/files/paths'
import { useSettings } from '@/features/settings/store'
import { useUserPlugins } from '@/features/user-plugins/store'
import { ipc } from '@/lib/ipc'
import type { PreviewInfo } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowUpRightIcon, ChevronRightIcon } from 'lucide-react'
import { KeepPlaceContext, scrollerOf } from '../keep-place'
import { isPersonActive } from '../page-focus'
import { emptyReason } from '../page-message'
import type { PageMessage, PageReport } from '../page-message'
import { collapse, cutHeight, expand, pageBox, startSize, waitBefore, withReport } from '../page-size'
import type { PageSize } from '../page-size'
import { usePages } from '../store'
import type { PreviewRef } from '../types'
import { exportPreviewFile, openPreviewFile } from '../utils'
import { PageFrame } from './page-frame'

const LOAD_WITHIN = '100% 0px'
const KEEP_WITHIN = '300% 0px'
// A page that is only scrolled past is not worth loading.
const LOAD_AFTER_MS = 150
const SILENT_MS = 6_000
const LINK_PAUSE_MS = 2_000
// A page nobody is using that gets shorter again and again only shakes the thread.
const MAX_SHRINKS = 2

// Pages far away are unloaded and a thread can be opened again, so the last height outlives the frame.
const knownHeights = new Map<string, number>()

// A page that got shorter can end above the view, and the thread has to notice that it left the bottom.
const showTop = (figure: HTMLElement) => {
  const scroller = scrollerOf(figure)
  if (!scroller) return
  const above = scroller.getBoundingClientRect().top - figure.getBoundingClientRect().top
  if (above > 0) scroller.scrollTop -= above
  scroller.dispatchEvent(new Event('scroll'))
}

type ThreadPageProps = { root: string; preview: PreviewRef; holderRef: RefObject<HTMLElement | null> }

export const ThreadPage = ({ root, preview, holderRef }: ThreadPageProps) => {
  const { t } = useLingui()
  const { path, version } = preview
  const keepPlace = use(KeepPlaceContext)
  const [info, setInfo] = useState<PreviewInfo | null>(null)
  const fold = usePages((state) => state.folds[path])
  const setFolded = usePages((state) => state.setFolded)
  const isLine = useSettings((state) => state.htmlPages) === 'line'

  useEffect(() => {
    let isCurrent = true
    const show = (read: PreviewInfo | null) => {
      const holder = holderRef.current
      if (!isCurrent || !holder) return
      keepPlace(holder, () => flushSync(() => setInfo(read)))
    }
    ipc.previewRead(root, path).then(show, () => show(null))
    return () => {
      isCurrent = false
    }
  }, [root, path, version, keepPlace, holderRef])

  if (info === null) return null

  const isFolded = fold ?? isLine
  const title = info.title ?? baseName(path)
  return (
    <ThreadPageBody
      key={info.modifiedMs}
      path={path}
      version={info.modifiedMs}
      title={title}
      isFolded={isFolded}
      line={
        <figcaption className='flex h-7 min-w-0 items-center gap-2 text-[12px] text-muted-foreground'>
          <button
            type='button'
            aria-expanded={!isFolded}
            aria-label={isFolded ? t`Show ${title}` : t`Fold ${title}`}
            onClick={() => setFolded(path, !isFolded)}
            className='flex min-w-0 flex-1 items-center gap-1.5 self-stretch overflow-hidden rounded text-left focus-ring hover:text-foreground'
          >
            <ChevronRightIcon className={cn('size-3 shrink-0 transition-transform', !isFolded && 'rotate-90')} />
            <span className='shrink-0'>
              <Trans>Page by the agent</Trans>
            </span>
            <span className='min-w-12 truncate font-medium text-foreground'>{title}</span>
            <span className='min-w-0 shrink-[3] truncate font-mono text-[11.5px]'>{relativeTo(root, path)}</span>
          </button>
          <Button type='button' variant='ghost' size='xs' onClick={() => setFolded(path, !isFolded)}>
            {isFolded ? <Trans>Show</Trans> : <Trans>Fold</Trans>}
          </Button>
          <Button type='button' variant='ghost' size='xs' onClick={() => void exportPreviewFile(root, path)}>
            <Trans>Export</Trans>
          </Button>
          <Button
            type='button'
            variant='ghost'
            size='xs'
            onClick={() => void openPreviewFile(root, path, 'html', null)}
          >
            <Trans>Open</Trans>
            <ArrowUpRightIcon data-icon='inline-end' />
          </Button>
        </figcaption>
      }
    />
  )
}

type ThreadPageBodyProps = {
  path: string
  version: number
  title: string
  isFolded: boolean
  line: ReactNode
}

const ThreadPageBody = ({ path, version, title, isFolded, line }: ThreadPageBodyProps) => {
  const figureRef = useRef<HTMLElement>(null)
  const { cut, isNear } = usePlacement(figureRef)
  const isOpen = !isFolded && isNear && cut !== null
  const page = usePageState(path, cut ?? 0, figureRef, isOpen, title)

  const reason = isFolded ? null : emptyReason(page.report)
  const { frame, box, isTaller, canScroll } = pageBox(page.size, cut ?? cutHeight(0))
  return (
    <figure ref={figureRef} tabIndex={-1} className='flex min-w-0 flex-col outline-none'>
      {line}
      {reason === null ? null : (
        <p className='pl-[18px] text-[12px] text-muted-foreground'>
          {reason === 'blocked' ? (
            <Trans>Shows nothing: it needs files or a network it cannot reach here.</Trans>
          ) : (
            <Trans>Shows nothing: the page is empty.</Trans>
          )}
        </p>
      )}
      {isFolded ? null : (
        <div
          className={cn('overflow-hidden', reason === null && 'border-y border-line')}
          style={{ height: reason === null ? box : 0 }}
        >
          {isOpen ? (
            <PageFrame
              path={path}
              version={version}
              title={title}
              height={frame}
              canScroll={canScroll}
              isVisible={page.report !== null}
              onMessage={page.handleMessage}
            />
          ) : null}
        </div>
      )}
      {!isFolded && reason === null && isTaller ? (
        <Button type='button' variant='ghost' size='xs' className='self-start' onClick={page.handleToggle}>
          {page.size.isExpanded ? <Trans>Show less</Trans> : <Trans>Show all</Trans>}
        </Button>
      ) : null}
    </figure>
  )
}

const usePlacement = (figureRef: RefObject<HTMLElement | null>) => {
  const keepPlace = use(KeepPlaceContext)
  const [cut, setCut] = useState<number | null>(null)
  const [isNear, setNear] = useState(false)

  useEffect(() => {
    const figure = figureRef.current
    const scroller = figure ? scrollerOf(figure) : null
    if (!figure) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const near = new IntersectionObserver(
      (entries) => {
        clearTimeout(timer)
        if (entries.at(-1)?.isIntersecting) timer = setTimeout(() => setNear(true), LOAD_AFTER_MS)
      },
      { root: scroller, rootMargin: LOAD_WITHIN }
    )
    const far = new IntersectionObserver(
      (entries) => {
        // Nothing is taken away under the person's hands.
        if (entries.at(-1)?.isIntersecting === false && !figure.contains(document.activeElement)) setNear(false)
      },
      { root: scroller, rootMargin: KEEP_WITHIN }
    )
    near.observe(figure)
    far.observe(figure)
    const sizes = new ResizeObserver(() => {
      const next = cutHeight(scroller?.clientHeight ?? window.innerHeight)
      keepPlace(figure, () => flushSync(() => setCut(next)))
    })
    sizes.observe(scroller ?? document.documentElement)
    return () => {
      clearTimeout(timer)
      near.disconnect()
      far.disconnect()
      sizes.disconnect()
    }
  }, [figureRef, keepPlace])

  return { cut, isNear }
}

const usePageState = (
  path: string,
  cut: number,
  figureRef: RefObject<HTMLElement | null>,
  isOpen: boolean,
  title: string
) => {
  const keepPlace = use(KeepPlaceContext)
  const [size, setSize] = useState(() => startSize(knownHeights.get(path) ?? null))
  const [report, setReport] = useState<PageReport | null>(null)
  const latest = useRef<PageReport | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const changes = useRef<Array<number>>([])
  const lastReadAt = useRef(Number.NEGATIVE_INFINITY)
  const shrinks = useRef(0)
  const lastLinkAt = useRef(Number.NEGATIVE_INFINITY)

  const apply = (next: PageReport) => {
    const figure = figureRef.current
    if (!figure) return
    lastReadAt.current = performance.now()
    const resized = withReport(size, next, cut)
    const shown = (at: PageSize, by: PageReport | null) => (emptyReason(by) === null ? pageBox(at, cut).box : 0)
    const [before, after] = [shown(size, report), shown(resized, next)]
    if (after < before && report !== null && !figure.contains(document.activeElement)) {
      if (shrinks.current >= MAX_SHRINKS) return
      shrinks.current += 1
    }
    if (after !== before) changes.current.push(lastReadAt.current)
    if (resized.content !== null) knownHeights.set(path, resized.content)
    keepPlace(figure, () =>
      flushSync(() => {
        setSize(resized)
        setReport(next)
      })
    )
  }
  const applyRef = useRef(apply)
  useEffect(() => {
    applyRef.current = apply
  })

  const applySoon = () => {
    if (timer.current !== undefined) return
    const wait = waitBefore(changes.current, lastReadAt.current, performance.now())
    if (wait === null) return
    timer.current = setTimeout(() => {
      timer.current = undefined
      if (latest.current) applyRef.current(latest.current)
    }, wait)
  }

  useEffect(() => {
    if (!isOpen) return
    changes.current = []
    shrinks.current = 0
    const silent = setTimeout(() => {
      if (latest.current === null)
        applyRef.current({ height: cut, view: cut, isDrawn: true, isBlocked: false, isLoaded: true })
    }, SILENT_MS)
    return () => {
      clearTimeout(silent)
      clearTimeout(timer.current)
      timer.current = undefined
      latest.current = null
      setReport(null)
      setSize((old) => startSize(old.content))
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a new cut must not start the page over
  }, [isOpen])

  const handleMessage = (message: PageMessage) => {
    const figure = figureRef.current
    if (message.type === 'report') {
      latest.current = message.report
      applySoon()
    } else if (message.type === 'leave') {
      // Onto the page's own line, never onto a button: the next key would press it.
      if (figure?.contains(document.activeElement)) figure.focus({ preventScroll: true })
    } else {
      const now = performance.now()
      const isPressed = figure?.contains(document.activeElement) === true && isPersonActive()
      if (!isPressed || now - lastLinkAt.current < LINK_PAUSE_MS) return
      lastLinkAt.current = now
      useUserPlugins.getState().askForLink({ pluginName: title, url: message.url, host: message.host })
    }
  }

  const handleToggle = () => {
    changes.current = []
    flushSync(() => setSize(size.isExpanded ? collapse(size) : expand(size)))
    if (figureRef.current) showTop(figureRef.current)
  }

  return { size, report, handleMessage, handleToggle }
}
