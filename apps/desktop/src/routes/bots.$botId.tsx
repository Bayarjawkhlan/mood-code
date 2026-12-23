import { Trans } from '@lingui/react/macro'
import { createFileRoute } from '@tanstack/react-router'
import { BotAccess } from '@/features/bots/components/bot-access'
import { BotChat } from '@/features/bots/components/bot-chat'
import { BotHome } from '@/features/bots/components/bot-home'
import { BotSettings } from '@/features/bots/components/bot-settings'
import { BotSidebar } from '@/features/bots/components/bot-sidebar'
import { BotSoul } from '@/features/bots/components/bot-soul'
import { BotTriggers } from '@/features/bots/components/bot-triggers'
import { useBots } from '@/features/bots/store'
import { useNow } from '@/hooks/use-now'

const NOW_TICK_MS = 30_000

export const Route = createFileRoute('/bots/$botId')({ component: Page })

function Page() {
  const { botId } = Route.useParams()

  const bot = useBots((state) => state.bots.find((item) => item.id === botId) ?? null)
  const isLoaded = useBots((state) => state.isLoaded)
  const section = useBots((state) => state.sections[botId] ?? 'home')

  const now = useNow(NOW_TICK_MS)

  if (!bot) {
    return (
      <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
        {isLoaded ? <Trans>This bot no longer exists.</Trans> : null}
      </div>
    )
  }

  return (
    <div className='flex h-full min-w-0 bg-background'>
      <BotSidebar bot={bot} section={section} now={now} />
      <div className='min-w-0 flex-1'>
        {section === 'home' ? <BotHome bot={bot} now={now} /> : null}
        {section === 'chat' ? <BotChat bot={bot} /> : null}
        {section === 'triggers' ? <BotTriggers bot={bot} now={now} /> : null}
        {section === 'access' ? <BotAccess bot={bot} now={now} /> : null}
        {section === 'soul' ? <BotSoul bot={bot} /> : null}
        {section === 'settings' ? <BotSettings key={bot.id} bot={bot} /> : null}
      </div>
    </div>
  )
}
