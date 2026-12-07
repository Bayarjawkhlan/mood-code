import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { Icon, type IconName } from '@/components/icon'
import { useTheme } from '@/theme/use-theme'

const LIQUID_GLASS = isLiquidGlassAvailable()

type GlassProps = { style?: StyleProp<ViewStyle>; children?: ReactNode; interactive?: boolean }

export function Glass({ style, children, interactive }: GlassProps) {
  const theme = useTheme()
  if (LIQUID_GLASS) {
    const radius = StyleSheet.flatten(style)?.borderRadius ?? 0
    // Liquid glass over a near-white page has no visible edge, so a hairline and soft shadow outline it.
    return (
      <View style={[style, { boxShadow: theme.shadow, backgroundColor: 'transparent' }]}>
        <GlassView
          glassEffectStyle="regular"
          isInteractive={interactive}
          style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}
        />
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: 0.5, borderColor: theme.glassBorder }]}
        />
        {children}
      </View>
    )
  }
  return (
    <View
      style={[
        {
          backgroundColor: theme.glass,
          borderWidth: 0.5,
          borderColor: theme.glassBorder,
          boxShadow: theme.shadow
        },
        style
      ]}
    >
      {children}
    </View>
  )
}

type CircleProps = {
  icon: IconName
  onPress: () => void
  size?: number
  label: string
  disabled?: boolean
  color?: string
}

export function GlassCircle({ icon, onPress, size = 44, label, disabled, color }: CircleProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Glass interactive style={{ width: size, height: size, borderRadius: size / 2 }}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={size * 0.45} color={disabled ? theme.textDisabled : (color ?? theme.text)} />
        </View>
      </Glass>
    </Pressable>
  )
}

type CapsuleButton = { icon: IconName; label: string; onPress: () => void; hidden?: boolean }

export function GlassCapsule({ buttons, height = 44 }: { buttons: Array<CapsuleButton>; height?: number }) {
  const theme = useTheme()
  const visible = buttons.filter((button) => !button.hidden)
  return (
    <Glass interactive style={{ height, borderRadius: height / 2, flexDirection: 'row', paddingHorizontal: 6 }}>
      {visible.map((button) => (
        <Pressable
          key={button.label}
          onPress={button.onPress}
          accessibilityRole="button"
          accessibilityLabel={button.label}
          style={({ pressed }) => ({
            width: height + 2,
            height,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.5 : 1
          })}
        >
          <Icon name={button.icon} size={21} color={theme.text} />
        </Pressable>
      ))}
    </Glass>
  )
}
