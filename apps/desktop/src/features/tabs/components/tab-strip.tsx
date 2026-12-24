import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { ComponentProps } from 'react'
import { useNavigate, useParams, useRouterState } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import { BotAvatar } from '@/features/bots/components/bot-avatar'
import { faceOf } from '@/features/bots/faces'
import { useBots } from '@/features/bots/store'
import { botPath, botRing, openBot, useBotNeedsYou, useBotWorking } from '@/features/bots/utils'
import { useEditor } from '@/features/editor/store'
import { inboxCount } from '@/features/inbox/sections'
import { useInbox } from '@/features/inbox/utils'
import { useNewThread } from '@/features/new-thread/store'
import { PAGES } from '@/features/shell/constants'
import { fullPageOfPath } from '@/features/shell/pages'
import { openPage } from '@/features/shell/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ThreadContextMenu } from '@/features/sidebar/components/thread-context-menu'
import { threadRingState } from '@/features/sidebar/utils'
import { useSplits } from '@/features/splits/store'
import { useNeedsApproval, useNeedsInput } from '@/features/threads/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { useNow } from '@/hooks/use-now'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Columns2Icon, FileIcon, PlusIcon, XIcon } from 'lucide-react'
import { useTabs } from '../store'
import type { PageTabId } from '../types'
import { closeBotTab, closePageTab, closeThreadTab, showThread } from '../utils'

const INBOX_TICK_MS = 60_000

