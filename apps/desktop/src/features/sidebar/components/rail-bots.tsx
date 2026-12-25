import { plural } from '@lingui/core/macro'
import { useLingui as useLanguage } from '@lingui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import type { RingState } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { chatsOf, workersOf } from '@/features/bots/chats'
import { BotAvatar } from '@/features/bots/components/bot-avatar'
import { ChatLine } from '@/features/bots/components/chat-line'
import { DeleteBotDialog } from '@/features/bots/components/delete-bot-dialog'
import { RenameDialog } from '@/features/bots/components/rename-dialog'
import { WorkerLine } from '@/features/bots/components/worker-line'
import { NAME_MAX_CHARS } from '@/features/bots/constants'
import { faceOf } from '@/features/bots/faces'
import { matchesSearch, orderedBots, rowState } from '@/features/bots/rail'
import { changeBot } from '@/features/bots/setup'
import { useBots } from '@/features/bots/store'
import { newCount } from '@/features/bots/suggestions'
import {
  activityLabel,
  botPath,
  botRing,
  isBotMuted,
  openBot,
  openBotChat,
  openNewBotChat,
  setBotPaused,
  setBotUnread,
  useBotNeedsYou,
  useBotRings,
  useBotWorking
} from '@/features/bots/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTabs } from '@/features/tabs/store'
import { isRunning } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { trackPointerDrag } from '@/lib/drop-zones'
import type { Bot } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  ArrowUpDownIcon,
  BellIcon,
  BellOffIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  EllipsisIcon,
  LightbulbIcon,
  LinkIcon,
  MailIcon,
  MailOpenIcon,
  MessageSquareIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon,
  XIcon
} from 'lucide-react'
import { sectionRows, urgentRing } from '../sections'
import { useRail } from '../store'
import type { BotOrder } from '../store'
import { useSection } from '../use-section'
import { CONTEXT_PARTS, DROPDOWN_PARTS } from './menu-parts'
import type { MenuParts } from './menu-parts'
import { SectionHeader } from './section-header'
import { ShowMoreButton } from './show-more-button'

const CHATS_SHOWN = 5

type DropMark = { id: string; side: 'before' | 'after' }

