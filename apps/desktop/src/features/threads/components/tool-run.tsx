import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { Plural, Trans } from '@lingui/react/macro'
import { memo } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { brandColor, brandIcon } from '@mood-code/protocol/tools'
import type { BrandSlug, ToolAction } from '@mood-code/protocol/tools'
import { StatusRing } from '@/components/status-ring'
import { ToolDetailPaths } from '@/features/response-links/components/path-link'
import { isDarkTheme, useSettings } from '@/features/settings/store'
import type { ThinkingItem, ToolItem } from '@/features/workspace/types'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { CheckIcon, ChevronRightIcon } from 'lucide-react'
import { THINK_TAG, TOOL_TAGS } from '../constants'
import { useRevealAt, useRevealable } from '../reveal'
import { callInfo, formatTimer, liveSummary, rowLabel } from '../tool-runs'
import type { RunItem } from '../tool-runs'
import { useNow } from '../utils'
import { ToolCallContent } from './tool-call-content'

const PATH_ACTIONS: ReadonlySet<ToolAction> = new Set(['read', 'list', 'edit', 'write', 'delete', 'move'])

const TAG = 'label w-14 shrink-0 leading-5'

const BrandLogo = ({ slug, className }: { slug: BrandSlug; className: string }) => {
  const isDark = useSettings((state) => isDarkTheme(state.theme))

  const { title, path } = brandIcon(slug)
  return (
    <svg
      viewBox='0 0 24 24'
      role='img'
      aria-label={title}
      className={className}
      fill={brandColor(slug, isDark) ?? 'currentColor'}
    >
      <path d={path} />
    </svg>
  )
}

const toggleOnKey = (event: KeyboardEvent, toggle: () => void) => {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  toggle()
}

type RowProps = { isOpen: boolean; onToggle: () => void; children: ReactNode; className?: string; findId?: string }

// A div, not a button: the paths inside are links of their own.
const Row = ({ isOpen, onToggle, children, className, findId }: RowProps) => (
  <div
    data-find-id={findId}
    role='button'
    tabIndex={0}
    aria-expanded={isOpen}
    onClick={onToggle}
    onKeyDown={(event) => toggleOnKey(event, onToggle)}
    className={cn(
      '-mx-1 flex min-w-0 cursor-default items-center gap-2 rounded px-1 font-mono text-[12px] leading-5 text-fg2 focus-ring hover:bg-raise',
      className
    )}
  >
    {children}
  </div>
)

const RunningTimer = ({ startedAt }: { startedAt: number | undefined }) => {
  const now = useNow(startedAt !== undefined)

  return (
    <span className='flex shrink-0 items-center gap-1 text-signal tabular-nums'>
      <StatusRing state='working' className='size-3' />
      {startedAt === undefined ? null : formatTimer(now - startedAt)}
    </span>
  )
}

const ToolStatus = ({ item }: { item: ToolItem }) => {
  useLingui()

  if (item.output === null) return <RunningTimer startedAt={item.startedAt} />
  if (item.isError) {
    return (
      <span className='shrink-0 text-bad'>
        <Trans>failed</Trans>
      </span>
    )
  }
  return <CheckIcon aria-label={t`Done`} className='size-3.5 shrink-0 text-ok' />
}

export const ThoughtRow = memo(({ item }: { item: ThinkingItem }) => {
  const translate = useTranslate()
  const revealAt = useRevealAt([item.id])

  const [isOpen, setOpen] = useRevealable(false, true, revealAt)

  return (
    <Row findId={item.id} isOpen={isOpen} onToggle={() => setOpen(!isOpen)} className='items-start'>
      <span className={TAG}>{translate(THINK_TAG)}</span>
      <span
        className={cn(
          'min-w-0 flex-1 font-sans text-[13px] leading-5 whitespace-pre-wrap text-muted-foreground italic select-text',
          !isOpen && 'line-clamp-2'
        )}
      >
        {item.text.trim()}
      </span>
    </Row>
  )
})

ThoughtRow.displayName = 'ThoughtRow'