export const TabStrip = () => {
  const { t } = useLingui()
  const { threadId } = useParams({ strict: false })

  const fullPage = useRouterState({ select: (state) => fullPageOfPath(state.location.pathname) })
  const threadIds = useTabs((state) => state.threadIds)
  const pages = useTabs((state) => state.pages)
  const botIds = useTabs((state) => state.botIds)
  const openBotId = useRouterState({ select: (state) => botPath(state.location.pathname) })
  const splitIdsKey = useSplits((state) => state.splits.map((split) => split.threadId).join('\n'))
  const openNewThread = useNewThread((state) => state.open)

  const stripRef = useRef<HTMLDivElement>(null)

  const activeKey = (fullPage === 'bot' ? openBotId : fullPage) ?? threadId ?? null

  useEffect(() => {
    if (activeKey === null) return
    stripRef.current
      ?.querySelector(`[data-tab-key="${CSS.escape(activeKey)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeKey])

  const splitIds = splitIdsKey === '' ? [] : splitIdsKey.split('\n')
  const shownThreadId = fullPage === null ? (threadId ?? null) : null
  return (
    <div
      ref={stripRef}
      aria-label={t`Tabs`}
      className='flex h-full min-w-0 flex-1 [scrollbar-width:none] items-stretch overflow-x-auto'
    >
      <InboxTab isActive={fullPage === 'inbox'} />
      {pages.map((page) => (
        <PageTab key={page} page={page} isActive={fullPage === page} />
      ))}
      {botIds.map((botId) => (
        <BotTab key={botId} botId={botId} isActive={fullPage === 'bot' && openBotId === botId} />
      ))}
      <span aria-hidden className='mx-1.5 my-2.5 w-px shrink-0 bg-line2' />
      {threadIds.map((id) => (
        <ThreadTab
          key={id}
          threadId={id}
          isActive={id === shownThreadId}
          isInSplit={fullPage === null && splitIds.includes(id)}
          splitCount={id === shownThreadId ? splitIds.length : 0}
        />
      ))}
      <IconTooltip label={t`New thread`} command='thread.new'>
        <button
          type='button'
          aria-label={t`New thread`}
          onClick={() => openNewThread()}
          className='mx-1 flex size-7 shrink-0 items-center justify-center self-center rounded-[3px] text-muted-foreground focus-ring hover:bg-raise hover:text-foreground [&_svg]:size-4'
        >
          <PlusIcon />
        </button>
      </IconTooltip>
    </div>
  )
}

// Context menu triggers hand their handlers and ref down through the rest props.
type TabFrameProps = Omit<ComponentProps<'div'>, 'onClose'> & {
  tabKey: string
  label: string
  isActive: boolean
  isInSplit?: boolean
  className?: string
  onOpen: () => void
  onClose?: () => void
}

const TabFrame = ({
  tabKey,
  label,
  isActive,
  isInSplit,
  className,
  onOpen,
  onClose,
  children,
  ...props
}: TabFrameProps) => {
  const { t } = useLingui()

  const handleAuxClick = (event: React.MouseEvent) => {
    if (event.button !== 1 || !onClose) return
    event.preventDefault()
    onClose()
  }

  return (
    <div
      {...props}
      data-tab-key={tabKey}
      className={cn(
        'group/tab relative flex h-full shrink-0 items-center gap-2 border-r border-line px-3 text-[13px] text-muted-foreground hover:bg-raise/60 hover:text-foreground has-data-[state=open]:bg-raise/60',
        isInSplit && 'text-foreground',
        isActive &&
          'bg-raise text-foreground before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-foreground hover:bg-raise',
        className
      )}
    >
      <button
        type='button'
        aria-label={label}
        aria-current={isActive ? 'page' : undefined}
        onClick={onOpen}
        onAuxClick={handleAuxClick}
        className='absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset'
      />
      <span className='pointer-events-none flex min-w-0 flex-1 items-center gap-2'>{children}</span>
      {onClose ? (
        <button
          type='button'
          aria-label={t`Close ${label}`}
          onClick={onClose}
          className={cn(
            'relative icon-action shrink-0 opacity-0 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100',
            isActive && 'opacity-100'
          )}
        >
          <XIcon />
        </button>
      ) : null}
    </div>
  )
}

const InboxTab = ({ isActive }: { isActive: boolean }) => {
  const translate = useTranslate()
  const navigate = useNavigate()
  const now = useNow(INBOX_TICK_MS)

  const count = inboxCount(useInbox(now))

  const page = PAGES.find((item) => item.id === 'inbox')
  if (!page) return null

  const Icon = page.icon
  const label = translate(page.label)
  return (
    <TabFrame tabKey='inbox' label={label} isActive={isActive} onOpen={() => openPage('inbox', navigate)}>
      <Icon className='size-3.5 shrink-0' />
      <span>{label}</span>
      {count > 0 ? (
        <>
          <span aria-hidden className='font-mono text-[11px] text-warn tabular-nums'>
            {count > 99 ? '99+' : count}
          </span>
          <span className='sr-only'>
            {plural(count, { one: '# thread needs you or is unread', other: '# threads need you or are unread' })}
          </span>
        </>
      ) : null}
    </TabFrame>
  )
}

const PageTab = ({ page, isActive }: { page: PageTabId; isActive: boolean }) => {
  const translate = useTranslate()
  const navigate = useNavigate()

  const entry = PAGES.find((item) => item.id === page)
  if (!entry) return null

  const Icon = entry.icon
  const label = translate(entry.label)
  return (
    <TabFrame
      tabKey={page}
      label={label}
      isActive={isActive}
      className='max-w-48'
      onOpen={() => openPage(page, navigate)}
      onClose={() => closePageTab(page, navigate)}
    >
      <Icon className='size-3.5 shrink-0' />
      <span className='truncate'>{label}</span>
    </TabFrame>
  )
}

const BotTab = ({ botId, isActive }: { botId: string; isActive: boolean }) => {
  const navigate = useNavigate()
  const bot = useBots((state) => state.bots.find((item) => item.id === botId) ?? null)
  const needsYou = useBotNeedsYou(botId)
  const working = useBotWorking(botId)

  if (!bot) return null

  return (
    <TabFrame
      tabKey={botId}
      label={bot.name}
      isActive={isActive}
      className='max-w-48'
      onOpen={() => openBot(botId, navigate)}
      onClose={() => closeBotTab(botId, navigate)}
    >
      <StatusRing state={botRing(needsYou, working, bot.paused)} />
      <BotAvatar face={faceOf(bot)} />
      <span className='truncate'>{bot.name}</span>
    </TabFrame>
  )
}

type ThreadTabProps = { threadId: string; isActive: boolean; isInSplit: boolean; splitCount: number }

const ThreadTab = ({ threadId, isActive, isInSplit, splitCount }: ThreadTabProps) => {
  const navigate = useNavigate()

  const thread = useWorkspace((state) => state.threads.find((item) => item.id === threadId))
  const projectId = thread?.asks?.projectId ?? thread?.projectId ?? null
  const project = useWorkspace((state) => state.projects.find((item) => item.id === projectId) ?? null)
  const needsApproval = useNeedsApproval(threadId)
  const needsInput = useNeedsInput(threadId)

  if (!thread) return null

  const others = splitCount - 1
  return (
    <ThreadContextMenu thread={thread}>
      <TabFrame
        tabKey={threadId}
        label={thread.title}
        isActive={isActive}
        isInSplit={isInSplit}
        className='w-56 min-w-28 shrink'
        onOpen={() => showThread(threadId, navigate)}
        onClose={() => closeThreadTab(threadId, navigate)}
      >
        <StatusRing state={threadRingState(thread, needsApproval || needsInput)} />
        <ProjectAvatar project={project} size='sm' />
        <span className={cn('min-w-0 flex-1 truncate', thread.unread && 'font-medium')}>{thread.title}</span>
        {others > 0 ? (
          <span className='flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground'>
            <Columns2Icon aria-hidden className='size-3' />
            <span aria-hidden>+{others}</span>
            <span className='sr-only'>
              <Trans>Split with {others} more</Trans>
            </span>
          </span>
        ) : isActive ? (
          <EditorHint />
        ) : null}
      </TabFrame>
    </ThreadContextMenu>
  )
}

const EditorHint = () => {
  const groups = useEditor((state) => state.groups.filter((group) => group.tabs.length > 0).length)
  const activeName = useEditor((state) => {
    const group = state.groups.find((item) => item.id === state.focusedGroupId)
    return group?.tabs.find((tab) => tab.id === group.activeId)?.name ?? null
  })

  if (groups === 0) return null

  return (
    <span className='flex max-w-28 min-w-0 shrink-[2] items-center gap-1 font-mono text-[11px] text-muted-foreground'>
      {groups > 1 ? (
        <Columns2Icon aria-hidden className='size-3 shrink-0' />
      ) : (
        <FileIcon aria-hidden className='size-3 shrink-0' />
      )}
      <span className='truncate'>{groups > 1 ? <Trans>{groups} editors</Trans> : activeName}</span>
    </span>
  )
}
