import { View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { BotView } from '@mood-code/protocol'

import { GlassCircleFace } from '@/components/glass'
import { lookAround, messageBot, newBotChat, setBotUnread, setMuted, setPaused } from '@/features/bots/actions'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

export function BotMenu({ bot }: { bot: BotView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const attributes = { disabled: !connected }
  const actions: MenuAction[] = [
    { id: 'message', title: t`Message`, image: 'text.bubble' },
    { id: 'newChat', title: t`New chat`, image: 'plus.bubble', attributes },
    { id: 'look', title: t`Look around now`, image: 'binoculars', attributes },
    {
      id: 'pause',
      title: bot.paused ? t`Resume` : t`Pause`,
      image: bot.paused ? 'play.circle' : 'pause',
      attributes
    },
    { id: 'mute', title: bot.muted ? t`Unmute` : t`Mute`, image: bot.muted ? 'bell' : 'bell.slash', attributes },
    {
      id: 'unread',
      title: bot.unread ? t`Mark as read` : t`Mark as unread`,
      image: bot.unread ? 'envelope.open' : 'envelope.badge',
      attributes
    }
  ]

  const run = (id: string) => {
    switch (id) {
      case 'message':
        return messageBot(bot.id)
      case 'newChat':
        return newBotChat(bot.id)
      case 'look':
        return lookAround(bot)
      case 'pause':
        return setPaused(bot, !bot.paused)
      case 'mute':
        return setMuted(bot, !bot.muted)
      case 'unread':
        return setBotUnread(bot, !bot.unread)
    }
  }

  return (
    <MenuView
      title={bot.name}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => void run(nativeEvent.event)}
    >
      <View accessible accessibilityRole='button' accessibilityLabel={t`Bot actions`}>
        <GlassCircleFace icon='ellipsis' />
      </View>
    </MenuView>
  )
}
