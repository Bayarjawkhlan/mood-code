import type { ReactNode } from 'react'

import { View } from 'react-native'

import { router } from 'expo-router'

import { StatusCapsule } from '@/components/status-capsule'
import { Txt } from '@/components/text'
import { DrawerButton } from '@/features/drawer/drawer-button'

export function PageHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 }}>
      <DrawerButton />
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Txt
          variant='brand'
          weight='semibold'
          numberOfLines={1}
          maxFontSizeMultiplier={1.4}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          accessibilityRole='header'
          style={{ flexShrink: 1, letterSpacing: -0.4 }}
        >
          {title}
        </Txt>
        <StatusCapsule onPress={() => router.push('/settings/environments', { withAnchor: true })} />
      </View>
      {right}
    </View>
  )
}
