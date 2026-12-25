import { Pressable, type StyleProp, View, type ViewStyle } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import Animated from 'react-native-reanimated'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { forgetDesktop, reconnectNow } from '@/connection/session'
import { showActions } from '@/lib/action-sheet'
import { appear, disappear, reflow } from '@/lib/motion'
import { useActiveDesktop, useConnection } from '@/stores/connection'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function OfflineBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  const theme = useTheme()
  const { t } = useLingui()
  const status = useConnection((state) => state.status)
  const desktop = useActiveDesktop()
  if (status.kind !== 'offline' || !desktop) return null
  const name = desktop.machineName
  return (
    <Animated.View
      entering={appear}
      exiting={disappear}
      layout={reflow}
      style={[
        {
          marginHorizontal: 17,
          marginTop: 12,
          padding: 14,
          gap: 10,
          borderRadius: RADIUS,
          backgroundColor: status.problem === 'unpaired' ? theme.warningSurface : theme.surfaceGroup
        },
        style
      ]}
    >
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Icon name={status.problem === 'unreachable' ? 'wifiOff' : 'warning'} size={18} color={theme.textSecondary} />
        <Txt variant='meta' tone='secondary' selectable style={{ flex: 1 }}>
          {status.message}
        </Txt>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
        {status.problem === 'unpaired' ? (
          <Pressable
            onPress={() =>
              showActions(
                t`Remove ${name}?`,
                [{ label: t`Remove desktop`, destructive: true, onPress: () => void forgetDesktop(desktop.id) }],
                t`The phone forgets this desktop. Remove this phone in its Settings → Devices too, or it can keep sending notifications here.`
              )
            }
            hitSlop={8}
          >
            <Txt variant='meta' weight='semibold' tone='danger'>
              <Trans>Remove</Trans>
            </Txt>
          </Pressable>
        ) : null}
        <Pressable onPress={reconnectNow} hitSlop={8}>
          <Txt variant='meta' weight='semibold' tone='tint'>
            <Trans>Retry now</Trans>
          </Txt>
        </Pressable>
      </View>
    </Animated.View>
  )
}
