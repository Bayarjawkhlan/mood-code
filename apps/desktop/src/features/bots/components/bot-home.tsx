import { Trans } from '@lingui/react/macro'
import { AccessNotches } from '@/components/access-notches'
import { Button } from '@/components/ui/button'
import { useProviders } from '@/features/models/store'
import { providerLabel } from '@/features/models/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { useTranslate } from '@/lib/i18n'
import type { Bot } from '@/lib/ipc'
import { MessageSquareIcon } from 'lucide-react'
import { faceOf } from '../faces'
import { useBots } from '../store'
import { Board } from './board'
import { BotAvatar } from './bot-avatar'
import { HomeRequests } from './home-requests'
import { HomeTriggers, ReachFrom } from './home-side'
import { Suggestions } from './suggestions'

export const BotHome = ({ bot, now }: { bot: Bot; now: number }) => {
  const translate = useTranslate()

  const instance = useProviders((state) => state.instances.find((item) => item.id === bot.instanceId) ?? null)
  const setSection = useBots((state) => state.setSection)

  const level = Math.max(
    0,
    ACCESS_OPTIONS.findIndex((option) => option.id === bot.accessOwner)
  )
  const accessLabel = translate(ACCESS_OPTIONS[level]?.label ?? ACCESS_OPTIONS[0].label)
  const agent = instance ? `${providerLabel(instance.kind)} · ${instance.displayName}` : bot.instanceId
  const name = bot.name
  return (
    <div className='h-full overflow-y-auto'>
      <div className='mx-auto flex max-w-6xl flex-col gap-8 px-8 py-7'>
        <header className='flex items-start gap-4'>
          <BotAvatar face={faceOf(bot)} size='xl' />
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <h1 className='text-lg font-medium'>{name}</h1>
            <p className='text-[13.5px] text-fg2'>
              {bot.purpose ?? (
                <button type='button' className='path-link' onClick={() => setSection(bot.id, 'soul')}>
                  <Trans>Say who {name} is in SOUL.md</Trans>
                </button>
              )}
            </p>
            <p className='flex flex-wrap items-center gap-2 font-mono text-[11.5px] text-muted-foreground'>
              <span>{agent}</span>
              {bot.model ? <span>· {bot.model}</span> : null}
              <span className='flex items-center gap-1.5'>
                <AccessNotches level={level} />
                {accessLabel}
              </span>
              <span>{bot.projects.map((project) => project.name).join(', ')}</span>
            </p>
          </div>
          <Button variant='secondary' onClick={() => setSection(bot.id, 'chat')}>
            <MessageSquareIcon data-icon='inline-start' />
            <Trans>Message {name}</Trans>
          </Button>
        </header>

        <div className='grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]'>
          <div className='flex min-w-0 flex-col gap-8'>
            <HomeRequests bot={bot} />
            <Suggestions bot={bot} now={now} />
            <Board bot={bot} now={now} />
          </div>
          <div className='flex flex-col gap-8'>
            <ReachFrom bot={bot} />
            <HomeTriggers bot={bot} now={now} />
          </div>
        </div>
      </div>
    </div>
  )
}
