import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useHub } from '@/features/agent-hub/store'
import { loadSync } from '@/features/agent-hub/utils'
import { isOnBotPage } from '@/features/bots/chats'
import { inboxCount } from '@/features/inbox/sections'
import { useInbox } from '@/features/inbox/utils'
import { useJobs } from '@/features/jobs/store'
import { useSchedules } from '@/features/schedules/store'
import { useSettings } from '@/features/settings/store'
import { PAGES } from '@/features/shell/constants'
import { useCurrentPage } from '@/features/shell/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import { threadBucket } from '@/features/workspace/utils'
import { trackPointerDrag } from '@/lib/drop-zones'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ArrowDownIcon, ArrowUpIcon, EllipsisIcon, PinIcon, PinOffIcon, SquareArrowOutUpRightIcon } from 'lucide-react'
import { moveItem, pinnedItems, placeItem, setItemPinned, unpinnedItems } from '../nav'
import { useRail } from '../store'
import type { NavItemId } from '../types'
import { navItemOf, openNavItem, updateSidebarItems } from '../utils'

type DropMark = { id: NavItemId; side: 'before' | 'after' }

type RailNavProps = { now: number; isCollapsed: boolean }

export const RailNav = ({ now, isCollapsed }: RailNavProps) => {
  const { t } = useLingui()
  const items = useSettings((state) => state.sidebarItems)
  const current = useCurrentPage()

  const [mark, setMark] = useState<DropMark | null>(null)
  const justDragged = useRef(false)

  const pinned = pinnedItems(items)
  const unpinned = unpinnedItems(items)
  const transient = unpinned.find((id) => navItemOf(id).page === current) ?? null

  const handleDragStart = (id: NavItemId) => (event: React.PointerEvent) => {
    if (event.button !== 0 || !pinned.includes(id)) return
    let target: DropMark | null = null
    trackPointerDrag(event, {
      onMove: ({ clientX, clientY }) => {
        const row = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-nav-id]')
        const overId = row?.dataset.navId as NavItemId | undefined
        if (!row || !overId || !pinned.includes(overId) || overId === id) {
          target = null
        } else {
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
        if (drop) updateSidebarItems((list) => placeItem(list, id, drop.id, drop.side))
      },
      onCancel: () => setMark(null)
    })
  }

  return (
    <nav aria-label={t`Pages`} className={cn('flex flex-col gap-px', isCollapsed && 'items-center gap-1')}>
      {pinned.map((id) => (
        <NavRow
          key={id}
          id={id}
          now={now}
          isActive={navItemOf(id).page === current}
          isCollapsed={isCollapsed}
          mark={mark?.id === id ? mark.side : null}
          canMoveUp={pinned.indexOf(id) > 0}
          canMoveDown={pinned.indexOf(id) < pinned.length - 1}
          shouldIgnoreClick={() => justDragged.current}
          onPointerDown={handleDragStart(id)}
        />
      ))}
      {transient ? (
        <NavRow
          id={transient}
          now={now}
          isActive
          isCollapsed={isCollapsed}
          mark={null}
          canMoveUp={false}
          canMoveDown={false}
          isTransient
        />
      ) : null}
      <MoreButton unpinned={unpinned} isCollapsed={isCollapsed} />
    </nav>
  )
}

type NavRowProps = {
  id: NavItemId
  now: number
  isActive: boolean
  isCollapsed: boolean
  mark: DropMark['side'] | null
  canMoveUp: boolean
  canMoveDown: boolean
  isTransient?: boolean
  shouldIgnoreClick?: () => boolean
  onPointerDown?: (event: React.PointerEvent) => void
}

