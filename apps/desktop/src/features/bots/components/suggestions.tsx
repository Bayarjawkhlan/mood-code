import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { useDateFormat } from '@/lib/dates'
import type { Bot } from '@/lib/ipc'
import { ArrowUpRightIcon, LightbulbIcon } from 'lucide-react'
import { lookLabel } from '../look-labels'
import { lookNow, stopLooking } from '../look-runner'
import { useBots } from '../store'
import type { Look, Suggestion } from '../types'
import { dismissSuggestion, startSuggestion } from '../utils'

const NO_SUGGESTIONS: ReadonlyArray<Suggestion> = []
const NO_LOOKS: ReadonlyArray<Look> = []

export const Suggestions = ({ bot, now }: { bot: Bot; now: number }) => {
  const all = useBots((state) => state.suggestions[bot.id] ?? NO_SUGGESTIONS)
  const looks = useBots((state) => state.looks[bot.id] ?? NO_LOOKS)
  const setSection = useBots((state) => state.setSection)
  const markSuggestionsSeen = useBots((state) => state.markSuggestionsSeen)
  useDateFormat()

  useEffect(() => {
    if (all.length > 0) markSuggestionsSeen(bot.id)
  }, [all, bot.id, markSuggestionsSeen])

  const [last] = looks
  const open = all.filter((suggestion) => suggestion.state === 'open')
  const isLooking = last?.status === 'running'
  const { enabled, everyHours } = bot.lookAround
  return (
    <section className='flex flex-col gap-2'>
      <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
        <h2 className='label'>
          <Trans>Suggestions</Trans> {open.length > 0 ? open.length : null}
        </h2>
        <span className='min-w-0 flex-1 text-[12px] text-muted-foreground'>
          {last ? lookLabel(last, all, now) : enabled ? <Trans>Has not looked around yet</Trans> : null}
        </span>
        {isLooking ? (
          <Button size='xs' variant='ghost' onClick={() => stopLooking(bot.id)}>
            <Trans>Stop</Trans>
          </Button>
        ) : (
          <Button size='xs' variant='ghost' onClick={() => lookNow(bot.id)}>
            <Trans>Look now</Trans>
          </Button>
        )}
      </div>
      {open.length === 0 ? (
        <p className='text-[13px] text-muted-foreground'>
          {enabled ? (
            bot.paused ? (
              <Trans>Looking around is paused with the bot.</Trans>
            ) : (
              <Trans>
                Nothing open. It looks again at most every {everyHours} hours, and only when something changed.
              </Trans>
            )
          ) : (
            <Trans>
              Look around is off.{' '}
              <button type='button' className='path-link' onClick={() => setSection(bot.id, 'settings')}>
                Turn it on in Settings
              </button>{' '}
              and it suggests work by itself, read-only.
            </Trans>
          )}
        </p>
      ) : (
        <ul className='flex flex-col border-t border-line'>
          {open.map((suggestion) => (
            <SuggestionRow key={suggestion.id} bot={bot} suggestion={suggestion} />
          ))}
        </ul>
      )}
    </section>
  )
}

const SuggestionRow = ({ bot, suggestion }: { bot: Bot; suggestion: Suggestion }) => {
  const { t } = useLingui()

  const { title, link } = suggestion
  return (
    <li className='flex items-start gap-3 border-b border-line py-2.5'>
      <LightbulbIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-muted-foreground' />
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <h3 className='text-[13px] font-medium wrap-anywhere'>{title}</h3>
        <p className='text-[12.5px] wrap-anywhere text-fg2'>{suggestion.why}</p>
        {link === null ? null : (
          <button
            type='button'
            title={link}
            onClick={() => void openUrl(link)}
            className='flex w-fit max-w-full items-center gap-1 text-[12px] text-signal hover:underline'
          >
            <span className='truncate font-mono'>{link.replace(/^https:\/\//, '')}</span>
            <ArrowUpRightIcon aria-hidden className='size-3 shrink-0' />
          </button>
        )}
      </div>
      <div className='flex shrink-0 gap-1.5'>
        <Button
          size='xs'
          variant='ghost'
          aria-label={t`Dismiss ${title}`}
          onClick={() => dismissSuggestion(bot.id, suggestion.id)}
        >
          <Trans context='suggestion'>Dismiss</Trans>
        </Button>
        <Button
          size='xs'
          variant='secondary'
          title={t`Opens a new chat with the request ready to send`}
          onClick={() => startSuggestion(bot, suggestion)}
        >
          <Trans>Start</Trans>
        </Button>
      </div>
    </li>
  )
}
