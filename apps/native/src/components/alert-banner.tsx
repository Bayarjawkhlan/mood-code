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
import { useTheme } from '@/theme/use-theme'

const VISIBLE_MS = 5000

export function AlertBanner() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const alert = useAlerts((state) => state.alert)

  useEffect(() => {
    if (!alert) return
    const timer = setTimeout(() => dismissAlert(alert.id), VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [alert])

  if (!alert) return null

  const open = () => {
    dismissAlert(alert.id)
    router.push({ pathname: '/thread/[threadId]', params: { threadId: alert.threadId } })
  }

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
        accessibilityHint={t`Opens the thread`}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      >
        <Glass interactive style={{ borderRadius: 22, borderCurve: 'continuous' }}>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 }}
          >
            <Icon
              name={alert.kind === 'needsInput' ? 'approval' : 'checkCircle'}
              size={20}
              color={alert.kind === 'needsInput' ? theme.warning : theme.success}
            />
            <View style={{ flex: 1 }}>
              <Txt variant='meta' weight='semibold' numberOfLines={1}>
                {alert.title}
              </Txt>
              <Txt variant='caption' tone='secondary' numberOfLines={1}>
                {alert.kind === 'needsInput' ? t`Needs your answer` : t`Finished its turn`}
              </Txt>
            </View>
          </View>
        </Glass>
      </Pressable>
    </Animated.View>
  )
}