export const RailBots = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const openId = useRouterState({ select: (state) => botPath(state.location.pathname) })
  const bots = useBots((state) => state.bots)
  const threads = useWorkspace((state) => state.threads)
  const by = useRail((state) => state.botsBy)
  const byHand = useRail((state) => state.botsByHand)
  const placeBots = useRail((state) => state.placeBots)
  const showWholeSection = useRail((state) => state.showWholeSection)
  const tabs = useTabs((state) => state.botIds)
  const rings = useBotRings()

  const isLoaded = useBots((state) => state.isLoaded)
  const setDialog = useBots((state) => state.setDialog)

  const [query, setQuery] = useState<string | null>(null)
  const [mark, setMark] = useState<DropMark | null>(null)
  const justDragged = useRef(false)

  const ordered = orderedBots(bots, by, byHand, (bot) => rowState(bot, threads).at)
  const { isFolded, showsAll } = useSection('bots', query !== null)
  const { shown, more } = sectionRows(query === null ? ordered : ordered.filter((bot) => matchesSearch(bot, query)), {
    isFolded,
    showsAll,
    isOpened: (bot) => tabs.includes(bot.id),
    needsYou: (bot) => rings.get(bot.id) === 'needsYou'
  })

  // Dragging a row changes any order into the owner's own, starting from what shows.
  const handleDragStart = (id: string) => (event: PointerEvent) => {
    if (event.button !== 0 || query !== null) return
    let target: DropMark | null = null
    trackPointerDrag(event, {
      onMove: ({ clientX, clientY }) => {
        const row = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-bot-id]')
        const overId = row?.dataset.botId
        if (!row || !overId || overId === id) target = null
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
        const rest = ordered.map((bot) => bot.id).filter((other) => other !== id)
        rest.splice(rest.indexOf(drop.id) + (drop.side === 'after' ? 1 : 0), 0, id)
        placeBots(rest)
      },
      onCancel: () => setMark(null)
    })
  }

  return (
    <section aria-label={t`Bots`} className='flex flex-col gap-px'>
      <RailBotsHeader
        isFolded={isFolded}
        ring={urgentRing([...rings.values()])}
        isSearching={query !== null}
        onSearch={() => setQuery(query === null ? '' : null)}
      />
      {query === null ? null : (
        <input
          autoFocus
          type='search'
          aria-label={t`Search bots`}
          placeholder={t`Search bots`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setQuery(null)
          }}
          className='mx-1 mb-1 h-7 input-field px-2 text-[13px]'
        />
      )}
      {shown.map((bot) => (
        <BotRow
          key={bot.id}
          bot={bot}
          isOpen={openId === bot.id}
          now={now}
          mark={mark?.id === bot.id ? mark.side : null}
          shouldIgnoreClick={() => justDragged.current}
          onPointerDown={handleDragStart(bot.id)}
        />
      ))}
      {more > 0 ? <ShowMoreButton hidden={more} onClick={() => showWholeSection('bots')} className='pl-13.5' /> : null}
      {isLoaded && bots.length === 0 && !isFolded ? (
        <div className='flex flex-col items-start gap-2 px-2 py-1.5 text-[12.5px] text-muted-foreground'>
          <p>
            <Trans>None yet. A bot watches a project and works for you on its own.</Trans>
          </p>
          <Button size='sm' variant='secondary' onClick={() => setDialog({ kind: 'gallery' })}>
            <PlusIcon data-icon='inline-start' />
            <Trans>New bot…</Trans>
          </Button>
        </div>
      ) : null}
      {query !== null && shown.length === 0 && bots.length > 0 ? (
        <p className='px-2 py-1.5 text-[12.5px] text-muted-foreground'>
          <Trans>No bot has that name.</Trans>
        </p>
      ) : null}
    </section>
  )
}

const HEADER_BUTTON =
  'flex size-6 shrink-0 items-center justify-center rounded-[3px] text-muted-foreground focus-ring hover:bg-raise hover:text-foreground data-[state=open]:bg-raise [&_svg]:size-3.5'

type RailBotsHeaderProps = { isFolded: boolean; ring: RingState | null; isSearching: boolean; onSearch: () => void }

const RailBotsHeader = ({ isFolded, ring, isSearching, onSearch }: RailBotsHeaderProps) => {
  const { t } = useLingui()
  const setDialog = useBots((state) => state.setDialog)
  const count = useBots((state) => state.bots.length)
  const by = useRail((state) => state.botsBy)
  const orderBots = useRail((state) => state.orderBots)

  return (
    <SectionHeader id='bots' label={t`Bots`} isFolded={isFolded} isLocked={isSearching} count={count} ring={ring}>
      {count > 1 ? (
        <>
          <IconTooltip label={isSearching ? t`Close search` : t`Search bots`}>
            <button
              type='button'
              aria-label={isSearching ? t`Close search` : t`Search bots`}
              onClick={onSearch}
              className={HEADER_BUTTON}
            >
              {isSearching ? <XIcon /> : <SearchIcon />}
            </button>
          </IconTooltip>
          <DropdownMenu>
            <IconTooltip label={t`Order`}>
              <DropdownMenuTrigger asChild>
                <button type='button' aria-label={t`Order of the bots`} className={HEADER_BUTTON}>
                  <ArrowUpDownIcon />
                </button>
              </DropdownMenuTrigger>
            </IconTooltip>
            <DropdownMenuContent align='start' side='right' className='min-w-48'>
              <DropdownMenuLabel>
                <Trans>Order</Trans>
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup value={by} onValueChange={(value) => orderBots(value as BotOrder)}>
                <DropdownMenuRadioItem value='recent'>
                  <Trans>Recent activity</Trans>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value='name'>
                  <Trans>Name</Trans>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value='hand'>
                  <Trans>By hand (drag them)</Trans>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ) : null}
      <DropdownMenu>
        <IconTooltip label={t`Add a bot`} command='general.newBot'>
          <DropdownMenuTrigger asChild>
            <button type='button' aria-label={t`Add a bot`} className={HEADER_BUTTON}>
              <PlusIcon />
            </button>
          </DropdownMenuTrigger>
        </IconTooltip>
        <DropdownMenuContent
          align='start'
          side='right'
          className='min-w-52'
          // Focus on the button behind the dialog would open its tooltip on top of it.
          onCloseAutoFocus={(event) => {
            if (useBots.getState().dialog !== null) event.preventDefault()
          }}
        >
          <DropdownMenuItem onSelect={() => setDialog({ kind: 'gallery' })}>
            <PlusIcon />
            <Trans>New bot…</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog({ kind: 'import' })}>
            <LinkIcon />
            <Trans>From a link or file…</Trans>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SectionHeader>
  )
}

