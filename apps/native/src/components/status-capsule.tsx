import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Txt } from '@/components/text'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function useConnectionLabel() {
  const theme = useTheme()
  const { t } = useLingui()
  const status = useConnection((state) => state.status)
  const ready = useConnection((state) => state.hello?.desktopReady ?? true)
  switch (status.kind) {
    case 'connected':
      if (!ready) return { label: t`Starting`, color: theme.warning }
      return { label: status.route === 'tailscale' ? 'Tailscale' : t`Connected`, color: theme.success }
    case 'connecting':
      return { label: t`Connecting`, color: theme.warning }
    case 'offline':
      return { label: t`Offline`, color: theme.danger }
    case 'idle':
      return { label: t`Not paired`, color: theme.textTertiary }
  }
}

export function StatusCapsule({ onPress }: { onPress: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { label, color } = useConnectionLabel()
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
        minHeight: 22,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        opacity: pressed ? 0.6 : 1
      })}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Txt variant='label' weight='medium' tone='secondary' maxFontSizeMultiplier={1.2}>
        {label}
      </Txt>
    </Pressable>
  )
}
