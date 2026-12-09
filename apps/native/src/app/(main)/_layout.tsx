import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'

import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

export default function MainTabs() {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <NativeTabs tintColor={theme.tint} labelStyle={{ fontFamily: FONTS.medium }} minimizeBehavior='never'>
      <NativeTabs.Trigger name='index'>
        <NativeTabs.Trigger.Label>{t`Threads`}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf='bubble.left.and.text.bubble.right' md='forum' />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name='pulls'>
        <NativeTabs.Trigger.Label>{t`Pulls`}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf='arrow.triangle.pull' md='merge' />
      </NativeTabs.Trigger>
      {/* iOS 26 draws a search-role tab as its own round button; disabled, its press only fires tabPress. */}
      <NativeTabs.Trigger name='new' role='search' disabled listeners={{ tabPress: () => router.push('/new-thread') }}>
        <NativeTabs.Trigger.Label>{t`New thread`}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf='square.and.pencil' md='edit_square' />
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