type BotRowProps = {
  bot: Bot
  isOpen: boolean
  now: number
  mark: DropMark['side'] | null
  shouldIgnoreClick: () => boolean
  onPointerDown: (event: PointerEvent) => void
}

const BotRow = ({ bot, isOpen, now, mark, shouldIgnoreClick, onPointerDown }: BotRowProps) => {
  const { t } = useLingui()
  useLanguage()
  useDateFormat()
  const navigate = useNavigate()
  const threads = useWorkspace((state) => state.threads)
  const isUnfolded = useRail((state) => state.openBots.includes(bot.id))
  const toggleBot = useRail((state) => state.toggleBot)
  const ideas = useBots((state) => newCount(state.suggestions[bot.id] ?? [], state.suggestionsSeenAt[bot.id] ?? 0))
  const needsYou = useBotNeedsYou(bot.id)
  const working = useBotWorking(bot.id)

  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null)

  const handleOpen = () => {
    if (!shouldIgnoreClick()) openBot(bot.id, navigate)
  }

  const name = bot.name
  const state = rowState(bot, threads)
  const activity = activityLabel(bot, state.latest)
  const facts = [
    needsYou > 0 ? plural(needsYou, { one: '# needs you', other: '# need you' }) : null,
    state.isUnread ? t`unread` : null,
    ideas > 0 ? plural(ideas, { one: '# new suggestion', other: '# new suggestions' }) : null,
    bot.paused ? t`paused` : null
  ].filter((fact) => fact !== null)
  const menu = {
    bot,
    isUnread: state.isUnread,
    onRename: () => setDialog('rename'),
    onDelete: () => setDialog('delete')
  }
  return (
    <div
      data-bot-id={bot.id}
      className={cn(
        'relative flex flex-col gap-px',
        mark === 'before' && 'before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:bg-signal',
        mark === 'after' && 'after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:bg-signal'
      )}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className={cn(
              'group/bot relative flex h-13 shrink-0 items-center gap-2.5 rounded-[3px] pr-1.5 pl-2 hover:bg-raise/60 has-data-[state=open]:bg-raise/60 data-[state=open]:bg-raise/60',
              isOpen && 'bg-raise hover:bg-raise'
            )}
          >
            <button
              type='button'
              aria-current={isOpen ? 'page' : undefined}
              aria-label={[name, ...facts].join(', ')}
              onClick={handleOpen}
              onPointerDown={onPointerDown}
              className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring'
            />
            <span className={cn('pointer-events-none relative shrink-0', bot.paused && 'opacity-50')}>
              <BotAvatar face={faceOf(bot)} size='rail' />
              {working || bot.paused || needsYou > 0 ? (
                <span className='absolute -right-0.5 -bottom-0.5 rounded-full bg-rail'>
                  <StatusRing state={botRing(needsYou, working, bot.paused)} className='size-3' />
                </span>
              ) : null}
            </span>
            <div
              className={cn(
                'pointer-events-none flex min-w-0 flex-1 flex-col gap-0.5',
                bot.paused && 'text-muted-foreground'
              )}
            >
              <span className='flex min-w-0 items-center gap-1.5'>
                <span className={cn('min-w-0 truncate text-[13px]', state.isUnread && 'font-medium')}>{name}</span>
                {isBotMuted(bot) ? (
                  <BellOffIcon role='img' aria-label={t`Muted`} className='size-3 shrink-0 text-muted-foreground' />
                ) : null}
                <span className='flex-1' />
                <span className='shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums group-focus-within/bot:hidden group-hover/bot:hidden'>
                  {state.latest === null ? null : timeAgo(state.at, now)}
                </span>
              </span>
              <span className='flex min-w-0 items-center gap-1.5 text-[12px]'>
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    state.isUnread && !bot.paused ? 'font-medium text-foreground' : 'text-muted-foreground'
                  )}
                >
                  {activity}
                </span>
                {ideas > 0 ? (
                  <span
                    title={plural(ideas, { one: '# new suggestion', other: '# new suggestions' })}
                    className='flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-muted-foreground tabular-nums'
                  >
                    <LightbulbIcon aria-hidden className='size-3' />
                    {ideas}
                  </span>
                ) : null}
                {needsYou > 0 ? (
                  <span aria-hidden className='shrink-0 font-mono text-[11px] text-warn tabular-nums'>
                    {needsYou}
                  </span>
                ) : null}
              </span>
            </div>
            <span className='absolute top-1.5 right-1.5 hidden items-center gap-0.5 rounded-[3px] bg-raise group-focus-within/bot:flex group-hover/bot:flex has-[[aria-haspopup=menu][aria-expanded=true]]:flex'>
              <button
                type='button'
                aria-expanded={isUnfolded}
                aria-label={isUnfolded ? t`Hide the chats of ${name}` : t`Show the chats of ${name}`}
                onClick={() => toggleBot(bot.id)}
                className='icon-action size-5 [&_svg]:size-3.5'
              >
                {isUnfolded ? <ChevronDownIcon /> : <ChevronRightIcon />}
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type='button' aria-label={t`${name} options`} className='icon-action size-5 [&_svg]:size-3.5'>
                    <EllipsisIcon />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='start' side='right' className='min-w-48'>
                  <BotMenuItems parts={DROPDOWN_PARTS} {...menu} />
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className='min-w-48'>
          <BotMenuItems parts={CONTEXT_PARTS} {...menu} />
        </ContextMenuContent>
      </ContextMenu>
      {isUnfolded ? <BotThreads bot={bot} isOpen={isOpen} now={now} /> : null}
      {dialog === 'rename' ? (
        <RenameDialog
          title={t`Rename ${name}`}
          description={t`Its handle on GitHub and its folders keep their name.`}
          value={name}
          maxLength={NAME_MAX_CHARS}
          onSave={(value) => void changeBot(bot.id, { name: value })}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'delete' ? <DeleteBotDialog bot={bot} onClose={() => setDialog(null)} /> : null}
    </div>
  )
}