export const ToolCallRow = memo(({ item }: { item: ToolItem }) => {
  const translate = useTranslate()
  const revealAt = useRevealAt([item.id], 'output')
  const isWhole = useRevealAt([item.id], 'text') !== null

  const [isOpen, setOpen] = useRevealable(false, true, revealAt)

  const call = callInfo(item)
  const label = rowLabel(call)
  const brand = call.server?.brand
  return (
    <div data-find-id={item.id} className='flex flex-col rounded'>
      <Row isOpen={isOpen} onToggle={() => setOpen(!isOpen)} className={isWhole ? 'items-start' : undefined}>
        <span className={TAG}>{translate(TOOL_TAGS[call.action])}</span>
        {brand ? <BrandLogo slug={brand} className='size-3 shrink-0' /> : null}
        {label ? <span className='max-w-1/2 shrink-0 truncate'>{label}</span> : null}
        {call.target ? (
          <span
            className={cn(
              'min-w-0',
              isWhole ? 'wrap-anywhere whitespace-pre-wrap' : 'truncate',
              label ? 'text-muted-foreground' : 'text-foreground'
            )}
          >
            {isWhole && !call.target.includes(item.detail) ? (
              item.detail
            ) : PATH_ACTIONS.has(call.action) ? (
              <ToolDetailPaths detail={item.detail} />
            ) : (
              call.target
            )}
          </span>
        ) : null}
        <span className='flex-1' />
        {item.added !== undefined && item.removed !== undefined ? (
          <span className='shrink-0 tabular-nums'>
            {item.added > 0 ? <span className='text-git-added'>+{item.added}</span> : null}
            {item.added > 0 && item.removed > 0 ? ' ' : null}
            {item.removed > 0 ? <span className='text-git-deleted'>−{item.removed}</span> : null}
          </span>
        ) : null}
        <ToolStatus item={item} />
      </Row>
      {isOpen ? <ToolCallContent item={item} call={call} isWhole={revealAt !== null} /> : null}
    </div>
  )
})

ToolCallRow.displayName = 'ToolCallRow'

const isTool = (item: RunItem): item is ToolItem => item.kind === 'tool'

const RunRows = ({ items }: { items: Array<RunItem> }) =>
  items.map((item) =>
    item.kind === 'tool' ? <ToolCallRow key={item.id} item={item} /> : <ThoughtRow key={item.id} item={item} />
  )

// `isFlat` drops the run's own summary line, for runs already inside a turn's work fold.
type ToolRunProps = { items: Array<RunItem>; isFlat?: boolean }

export const ToolRun = memo(({ items, isFlat = false }: ToolRunProps) => {
  useLingui()
  const revealAt = useRevealAt(items.map((item) => item.id))

  const [toggled, setToggled] = useRevealable<boolean | null>(null, true, revealAt)

  const tools = items.filter(isTool)
  if (isFlat || tools.length <= 1) return <RunRows items={items} />

  const isRunning = tools.some((item) => item.output === null)
  const failed = tools.filter((item) => item.isError).length
  // A running run shows its rows as they come; once it ends it folds unless the user chose otherwise.
  const isOpen = toggled ?? isRunning
  return (
    <div className='flex flex-col gap-1.5'>
      <button
        type='button'
        aria-expanded={isOpen}
        onClick={() => setToggled(!isOpen)}
        className='flex max-w-full min-w-0 items-center gap-1.5 self-start rounded text-left font-mono text-[12px] text-muted-foreground focus-ring hover:text-foreground'
      >
        <ChevronRightIcon className={cn('size-3 shrink-0 transition-transform', isOpen && 'rotate-90')} />
        <span className='truncate'>{liveSummary(tools)}</span>
        {failed > 0 ? (
          <span className='shrink-0 text-bad'>
            · <Plural value={failed} one='# failed' other='# failed' />
          </span>
        ) : null}
      </button>
      {isOpen ? (
        <div className='ml-1.5 flex flex-col gap-1 border-l border-line pl-3'>
          <RunRows items={items} />
        </div>
      ) : null}
    </div>
  )
})

ToolRun.displayName = 'ToolRun'
