import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'

import { GroupCard, SectionHeader } from '@/components/grouped'
import type { IconName } from '@/components/icon'
import { setSettings } from '@/connection/session'
import { PushSection } from '@/features/push/push-section'
import { Footnote, SwitchRow } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { ALERT_SETTINGS, type AlertKind } from '@/stores/alerts'
import { useConnection } from '@/stores/connection'

const EVENTS: { kind: AlertKind; icon: IconName; label: MessageDescriptor; description: MessageDescriptor }[] = [
  {
    kind: 'needsInput',
    icon: 'approval',
    label: msg`Needs your answer`,
    description: msg`A thread asks for an approval or an answer, or a job waits for you.`
  },
  {
    kind: 'finished',
    icon: 'checkCircle',
    label: msg`Turn finished`,
    description: msg`A running thread finishes its turn.`
  },
  {
    kind: 'failed',
    icon: 'warning',
    label: msg`Turn failed`,
    description: msg`A turn ends with an error.`
  },
  {
    kind: 'usageLimit',
    icon: 'limit',
    label: msg`Usage limit`,
    description: msg`An account runs out, and the thread stops.`
  }
]

export default function NotificationsScreen() {
  const { t } = useLingui()
  const settings = useConnection((state) => state.settings)

  return (
    <SettingsPage title={t`Notifications`}>
      <SectionHeader title={t`Tell me when`} />
      <GroupCard>
        {EVENTS.map(({ kind, icon, label, description }, index) => (
          <SwitchRow
            key={kind}
            icon={icon}
            label={t(label)}
            description={t(description)}
            value={settings[ALERT_SETTINGS[kind]]}
            separator={index < EVENTS.length - 1}
            onChange={(value) => setSettings({ [ALERT_SETTINGS[kind]]: value })}
          />
        ))}
      </GroupCard>
      <Footnote>
        {t`Alerts show at the top of the screen while Mood Code is open and connected, for threads you are not looking at.`}
      </Footnote>
      <PushSection />
    </SettingsPage>
  )
}