type BotMenuItemsProps = {
  parts: MenuParts
  bot: Bot
  isUnread: boolean
  onRename: () => void
  onDelete: () => void
}

const BotMenuItems = ({ parts: { Group, Item, Separator }, bot, isUnread, onRename, onDelete }: BotMenuItemsProps) => {
  const navigate = useNavigate()
  const setDialog = useBots((state) => state.setDialog)

  const muted = isBotMuted(bot)
  return (
    <>
      <Group>
        <Item onSelect={() => openBot(bot.id, navigate, 'chat')}>
          <MessageSquareIcon />
          <Trans>Message</Trans>
        </Item>
        <Item onSelect={() => openNewBotChat(bot, navigate)}>
          <PlusIcon />
          <Trans>New chat</Trans>
        </Item>
      </Group>
      <Separator />
      <Group>
        <Item onSelect={onRename}>
          <PencilIcon />
          <Trans>Rename…</Trans>
        </Item>
        <Item onSelect={() => void setBotPaused(bot, !bot.paused)}>
          {bot.paused ? <PlayIcon /> : <PauseIcon />}
          {bot.paused ? <Trans>Resume</Trans> : <Trans>Pause</Trans>}
        </Item>
        <Item onSelect={() => setBotUnread(bot, !isUnread)}>
          {isUnread ? <MailOpenIcon /> : <MailIcon />}
          {isUnread ? <Trans>Mark as read</Trans> : <Trans>Mark as unread</Trans>}
        </Item>
        <Item onSelect={() => void changeBot(bot.id, { notify: muted ? 'all' : 'none' })}>
          {muted ? <BellIcon /> : <BellOffIcon />}
          {muted ? <Trans>Unmute</Trans> : <Trans>Mute</Trans>}
        </Item>
      </Group>
      <Separator />
      <Group>
        <Item onSelect={() => openBot(bot.id, navigate, 'settings')}>
          <SettingsIcon />
          <Trans>Settings</Trans>
        </Item>
        <Item onSelect={() => setDialog({ kind: 'export', botId: bot.id })}>
          <DownloadIcon />
          <Trans>Export…</Trans>
        </Item>
        <Item variant='destructive' onSelect={onDelete}>
          <Trash2Icon />
          <Trans>Delete…</Trans>
        </Item>
      </Group>
    </>
  )
}

