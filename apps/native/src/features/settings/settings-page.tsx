import type { ReactNode } from 'react'

import { ScrollView, View, useWindowDimensions } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { SheetHeader } from '@/components/sheet-header'
import { useTheme } from '@/theme/use-theme'

type HeaderProps = { title: string; root?: boolean; right?: ReactNode }

export function SettingsHeader({ title, root, right }: HeaderProps) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <View style={{ backgroundColor: theme.background }}>
      <SheetHeader
        title={title}
        left={root ? undefined : <GlassCircle icon='chevronLeft' label={t`Back`} onPress={() => router.back()} />}
        right={root ? <GlassCircle icon='close' label={t`Close`} onPress={() => router.back()} /> : right}
      />
    </View>
  )
}

type PageProps = HeaderProps & { pinned?: ReactNode; children: ReactNode }

export function SettingsPage({ pinned, children, ...header }: PageProps) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { fontScale } = useWindowDimensions()
  // In the largest text sizes a pinned part would leave no room for the rows below it.
  const isPinned = Boolean(pinned) && fontScale < 1.5
  return (
    <View style={{ flex: 1 }}>
      {/* The header lives inside the ScrollView: a form sheet stretches its ScrollView over any sibling above it. */}
      <ScrollView
        stickyHeaderIndices={[0]}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
      >
        <View style={{ backgroundColor: theme.background, paddingBottom: isPinned ? 12 : 0 }}>
          <SettingsHeader {...header} />
          {isPinned ? pinned : null}
        </View>
        {isPinned ? null : pinned}
        {children}
      </ScrollView>
    </View>
  )
}
