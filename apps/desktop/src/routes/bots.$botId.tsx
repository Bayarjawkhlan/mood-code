import { Trans } from '@lingui/react/macro'
import { useEffect } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { BotAccess } from '@/features/bots/components/bot-access'
import { BotChat } from '@/features/bots/components/bot-chat'
import { BotHome } from '@/features/bots/components/bot-home'
import { BotSettings } from '@/features/bots/components/bot-settings'
import { BotSidebar } from '@/features/bots/components/bot-sidebar'
import { BotSoul } from '@/features/bots/components/bot-soul'
import { BotTriggers } from '@/features/bots/components/bot-triggers'
import { LostFolder } from '@/features/bots/components/lost-folder'
import { useBots } from '@/features/bots/store'
import { loadBots } from '@/features/bots/utils'
import { useNow } from '@/hooks/use-now'

const NOW_TICK_MS = 30_000

export const Route = createFileRoute('/bots/$botId')({ component: Page })

function Page() {
  const { botId } = Route.useParams()

  const bot = useBots((state) => state.bots.find((item) => item.id === botId) ?? null)
  const isLoaded = useBots((state) => state.isLoaded)
  const setSection = useBots((state) => state.setSection)
  const section = useBots((state) => state.sections[botId] ?? 'home')

  const now = useNow(NOW_TICK_MS)

  // A folder is lost and put back in Finder, so it is looked for again whenever the window is.
  useEffect(() => {
    void loadBots()
    const handleFocus = () => void loadBots()
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [botId])

  if (!bot) {
    return (
      <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
        {isLoaded ? <Trans>This bot no longer exists.</Trans> : null}
      </div>
    )
  }

  const name = bot.name
  return (
    <div className='flex h-full min-w-0 bg-background'>
      <BotSidebar bot={bot} section={section} now={now} />
      <div className='flex min-w-0 flex-1 flex-col'>
        {bot.folderGone && section !== 'soul' ? (
          <p className='flex items-center gap-3 border-b border-line bg-raise/50 px-6 py-2 text-[12.5px] text-fg2'>
            <span className='min-w-0 flex-1'>
              <Trans>{name}’s folder is gone, so it works without its soul, memory and skills.</Trans>
            </span>
            <Button size='sm' variant='secondary' onClick={() => setSection(bot.id, 'soul')}>
              <Trans>Fix it</Trans>
            </Button>
          </p>
        ) : null}
        <div className='min-h-0 flex-1'>
          {section === 'home' ? <BotHome bot={bot} now={now} /> : null}
          {section === 'chat' ? <BotChat bot={bot} /> : null}
          {section === 'triggers' ? <BotTriggers key={bot.id} bot={bot} now={now} /> : null}
          {section === 'access' ? <BotAccess bot={bot} now={now} /> : null}
          {section === 'soul' && bot.folderGone ? <LostFolder key={bot.id} bot={bot} /> : null}
          {section === 'soul' && !bot.folderGone ? <BotSoul key={bot.id} bot={bot} /> : null}
          {section === 'settings' ? <BotSettings key={bot.id} bot={bot} /> : null}
        </div>
      </div>
    </div>
  )
}