const BotThreads = ({ bot, isOpen, now }: { bot: Bot; isOpen: boolean; now: number }) => {
  const navigate = useNavigate()
  const threads = useWorkspace((state) => state.threads)
  const shownId = useBots((state) =>
    isOpen && state.sections[bot.id] === 'chat' ? (state.openChats[bot.id] ?? 'home') : null
  )

  const { home, open } = chatsOf(threads, bot.id)
  const chats = (home ? [home, ...open] : open).slice(0, CHATS_SHOWN)
  const running = workersOf(threads, bot.id).filter((thread) => isRunning(thread))
  return (
    <>
      {chats.map((chat) => (
        <ChatLine
          key={chat.id}
          chat={chat}
          isHome={chat.id === home?.id}
          isOpen={shownId === chat.id || (shownId === 'home' && chat.id === home?.id)}
          now={now}
          onOpen={() => openBotChat(bot.id, chat.id, navigate)}
          className='pl-6'
        />
      ))}
      {running.map((thread) => (
        <WorkerLine key={thread.id} thread={thread} now={now} className='pl-6' />
      ))}
    </>
  )
}

export const BotTiles = () => {
  const bots = useBots((state) => state.bots)
  const threads = useWorkspace((state) => state.threads)
  const by = useRail((state) => state.botsBy)
  const byHand = useRail((state) => state.botsByHand)

  return orderedBots(bots, by, byHand, (bot) => rowState(bot, threads).at).map((bot) => (
    <BotTile key={bot.id} bot={bot} />
  ))
}

const BotTile = ({ bot }: { bot: Bot }) => {
  const navigate = useNavigate()
  const needsYou = useBotNeedsYou(bot.id)
  const working = useBotWorking(bot.id)

  const ring = botRing(needsYou, working, bot.paused)
  return (
    <IconTooltip label={bot.name} side='right'>
      <button
        type='button'
        aria-label={bot.name}
        onClick={() => openBot(bot.id, navigate)}
        className={cn(
          'relative flex size-8 items-center justify-center rounded-[3px] focus-ring hover:bg-raise',
          bot.paused && 'opacity-60'
        )}
      >
        <BotAvatar face={faceOf(bot)} size='md' />
        {ring === 'idle' ? null : (
          <span className='absolute -right-0.5 -bottom-0.5 rounded-full bg-rail'>
            <StatusRing state={ring} className='size-3' />
          </span>
        )}
      </button>
    </IconTooltip>
  )
}
