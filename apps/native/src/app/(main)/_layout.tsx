import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_INBOX, CAPABILITY_SCHEDULES } from '@mood-code/protocol'
import { router } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'

import { badgeText } from '@/features/inbox/utils'
import { useKnownCapability } from '@/stores/connection'
import { useInbox } from '@/stores/inbox'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

export default function MainTabs() {
  const theme = useTheme()
  const { t } = useLingui()
  const hasInbox = useKnownCapability(CAPABILITY_INBOX)
  const hasSchedules = useKnownCapability(CAPABILITY_SCHEDULES)
  const badge = useInbox((state) => badgeText(state.inbox?.count ?? 0))
  return (
    <NativeTabs tintColor={theme.tint} labelStyle={{ fontFamily: FONTS.medium }} minimizeBehavior='never'>
      <NativeTabs.Trigger name='index'>
        <NativeTabs.Trigger.Label>{t`Threads`}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf='bubble.left.and.text.bubble.right' md='forum' />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name='inbox' hidden={!hasInbox}>
        <NativeTabs.Trigger.Label>{t`Inbox`}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf='tray' md='inbox' />
        <NativeTabs.Trigger.Badge hidden={badge === null}>{badge ?? undefined}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name='schedules' hidden={!hasSchedules}>
        <NativeTabs.Trigger.Label>{t`Automations`}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf='clock.arrow.circlepath' md='schedule' />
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
