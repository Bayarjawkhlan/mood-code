import { useEffect } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { appear, disappear } from '@/lib/motion'
import { dismissAlert, useAlerts } from '@/stores/alerts'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const VISIBLE_MS = 5000
// A failure carries the desktop's reason, which takes longer to read.
const FAILURE_VISIBLE_MS = 9000

export function AlertBanner() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const alert = useAlerts((state) => state.alert)

  useEffect(() => {
    if (!alert) return
    const timer = setTimeout(() => dismissAlert(alert.id), alert.kind === 'failure' ? FAILURE_VISIBLE_MS : VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [alert])

  if (!alert) return null

  const toast = alert.kind === 'success' || alert.kind === 'failure' ? alert : null
  const threadId = alert.kind === 'needsInput' || alert.kind === 'finished' ? alert.threadId : null
  const pullRequest = toast?.pullRequest

  const open = () => {
    dismissAlert(alert.id)
    if (threadId !== null) {
      router.push({ pathname: '/thread/[threadId]', params: { threadId } })
    } else if (pullRequest) {
      router.push({ pathname: '/pull', params: { repo: pullRequest.repo, number: String(pullRequest.number) } })
    }
  }

  const icon = alert.kind === 'needsInput' ? 'approval' : alert.kind === 'failure' ? 'warning' : 'checkCircle'
  const tone = alert.kind === 'needsInput' ? theme.warning : alert.kind === 'failure' ? theme.danger : theme.success
  const detail = toast ? toast.message : alert.kind === 'needsInput' ? t`Needs your answer` : t`Finished its turn`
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
            <Icon name={icon} size={20} color={tone} />
            <View style={{ flex: 1 }}>
              <Txt variant='meta' weight='semibold' numberOfLines={1}>
                {alert.title}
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
