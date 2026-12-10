import { useLingui } from '@lingui/react'
import { Plural, Trans } from '@lingui/react/macro'
import { memo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { brandColor, brandIcon, runIcons } from '@mood-code/protocol/tools'
import type { BrandSlug, ToolAction, ToolCallInfo } from '@mood-code/protocol/tools'
import { Spinner } from '@/components/ui/spinner'
import { ToolDetailPaths } from '@/features/response-links/components/path-link'
import { isDarkTheme, useSettings } from '@/features/settings/store'
import type { ThinkingItem, ToolItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import {
  BotIcon,
  BrainIcon,
  ChevronRightIcon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  ListTodoIcon,
  PencilIcon,
  PlugIcon,
  SearchIcon,
  SquareTerminalIcon,
  WrenchIcon
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { callInfo, liveText, rowVerb, runSentence } from '../tool-runs'
import type { RunItem } from '../tool-runs'
import { ToolCallContent } from './tool-call-content'

const ACTION_ICONS: Record<ToolAction, LucideIcon> = {
  run: SquareTerminalIcon,
  read: FileTextIcon,
  list: FolderOpenIcon,
  edit: PencilIcon,
  write: PencilIcon,
  delete: PencilIcon,
  move: PencilIcon,
  search: SearchIcon,
  fetch: GlobeIcon,
  webSearch: GlobeIcon,
  todo: ListTodoIcon,
  agent: BotIcon,
  mcp: PlugIcon,
  other: WrenchIcon
}

const PATH_ACTIONS: ReadonlySet<ToolAction> = new Set(['read', 'list', 'edit', 'write', 'delete', 'move'])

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

const ToolIcon = ({ call, className }: { call: ToolCallInfo; className: string }) => {
  const brand = call.server?.brand
  if (brand) return <BrandLogo slug={brand} className={className} />
  const Icon = ACTION_ICONS[call.action]
  return <Icon className={className} />
}

const toggleOnKey = (event: KeyboardEvent, toggle: () => void) => {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  toggle()
}

type RowProps = { isOpen: boolean; onToggle: () => void; children: ReactNode; className?: string }

// A div, not a button: the paths inside are links of their own.
const Row = ({ isOpen, onToggle, children, className }: RowProps) => (
  <div
    role='button'
    tabIndex={0}
    aria-expanded={isOpen}
    onClick={onToggle}
    onKeyDown={(event) => toggleOnKey(event, onToggle)}
    className={cn(
      'group/row flex min-w-0 cursor-default items-center gap-2 rounded-sm py-0.5 text-xs text-muted-foreground focus-ring hover:text-foreground',
      className
    )}
  >
    {children}
    <ChevronRightIcon
      className={cn(
        'ml-auto size-3 shrink-0 opacity-0 transition group-hover/row:opacity-100 group-focus-visible/row:opacity-100',
        isOpen && 'rotate-90 opacity-100'
      )}
    />
  </div>
)

const firstLine = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ?? ''

export const ThoughtRow = memo(({ item }: { item: ThinkingItem }) => {
  const [isOpen, setOpen] = useState(false)

  return (
    <div className='flex flex-col'>
      <Row isOpen={isOpen} onToggle={() => setOpen(!isOpen)} className='opacity-80'>
        <BrainIcon className='size-3.5 shrink-0' />
        <span className='shrink-0'>
          <Trans>Thought</Trans>
        </span>
        {isOpen ? null : <span className='min-w-0 truncate opacity-70'>{firstLine(item.text)}</span>}
      </Row>
      {isOpen ? (
        <p className='mb-1 ml-5.5 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground select-text'>
          {item.text}
        </p>
      ) : null}
    </div>
  )
})

ThoughtRow.displayName = 'ThoughtRow'

export const ToolCallRow = memo(({ item }: { item: ToolItem }) => {
  useLingui()

  const [isOpen, setOpen] = useState(false)

  const call = callInfo(item)
  const verb = rowVerb(call)
  const isRunning = item.output === null
  return (
    <div className='flex flex-col'>
      <Row isOpen={isOpen} onToggle={() => setOpen(!isOpen)}>
        <ToolIcon call={call} className='size-3.5 shrink-0' />
        {verb ? <span className='shrink-0'>{verb}</span> : null}
        {call.target ? (
          <span className='min-w-0 truncate font-mono text-[11px]'>
            {PATH_ACTIONS.has(call.action) ? <ToolDetailPaths detail={item.detail} /> : call.target}
          </span>
        ) : null}
        {item.added !== undefined && item.removed !== undefined ? (
          <span className='shrink-0 font-mono text-[11px] tabular-nums'>
            <span className='text-git-added'>+{item.added}</span>{' '}
            <span className='text-git-deleted'>−{item.removed}</span>
          </span>
        ) : null}
        {isRunning ? <Spinner className='size-3 shrink-0' /> : null}
        {item.isError ? (
          <span className='shrink-0 text-destructive'>
            <Trans>failed</Trans>
          </span>
        ) : null}
      </Row>
      {isOpen ? <ToolCallContent item={item} call={call} /> : null}
    </div>
  )
})

ToolCallRow.displayName = 'ToolCallRow'

const isTool = (item: RunItem): item is ToolItem => item.kind === 'tool'

export const ToolRun = memo(({ items }: { items: Array<RunItem> }) => {
  useLingui()

  const [isOpen, setOpen] = useState(false)

  const tools = items.filter(isTool)
  const [only] = tools
  if (tools.length === 0)
    return items.map((item) => (item.kind === 'thinking' ? <ThoughtRow key={item.id} item={item} /> : null))
  if (items.length === 1 && only) return <ToolCallRow item={only} />

  const calls = tools.map(callInfo)
  const current = tools.findLast((item) => item.output === null)
  const failed = tools.filter((item) => item.isError).length
  return (
    <div className='flex flex-col'>
      <Row isOpen={isOpen} onToggle={() => setOpen(!isOpen)}>
        <span className='flex shrink-0 items-center gap-1'>
          {runIcons(calls)
            .slice(0, 3)
            .map((call) => (
              <ToolIcon key={call.server?.id ?? call.kind} call={call} className='size-3.5' />
            ))}
        </span>
        <span className='min-w-0 truncate'>
          {runSentence(calls)}
          {current ? ` · ${liveText(callInfo(current))}…` : null}
        </span>
        {current ? <Spinner className='size-3 shrink-0' /> : null}
        {failed > 0 ? (
          <span className='shrink-0 text-destructive'>
            <Plural value={failed} one='# failed' other='# failed' />
          </span>
        ) : null}
      </Row>
      {isOpen ? (
        <div className='flex flex-col'>
          {items.map((item) =>
            item.kind === 'tool' ? <ToolCallRow key={item.id} item={item} /> : <ThoughtRow key={item.id} item={item} />
          )}
        </div>
      ) : null}
    </div>
  )
})

ToolRun.displayName = 'ToolRun'
