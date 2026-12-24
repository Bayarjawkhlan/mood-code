import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { revealInFinder } from '@/features/files/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import type { Bot } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, ChevronRightIcon, PauseIcon, PlayIcon, PlusIcon } from 'lucide-react'
import { newBotChat } from '../chat-threads'
import { chatsOf, workersOf } from '../chats'
import { BOT_SECTIONS } from '../constants'
import { faceOf } from '../faces'
import { useBots } from '../store'
import type { BotSection } from '../types'
import { botRing, botStatusLabel, setBotPaused, useBotNeedsYou, useBotWorking, useUnsavedSections } from '../utils'
import { BotAvatar } from './bot-avatar'
import { ChatLine } from './chat-line'
import { WorkerLine } from './worker-line'

type BotSidebarProps = { bot: Bot; section: BotSection; now: number }

export const BotSidebar = ({ bot, section, now }: BotSidebarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const threads = useWorkspace((state) => state.threads)
  const setSection = useBots((state) => state.setSection)
  const openId = useBots((state) => state.openChats[bot.id] ?? null)
  const openChat = useBots((state) => state.openChat)
  const unsaved = useUnsavedSections(bot)
  const needsYou = useBotNeedsYou(bot.id)
  const working = useBotWorking(bot.id)

  const [isSettledOpen, setIsSettledOpen] = useState(false)

  const handleOpenChat = (threadId: string) => {
    openChat(bot.id, threadId)
    setSection(bot.id, 'chat')
  }

  const handleNewChat = () => {
    newBotChat(bot)
    setSection(bot.id, 'chat')
  }

  const workers = workersOf(threads, bot.id)
  const { home, open, settled } = chatsOf(threads, bot.id)
  const shownId = section === 'chat' ? (openId ?? home?.id ?? null) : null
  const peopleCount = bot.askers.length + bot.people.length
  return (
    <aside aria-label={t`Bot`} className='flex h-full w-60 shrink-0 flex-col border-r border-line bg-rail'>
      <div className='flex items-center gap-2.5 px-3 py-3'>
        <BotAvatar face={faceOf(bot)} size='lg' />
        <div className='flex min-w-0 flex-col'>
          <span className='truncate text-[13.5px] font-medium'>{bot.name}</span>
          <span className='flex items-center gap-1.5 text-[11.5px] text-muted-foreground'>
            <StatusRing state={botRing(needsYou, working, bot.paused)} className='size-3' />
            {botStatusLabel(working, bot.paused)}
          </span>
        </div>
      </div>
      <nav className='flex flex-col gap-px px-2'>
        {BOT_SECTIONS.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type='button'
              aria-current={section === item.id ? 'page' : undefined}
              onClick={() => setSection(bot.id, item.id)}
              className={cn(
                'flex h-8 items-center gap-2.5 rounded-[3px] px-2 text-[13px] text-fg2 focus-ring hover:bg-raise/60 hover:text-foreground [&_svg]:size-4',
                section === item.id && 'bg-raise text-foreground'
              )}
            >
              <Icon aria-hidden />
              <span className='flex-1 text-left'>{translate(item.label)}</span>
              {item.id === 'home' && needsYou > 0 ? (
                <span className='font-mono text-[11px] text-warn tabular-nums'>{needsYou}</span>
              ) : null}
              {unsaved.includes(item.id) ? (
                <span title={t`Not saved`} className='size-1.5 rounded-full bg-warn'>
                  <span className='sr-only'>
                    <Trans>Not saved</Trans>
                  </span>
                </span>
              ) : null}
              {item.id === 'access' && peopleCount > 0 ? (
                <span
                  title={plural(peopleCount, {
                    one: '# other person can ask',
                    other: '# other people can ask'
                  })}
                  className='font-mono text-[11px] text-muted-foreground tabular-nums'
                >
                  {peopleCount}
                </span>
              ) : null}
              {item.id === 'triggers' && bot.triggers.length > 0 ? (
                <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{bot.triggers.length}</span>
              ) : null}
            </button>
          )
        })}
      </nav>
      <div className='mt-4 flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2'>
        <div className='flex h-7 shrink-0 items-center gap-2 pr-1 pl-2'>
          <span className='label'>
            <Trans>Chats</Trans>
          </span>
          <span aria-hidden className='h-px flex-1 bg-line' />
          <IconTooltip label={t`New chat`}>
            <button type='button' aria-label={t`New chat`} onClick={handleNewChat} className='icon-action'>
              <PlusIcon />
            </button>
          </IconTooltip>
        </div>
        {(home ? [home, ...open] : open).map((chat) => (
          <ChatLine
            key={chat.id}
            chat={chat}
            isHome={chat.id === home?.id}
            isOpen={chat.id === shownId}
            now={now}
            onOpen={() => handleOpenChat(chat.id)}
          />
        ))}
        {settled.length > 0 ? (
          <button
            type='button'
            aria-expanded={isSettledOpen}
            onClick={() => setIsSettledOpen(!isSettledOpen)}
            className='flex h-7 shrink-0 items-center gap-2 rounded-[3px] px-2 text-[12px] text-muted-foreground focus-ring hover:text-foreground'
          >
            {isSettledOpen ? <ChevronDownIcon className='size-3' /> : <ChevronRightIcon className='size-3' />}
            <Trans>Settled</Trans>
            <span className='font-mono text-[11px] tabular-nums'>{settled.length}</span>
          </button>
        ) : null}
        {(isSettledOpen ? settled : settled.filter((chat) => chat.id === shownId)).map((chat) => (
          <ChatLine
            key={chat.id}
            chat={chat}
            isHome={false}
            isOpen={chat.id === shownId}
            now={now}
            onOpen={() => handleOpenChat(chat.id)}
          />
        ))}
        <div className='mt-3 flex h-7 shrink-0 items-center gap-2 px-2'>
          <span className='label'>
            <Trans>Workers</Trans> {workers.length > 0 ? workers.length : null}
          </span>
          <span aria-hidden className='h-px flex-1 bg-line' />
        </div>
        {workers.map((thread) => (
          <WorkerLine key={thread.id} thread={thread} now={now} />
        ))}
      </div>
      <div className='flex flex-col gap-1.5 border-t border-line px-4 py-3'>
        <span className='label'>
          <Trans>Home folder</Trans>
        </span>
        <button
          type='button'
          onClick={() => revealInFinder(bot.homeFolder)}
          className='path-link truncate text-left font-mono text-[11.5px] text-fg2'
          title={bot.homeFolder}
        >
          {bot.homeFolder}
        </button>
        <p className='text-[11.5px] text-muted-foreground'>
          <Trans>Works while this Mac is awake.</Trans>
        </p>
        <div className='flex items-center gap-1.5 pt-1'>
          <Button
            size='sm'
            variant='secondary'
            title={t`Pausing stops triggers and channels; running workers keep going.`}
            onClick={() => void setBotPaused(bot, !bot.paused)}
          >
            {bot.paused ? <PlayIcon data-icon='inline-start' /> : <PauseIcon data-icon='inline-start' />}
            {bot.paused ? <Trans>Resume</Trans> : <Trans>Pause</Trans>}
          </Button>
        </div>
      </div>
    </aside>
  )
}
