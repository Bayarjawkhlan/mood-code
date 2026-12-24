import { Trans, useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { faceOf } from '../faces'
import { useBots } from '../store'
import { openBot, triggerWhenLabel } from '../utils'
import { isTriggerLive } from '../views'
import { BotAvatar } from './bot-avatar'

// Bots' schedule triggers run on the Automations engine, so the Automations page lists them too; they are edited on
// the bot's page.
export const BotTriggerCards = () => {
  const { t } = useLingui()
  const navigate = useNavigate()

  const bots = useBots((state) => state.bots)
  const openTrigger = useBots((state) => state.openTrigger)

  const handleOpen = (botId: string, triggerId: string) => {
    openTrigger(botId, { kind: 'trigger', id: triggerId })
    openBot(botId, navigate, 'triggers')
  }

  const rows = bots.flatMap((bot) =>
    bot.triggers.filter((trigger) => trigger.when.type === 'schedule').map((trigger) => ({ bot, trigger }))
  )
  if (rows.length === 0) return null
  return (
    <section
      aria-label={t`Bot triggers`}
      className='flex max-h-[40%] shrink-0 flex-col overflow-y-auto border-t border-line'
    >
      <h2 className='px-5 pt-3 pb-1.5 label'>
        <Trans>Bot triggers</Trans>
      </h2>
      <ul className='flex flex-col'>
        {rows.map(({ bot, trigger }) => {
          const when = triggerWhenLabel(trigger, bot.handle)
          const botName = bot.name
          return (
            <li key={trigger.id}>
              <button
                type='button'
                onClick={() => handleOpen(bot.id, trigger.id)}
                className='flex w-full items-start gap-2.5 py-2.5 pr-3 pl-5 text-left focus-ring hover:bg-raise'
              >
                <BotAvatar face={faceOf(bot)} className='mt-0.5' />
                <span className='flex min-w-0 flex-col gap-0.5'>
                  <span className='truncate text-[13.5px]'>{trigger.name}</span>
                  <span className='truncate font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase'>
                    {isTriggerLive(bot, trigger) ? (
                      <Trans>
                        {botName} · {when}
                      </Trans>
                    ) : trigger.proposal ? (
                      <Trans>{botName} · Waits for your approval</Trans>
                    ) : (
                      <Trans>{botName} · Paused</Trans>
                    )}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
