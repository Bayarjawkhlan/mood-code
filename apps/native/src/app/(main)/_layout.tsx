import { useLingui } from '@lingui/react/macro'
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
    </NativeTabs>
  )
}
