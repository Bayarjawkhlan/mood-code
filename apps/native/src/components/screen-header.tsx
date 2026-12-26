import type { ReactNode } from 'react'

import { StyleSheet, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { BlurView } from 'expo-blur'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

const HEADER_HEIGHT = 60
// The header keeps its height, so its two lines stop growing before they leave it.
const MAX_SCALE = 1.4

type Props = { title: string; subtitle?: string; left?: ReactNode; leading?: ReactNode; right?: ReactNode }

export function ScreenHeader({ title, subtitle, left, leading, right }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 }}>
      <BlurView
        intensity={40}
        tint={theme.scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
        style={StyleSheet.absoluteFill}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.background, opacity: 0.72 }]} />
      <View
        style={{
          paddingTop: insets.top,
          height: insets.top + HEADER_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 16,
          gap: 12
        }}
      >
        {left ?? <GlassCircle icon='chevronLeft' label={t`Back`} onPress={() => router.back()} />}
        {leading}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt
            variant='navTitle'
            weight='semibold'
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_SCALE}
            accessibilityRole='header'
          >
            {title}
          </Txt>
          {subtitle ? (
            <Txt variant='caption' tone='secondary' numberOfLines={1} maxFontSizeMultiplier={MAX_SCALE}>
              {subtitle}
            </Txt>
          ) : null}
        </View>
        {right}
      </View>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.separator }} />
    </View>
  )
}

export function useHeaderInset() {
  const insets = useSafeAreaInsets()
  return insets.top + HEADER_HEIGHT
}