const NavRow = ({
  id,
  now,
  isActive,
  isCollapsed,
  mark,
  canMoveUp,
  canMoveDown,
  isTransient = false,
  shouldIgnoreClick,
  onPointerDown
}: NavRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()

  const setCustomizing = useRail((state) => state.setCustomizing)
  const setRowsDialog = useRail((state) => state.setRowsDialog)

  const item = navItemOf(id)
  const label = translate(item.label)
  const Icon = item.icon

  const handleOpen = () => {
    if (shouldIgnoreClick?.()) return
    openNavItem(id, navigate)
  }

  const handlePin = (pinned: boolean) => updateSidebarItems((list) => setItemPinned(list, id, pinned))

  return (
    <ContextMenu>
      <RowTooltip label={label} command={commandOf(id)} isShown={isCollapsed}>
        <ContextMenuTrigger asChild>
          <div
            data-nav-id={id}
            className={cn(
              'group/nav relative flex shrink-0 items-center rounded-[3px] text-[13px] text-fg2 hover:bg-raise/60 hover:text-foreground has-data-[state=open]:bg-raise/60',
              isCollapsed ? 'size-8 justify-center' : 'h-7 gap-2.5 pr-1.5 pl-2',
              isActive && 'bg-raise text-foreground hover:bg-raise',
              mark === 'before' && 'before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:bg-signal',
              mark === 'after' && 'after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:bg-signal'
            )}
          >
            <button
              type='button'
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              onClick={handleOpen}
              onPointerDown={onPointerDown}
              className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring'
            />
            <Icon aria-hidden className='pointer-events-none size-4 shrink-0' />
            {isCollapsed ? (
              <NavCount id={id} now={now} isCollapsed />
            ) : (
              <>
                <span className='pointer-events-none min-w-0 flex-1 truncate'>{label}</span>
                {isTransient ? (
                  <IconTooltip label={t`Pin to sidebar`}>
                    <button
                      type='button'
                      aria-label={t`Pin ${label} to the sidebar`}
                      onClick={() => handlePin(true)}
                      className='relative icon-action'
                    >
                      <PinIcon />
                    </button>
                  </IconTooltip>
                ) : (
                  <NavCount id={id} now={now} isCollapsed={false} />
                )}
              </>
            )}
          </div>
        </ContextMenuTrigger>
      </RowTooltip>
      <ContextMenuContent className='min-w-56'>
        <ContextMenuItem onSelect={() => openNavItem(id, navigate)}>
          <Trans>Open</Trans>
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => openNavItem(id, navigate)}>
          <SquareArrowOutUpRightIcon />
          <Trans>Open in a new tab</Trans>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!canMoveUp} onSelect={() => updateSidebarItems((list) => moveItem(list, id, -1))}>
          <ArrowUpIcon />
          <Trans>Move up</Trans>
        </ContextMenuItem>
        <ContextMenuItem disabled={!canMoveDown} onSelect={() => updateSidebarItems((list) => moveItem(list, id, 1))}>
          <ArrowDownIcon />
          <Trans>Move down</Trans>
        </ContextMenuItem>
        <ContextMenuSeparator />
        {isTransient ? (
          <ContextMenuItem onSelect={() => handlePin(true)}>
            <PinIcon />
            <Trans>Pin to sidebar</Trans>
          </ContextMenuItem>
        ) : (
          <ContextMenuItem onSelect={() => handlePin(false)} className='items-start'>
            <PinOffIcon className='mt-0.5' />
            <span className='flex flex-col gap-0.5'>
              <Trans>Unpin from sidebar</Trans>
              <span className='text-xs text-muted-foreground'>
                <Trans>Moves it to More</Trans>
              </span>
            </span>
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => setCustomizing(true)}>
          <Trans>Customize sidebar…</Trans>
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => setRowsDialog('rows')}>
          <Trans>Customize rows…</Trans>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

const commandOf = (id: NavItemId) => {
  const { page } = navItemOf(id)
  return PAGES.find((entry) => entry.id === page)?.command
}

type RowTooltipProps = { label: string; command: string | undefined; isShown: boolean; children: React.ReactElement }

const RowTooltip = ({ label, command, isShown, children }: RowTooltipProps) =>
  isShown ? (
    <IconTooltip label={label} side='right' command={command}>
      {children}
    </IconTooltip>
  ) : (
    children
  )

const NavCount = ({ id, now, isCollapsed }: { id: NavItemId; now: number; isCollapsed: boolean }) => {
  switch (id) {
    case 'inbox':
      return <InboxCount now={now} isCollapsed={isCollapsed} />
    case 'jobs':
      return <JobsCount isCollapsed={isCollapsed} />
    case 'threads':
      return isCollapsed ? null : <ThreadsCount now={now} />
    case 'schedules':
      return isCollapsed ? null : <SchedulesCount />
    case 'skills':
      return isCollapsed ? null : <HubCount />
    case 'findSessions':
    case 'memory':
    case 'plugins':
    case 'pullRequests':
      return null
  }
}

const COUNT = 'pointer-events-none font-mono text-[11px] text-muted-foreground tabular-nums'

const InboxCount = ({ now, isCollapsed }: { now: number; isCollapsed: boolean }) => {
  const count = inboxCount(useInbox(now))

  return <WarnCount count={count} isCollapsed={isCollapsed} />
}

const JobsCount = ({ isCollapsed }: { isCollapsed: boolean }) => {
  const count = useJobs((state) => [...state.views.values()].filter((view) => view.group === 'needsYou').length)

  return <WarnCount count={count} isCollapsed={isCollapsed} />
}

const WarnCount = ({ count, isCollapsed }: { count: number; isCollapsed: boolean }) => {
  if (count === 0) return null

  const shown = count > 99 ? '99+' : count
  if (isCollapsed) {
    return (
      <span
        aria-hidden
        className='pointer-events-none absolute top-0 right-0 font-mono text-[9px] leading-none text-warn'
      >
        {shown}
      </span>
    )
  }
  return <span className={cn(COUNT, 'text-warn')}>{shown}</span>
}

