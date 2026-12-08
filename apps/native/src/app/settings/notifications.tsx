import { useLingui } from '@lingui/react/macro'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { setSettings } from '@/connection/session'
import { Footnote, SwitchRow } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { useConnection } from '@/stores/connection'

export default function NotificationsScreen() {
  const { t } = useLingui()
  const approvals = useConnection((state) => state.settings.alertApprovals)
  const finished = useConnection((state) => state.settings.alertFinished)

  return (
    <SettingsPage title={t`Notifications`}>
      <SectionHeader title={t`In-app alerts`} />
      <GroupCard>
        <SwitchRow
          icon='approval'
          label={t`Needs your answer`}
          description={t`A thread asks for an approval or an answer.`}
          value={approvals}
          separator
          onChange={(value) => setSettings({ alertApprovals: value })}
        />
        <SwitchRow
          icon='checkCircle'
          label={t`Turn finished`}
          description={t`A running thread finishes its turn.`}
          value={finished}
          onChange={(value) => setSettings({ alertFinished: value })}
        />
      </GroupCard>
      <Footnote>
        {t`Alerts show at the top of the screen while Mood Code is open and connected to the desktop, for threads you are not looking at. There are no push notifications: when the app is closed, nothing arrives.`}
      </Footnote>
    </SettingsPage>
  )
}
