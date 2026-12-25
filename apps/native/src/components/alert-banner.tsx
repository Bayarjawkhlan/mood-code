import { useEffect } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { BotFace } from '@/components/bot-face'
import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { appear, disappear } from '@/lib/motion'
import { openThread } from '@/lib/open-thread'
import { type InAppAlert, dismissAlert, useAlerts } from '@/stores/alerts'
import { useBot } from '@/stores/bots'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const VISIBLE_MS = 5000
// A failure carries the desktop's reason, which takes longer to read.
const FAILURE_VISIBLE_MS = 9000
// Whoever shows it takes it away when the work ends; this is past the longest a command may take.
const WORKING_VISIBLE_MS = 70_000
const VISIBLE: Record<InAppAlert['kind'], number> = {
  needsInput: VISIBLE_MS,
  finished: VISIBLE_MS,
  success: VISIBLE_MS,
  failure: FAILURE_VISIBLE_MS,
  working: WORKING_VISIBLE_MS
}

export function AlertBanner() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const alert = useAlerts((state) => state.alert)
  const chat = alert && 'chat' in alert ? alert.chat : undefined
  const bot = useBot(chat?.botId)

  useEffect(() => {
    if (!alert) return
    const timer = setTimeout(() => dismissAlert(alert.id), VISIBLE[alert.kind])
    return () => clearTimeout(timer)
  }, [alert])

  if (!alert) return null

  const toast = 'message' in alert ? alert : null
  const threadId = alert.kind === 'needsInput' || alert.kind === 'finished' ? alert.threadId : null
  const pullRequest = toast?.pullRequest

  const open = () => {
    dismissAlert(alert.id)
    if (threadId !== null) {
      openThread(threadId)
    } else if (pullRequest) {
      router.push({ pathname: '/pull', params: { repo: pullRequest.repo, number: String(pullRequest.number) } })
    }
  }

  const icon = alert.kind === 'needsInput' ? 'approval' : alert.kind === 'failure' ? 'warning' : 'checkCircle'
  const tone = alert.kind === 'needsInput' ? theme.warning : alert.kind === 'failure' ? theme.danger : theme.success
  const change = alert.kind === 'needsInput' ? t`Needs your answer` : t`Finished its turn`
  const chatName = bot && !chat?.isHome ? alert.title : ''
  const detail = toast ? toast.message : chatName ? `${change} · ${chatName}` : change
  const hint = !toast ? t`Opens the thread` : pullRequest ? t`Opens the pull request` : t`Dismisses the message`

  return (
    <Animated.View
      key={alert.id}
      entering={appear}
      exiting={disappear}
      style={{ position: 'absolute', top: insets.top + 6, left: 12, right: 12 }}
    >
      <Pressable
        onPress={open}
        accessibilityRole='button'
        accessibilityHint={hint}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      >
        <Glass interactive style={{ borderRadius: RADIUS }}>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 }}
          >
            {alert.kind === 'working' ? (
              <StatusRing state='working' decorative />
            ) : bot ? (
              <BotFace face={bot.face} size={28} />
            ) : (
              <Icon name={icon} size={20} color={tone} />
            )}
            <View style={{ flex: 1 }}>
              <Txt variant='meta' weight='semibold' numberOfLines={1}>
                {bot?.name ?? alert.title}
              </Txt>
              <Txt variant='caption' tone='secondary' numberOfLines={alert.kind === 'failure' ? 4 : 2}>
                {detail}
              </Txt>
            </View>
          </View>
        </Glass>
      </Pressable>
    </Animated.View>
  )
}
