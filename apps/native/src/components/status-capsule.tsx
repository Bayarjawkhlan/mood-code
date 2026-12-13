import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Txt } from '@/components/text'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function StatusCapsule({ onPress }: { onPress: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const status = useConnection((state) => state.status)
  const ready = useConnection((state) => state.hello?.desktopReady ?? true)
  const { label, color } =
    status.kind === 'connected'
      ? ready
        ? { label: status.route === 'tailscale' ? 'Tailscale' : t`Connected`, color: theme.success }
        : { label: t`Starting`, color: theme.warning }
      : status.kind === 'connecting'
        ? { label: t`Connecting`, color: theme.warning }
        : status.kind === 'offline'
          ? { label: t`Offline`, color: theme.danger }
          : { label: t`Not paired`, color: theme.textTertiary }
  return (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      accessibilityRole='button'
      accessibilityLabel={t`Connection: ${label}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 8,
        height: 22,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        opacity: pressed ? 0.6 : 1
      })}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Txt variant='label' weight='medium' tone='secondary'>
        {label}
      </Txt>
    </Pressable>
  )
}
