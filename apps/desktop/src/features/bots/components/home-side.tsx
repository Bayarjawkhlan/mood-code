import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { formatWhen } from '@/features/schedules/labels'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useDateFormat } from '@/lib/dates'
import type { Bot, StarterTrigger } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ActivityIcon, ArrowRightIcon, ClockIcon, XIcon } from 'lucide-react'
import { HOME_TRIGGERS_SHOWN } from '../constants'
import { starterWhenLabel } from '../starter-labels'
import { useBots } from '../store'
import { dropStarter, triggerWhenLabel, useNextRuns } from '../utils'
import { SourceTag } from './source-tag'

export const ReachFrom = ({ bot }: { bot: Bot }) => {
  const status = useBots((state) => state.github[bot.id] ?? null)
  const setSection = useBots((state) => state.setSection)

  const isListening = bot.github.enabled && bot.github.repos.length > 0 && !bot.paused
  const repos = bot.github.repos.join(', ')
  const isBad = status?.state === 'error' || status?.state === 'signedOut'
  return (
    <aside className='flex flex-col gap-2'>
      <h2 className='label'>
        <Trans>Reach it from</Trans>
      </h2>
      <ul className='flex flex-col border-t border-line text-[13px]'>
        <li className='flex h-9 items-center gap-2.5 border-b border-line'>
          <SourceTag tag='CH' />
          <span className='flex-1'>
            <Trans>Chat</Trans>
          </span>
          <span aria-hidden className='size-1.5 rounded-full bg-ok' />
        </li>
        <li className='flex min-h-9 items-center gap-2.5 border-b border-line py-1.5'>
          <SourceTag tag='GH' />
          <span className='flex min-w-0 flex-1 flex-col'>
            <Trans>GitHub</Trans>
            {isListening ? (
              <span className='truncate font-mono text-[11px] text-muted-foreground'>{repos}</span>
            ) : (
              <span className='text-[11.5px] text-muted-foreground'>
                <Trans>Off</Trans>
              </span>
            )}
          </span>
          <span
            aria-hidden
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              !isListening && 'bg-line2',
              isListening && isBad && 'bg-bad',
              isListening && !isBad && status?.state === 'rateLimited' && 'bg-warn',
              isListening && !isBad && status?.state !== 'rateLimited' && 'bg-ok'
            )}
          />
        </li>
      </ul>
      <button
        type='button'
        onClick={() => setSection(bot.id, 'access')}
        className='flex w-fit items-center gap-1 text-[12.5px] text-fg2 underline-offset-2 focus-ring hover:underline'
      >
        <Trans>Access and who can ask</Trans>
        <ArrowRightIcon aria-hidden className='size-3.5' />
      </button>
    </aside>
  )
}

export const HomeTriggers = ({ bot, now }: { bot: Bot; now: number }) => {
  const nextRuns = useNextRuns(bot)
  const setSection = useBots((state) => state.setSection)
  const openTrigger = useBots((state) => state.openTrigger)
  useDateFormat()

  const handleTurnOn = (starter: StarterTrigger) => {
    openTrigger(bot.id, { kind: 'new', starter })
    setSection(bot.id, 'triggers')
  }

  const handleOpen = (triggerId: string | null) => {
    openTrigger(bot.id, triggerId === null ? null : { kind: 'trigger', id: triggerId })
    setSection(bot.id, 'triggers')
  }

  const shown = [...bot.triggers]
    .sort((a, b) => (nextRuns[a.id] ?? Number.POSITIVE_INFINITY) - (nextRuns[b.id] ?? Number.POSITIVE_INFINITY))
    .slice(0, HOME_TRIGGERS_SHOWN)
  const starters = bot.starterTriggers
  return (
    <aside className='flex flex-col gap-2'>
      <h2 className='label'>
        <Trans>Triggers</Trans>
      </h2>
      {shown.length === 0 && starters.length === 0 ? (
        <p className='text-[13px] text-muted-foreground'>
          <Trans>
            None yet. A trigger starts work at a set time or when something happens on GitHub, Linear or Slack.
          </Trans>
        </p>
      ) : shown.length === 0 ? null : (
        <ul className='flex flex-col border-t border-line'>
          {shown.map((trigger) => {
            const Icon = trigger.when.type === 'schedule' ? ClockIcon : ActivityIcon
            const nextAt = nextRuns[trigger.id]
            const next = nextAt === undefined ? null : formatWhen(nextAt, now)
            const when = triggerWhenLabel(trigger, bot.handle)
            return (
              <li key={trigger.id} className='border-b border-line'>
                <button
                  type='button'
                  onClick={() => handleOpen(trigger.id)}
                  className='flex w-full items-start gap-2.5 py-2.5 text-left focus-ring hover:bg-raise/60'
                >
                  <Icon aria-hidden className='mt-0.5 size-4 shrink-0 text-muted-foreground' />
                  <span className='flex min-w-0 flex-col gap-0.5'>
                    <span className='truncate text-[13px]'>{trigger.name}</span>
                    <span className='truncate text-[12px] text-muted-foreground'>
                      {trigger.proposal ? (
                        <span className='text-warn'>
                          <Trans>Waits for your approval</Trans>
                        </span>
                      ) : next === null ? (
                        bot.paused ? (
                          <Trans>{when} · paused with the bot</Trans>
                        ) : !trigger.enabled ? (
                          <Trans>{when} · off</Trans>
                        ) : trigger.when.type !== 'schedule' ? (
                          <Trans>{when} · watching</Trans>
                        ) : (
                          when
                        )
                      ) : (
                        <Trans>
                          {when} · next {next}
                        </Trans>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {starters.length > 0 ? (
        <div className='flex flex-col gap-1.5 pb-1'>
          <p className='text-[12px] text-muted-foreground'>
            <Trans>Came with the bot and still off. Nothing runs before you save it.</Trans>
          </p>
          <ul className='flex flex-col border-t border-line'>
            {starters.map((starter, index) => (
              <StarterRow key={index} bot={bot} starter={starter} onTurnOn={() => handleTurnOn(starter)} />
            ))}
          </ul>
        </div>
      ) : null}
      <button
        type='button'
        onClick={() => handleOpen(null)}
        className='flex w-fit items-center gap-1 text-[12.5px] text-fg2 underline-offset-2 focus-ring hover:underline'
      >
        <Trans>All triggers</Trans>
        <ArrowRightIcon aria-hidden className='size-3.5' />
      </button>
    </aside>
  )
}

type StarterRowProps = { bot: Bot; starter: StarterTrigger; onTurnOn: () => void }

const StarterRow = ({ bot, starter, onTurnOn }: StarterRowProps) => {
  const { t } = useLingui()

  const name = starter.name
  return (
    <li className='flex items-center gap-1.5 border-b border-line py-2'>
      <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <span className='truncate text-[13px] text-fg2'>{name}</span>
        <span className='truncate text-[12px] text-muted-foreground'>{starterWhenLabel(starter.when)}</span>
      </span>
      <Button size='xs' variant='secondary' aria-label={t`Turn on ${name}`} onClick={onTurnOn}>
        <Trans>Turn on…</Trans>
      </Button>
      <IconTooltip label={t`Remove`}>
        <button
          type='button'
          aria-label={t`Remove ${name}`}
          onClick={() => void dropStarter(bot.id, starter)}
          className='icon-action'
        >
          <XIcon />
        </button>
      </IconTooltip>
    </li>
  )
}
