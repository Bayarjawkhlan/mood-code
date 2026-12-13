import { plural } from '@lingui/core/macro'
import { useLingui as useLanguage } from '@lingui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import { BotAvatar } from '@/features/bots/components/bot-avatar'
import { WorkerLine } from '@/features/bots/components/worker-line'
import { useBots } from '@/features/bots/store'
import { botPath, botRing, openBot, useBotNeedsYou, useBotWorking } from '@/features/bots/utils'
import { workersOf } from '@/features/bots/views'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import type { Bot } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { PlusIcon } from 'lucide-react'

export const RailBots = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const openId = useRouterState({ select: (state) => botPath(state.location.pathname) })
  const bots = useBots((state) => state.bots)
  const setCreating = useBots((state) => state.setCreating)

  return (
    <section aria-label={t`Bots`} className='flex flex-col gap-px'>
      <div className='flex h-7 items-center gap-1 pr-1 pl-2'>
        <span className='label'>
          <Trans>Bots</Trans>
        </span>
        <span aria-hidden className='mx-1 h-px flex-1 bg-line' />
        <IconTooltip label={t`New bot…`} command='general.newBot'>
          <button
            type='button'
            aria-label={t`New bot…`}
            onClick={() => setCreating(true)}
            className='flex size-7 shrink-0 items-center justify-center rounded-[3px] text-muted-foreground hover:bg-raise hover:text-foreground [&_svg]:size-3.5'
          >
            <PlusIcon />
          </button>
        </IconTooltip>
      </div>
      {bots.map((bot) => (
        <BotRow key={bot.id} bot={bot} isOpen={openId === bot.id} now={now} />
      ))}
    </section>
  )
}

const BotRow = ({ bot, isOpen, now }: { bot: Bot; isOpen: boolean; now: number }) => {
  useLanguage()
  const navigate = useNavigate()
  const needsYou = useBotNeedsYou(bot.id)
  const working = useBotWorking(bot.id)

  const name = bot.name
  return (
    <div className='flex flex-col gap-px'>
      <button
        type='button'
        aria-current={isOpen ? 'page' : undefined}
        aria-label={
          needsYou > 0 ? plural(needsYou, { one: `${name}, # needs you`, other: `${name}, # need you` }) : name
        }
        onClick={() => openBot(bot.id, navigate)}
        className={cn(
          'flex h-7 items-center gap-2 rounded-[3px] px-2 text-left text-[13px] focus-ring hover:bg-raise/60',
          isOpen && 'bg-raise'
        )}
      >
        <BotAvatar />
        <span className='min-w-0 truncate'>{name}</span>
        <StatusRing state={botRing(needsYou, working, bot.paused)} className='size-3 shrink-0' />
        <span className='flex-1' />
        {needsYou > 0 ? (
          <span aria-hidden className='font-mono text-[11px] text-warn tabular-nums'>
            {needsYou}
          </span>
        ) : null}
      </button>
      {isOpen ? <RailWorkers botId={bot.id} now={now} /> : null}
    </div>
  )
}

const RailWorkers = ({ botId, now }: { botId: string; now: number }) => {
  const threads = useWorkspace((state) => state.threads)

  return workersOf(threads, botId).map((thread) => (
    <WorkerLine key={thread.id} thread={thread} now={now} className='pl-6' />
  ))
}

export const BotTiles = () => {
  const bots = useBots((state) => state.bots)

  return bots.map((bot) => <BotTile key={bot.id} bot={bot} />)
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
        className='relative flex size-8 items-center justify-center rounded-[3px] focus-ring hover:bg-raise'
      >
        <BotAvatar size='md' className='size-5 [&_svg]:size-3.5' />
        {ring === 'idle' ? null : (
          <span className='absolute -right-0.5 -bottom-0.5 rounded-full bg-rail'>
            <StatusRing state={ring} className='size-3' />
          </span>
        )}
      </button>
    </IconTooltip>
  )
}