const ThreadsCount = ({ now }: { now: number }) => {
  const count = useWorkspace(
    (state) =>
      state.threads.filter(
        (thread) =>
          thread.schedule === undefined &&
          thread.helper === undefined &&
          !isOnBotPage(thread) &&
          threadBucket(thread, now) === 'active'
      ).length
  )

  return count > 0 ? <span className={COUNT}>{count}</span> : null
}

// Agent Sync checks once on its own, so the rail shows the count before Agent Hub is opened.
const HubCount = () => {
  const count = useHub((state) => state.sync?.agents.filter((agent) => agent.problems > 0).length ?? null)

  useEffect(() => {
    if (useHub.getState().sync === null) void loadSync()
  }, [])

  return count ? <span className={cn(COUNT, 'text-warn')}>{count}</span> : null
}

const SchedulesCount = () => {
  const count = useSchedules((state) => state.schedules.length)

  return count > 0 ? <span className={COUNT}>{count}</span> : null
}

type MoreButtonProps = { unpinned: Array<NavItemId>; isCollapsed: boolean }

const MoreButton = ({ unpinned, isCollapsed }: MoreButtonProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()

  const setCustomizing = useRail((state) => state.setCustomizing)

  const [isOpen, setIsOpen] = useState(false)

  const handleOpenItem = (id: NavItemId) => {
    setIsOpen(false)
    openNavItem(id, navigate)
  }

  const handleCustomize = () => {
    setIsOpen(false)
    setCustomizing(true)
  }

  const count = unpinned.length
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <IconTooltip label={t`More`} side='right'>
        <PopoverTrigger asChild>
          <button
            type='button'
            aria-label={t`More`}
            className={cn(
              'flex shrink-0 items-center rounded-[3px] text-[13px] text-fg2 focus-ring hover:bg-raise/60 hover:text-foreground data-[state=open]:bg-raise',
              isCollapsed ? 'size-8 justify-center' : 'h-7 gap-2.5 pr-1.5 pl-2'
            )}
          >
            <EllipsisIcon aria-hidden className='size-4 shrink-0' />
            {isCollapsed ? null : (
              <>
                <span className='min-w-0 flex-1 truncate text-left'>
                  <Trans>More</Trans>
                </span>
                {count > 0 ? <span className={COUNT}>{count}</span> : null}
              </>
            )}
          </button>
        </PopoverTrigger>
      </IconTooltip>
      <PopoverContent side='right' align='start' sideOffset={8} className='w-80 gap-0 p-0'>
        <div className='flex items-center gap-2 border-b border-line px-3 py-2'>
          <span className='label'>
            <Trans>Not in the sidebar</Trans>
          </span>
          <span className='font-mono text-[11px] text-muted-foreground'>{count}</span>
        </div>
        {count === 0 ? (
          <p className='px-3 py-3 text-[13px] text-muted-foreground'>
            <Trans>Every item is in the sidebar.</Trans>
          </p>
        ) : (
          <ul className='flex flex-col p-1'>
            {unpinned.map((id) => {
              const item = navItemOf(id)
              const Icon = item.icon
              const label = translate(item.label)
              return (
                <li
                  key={id}
                  className='group/more relative flex items-start gap-2.5 rounded-[3px] px-2 py-2 hover:bg-raise'
                >
                  <button
                    type='button'
                    aria-label={label}
                    onClick={() => handleOpenItem(id)}
                    className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring'
                  />
                  <Icon aria-hidden className='pointer-events-none mt-0.5 size-4 shrink-0 text-fg2' />
                  <span className='pointer-events-none flex min-w-0 flex-1 flex-col gap-0.5'>
                    <span className='text-[13px] text-foreground'>{label}</span>
                    <span className='text-xs text-muted-foreground'>{translate(item.description)}</span>
                  </span>
                  <button
                    type='button'
                    onClick={() => updateSidebarItems((list) => setItemPinned(list, id, true))}
                    className='relative flex h-6 shrink-0 items-center gap-1 rounded-[3px] border border-line px-2 text-xs text-fg2 focus-ring hover:bg-panel hover:text-foreground'
                  >
                    <PinIcon aria-hidden className='size-3' />
                    <Trans>Pin</Trans>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <div className='flex flex-col gap-2 border-t border-line px-3 py-2.5'>
          <p className='text-xs text-muted-foreground'>
            <Trans>
              An item here shows in the sidebar while its page is open. Right-click a sidebar item to unpin it.
            </Trans>
          </p>
          <button
            type='button'
            onClick={handleCustomize}
            className='self-start text-[13px] text-fg2 focus-ring hover:text-foreground'
          >
            <Trans>Customize sidebar…</Trans>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
