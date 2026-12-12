import { Trans, useLingui } from '@lingui/react/macro'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { revealInFinder } from '@/features/files/utils'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import type { Bot } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { PauseIcon, PlayIcon, SettingsIcon } from 'lucide-react'
import { BOT_SECTIONS } from '../constants'
import { useBots } from '../store'
import type { BotSection } from '../types'
import { botRing, botStatusLabel, setBotPaused, useBotNeedsYou, useBotWorking } from '../utils'
import { workersOf } from '../views'
import { BotAvatar } from './bot-avatar'
import { WorkerLine } from './worker-line'

type BotSidebarProps = { bot: Bot; section: BotSection; now: number }

export const BotSidebar = ({ bot, section, now }: BotSidebarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const threads = useWorkspace((state) => state.threads)
  const setSection = useBots((state) => state.setSection)
  const setEditing = useBots((state) => state.setEditing)
  const needsYou = useBotNeedsYou(bot.id)
  const working = useBotWorking(bot.id)

  const workers = workersOf(threads, bot.id)
  return (
    <aside aria-label={t`Bot`} className='flex h-full w-60 shrink-0 flex-col border-r border-line bg-rail'>
      <div className='flex items-center gap-2.5 px-3 py-3'>
        <BotAvatar size='md' />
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
              {item.id === 'access' ? (
                <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>
                  {bot.askers.length + 1}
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
        <div className='flex h-7 items-center gap-2 px-2'>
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
          <Button size='sm' variant='ghost' onClick={() => setEditing(bot.id)}>
            <SettingsIcon data-icon='inline-start' />
            <Trans>Settings</Trans>
          </Button>
        </div>
      </div>
    </aside>
  )
}
