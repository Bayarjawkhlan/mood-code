import { useLingui } from '@lingui/react/macro'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { setSettings } from '@/connection/session'
import { SwitchRow } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { useConnection } from '@/stores/connection'

export default function ThreadBehaviorScreen() {
  const { t } = useLingui()
  const confirmSettle = useConnection((state) => state.settings.confirmSettle)
  const openLastThread = useConnection((state) => state.settings.openLastThread)

  return (
    <SettingsPage title={t`Thread behavior`}>
      <SectionHeader title={t`Actions`} />
      <GroupCard>
        <SwitchRow
          label={t`Confirm before settling`}
          description={t`Ask before a swipe or an action settles a thread.`}
          value={confirmSettle}
          onChange={(value) => setSettings({ confirmSettle: value })}
        />
      </GroupCard>

      <SectionHeader title={t`Launch`} />
      <GroupCard>
        <SwitchRow
          label={t`Open the last thread`}
          description={t`Start where you left off instead of on the thread list.`}
          value={openLastThread}
          onChange={(value) => setSettings({ openLastThread: value })}
        />
      </GroupCard>
    </SettingsPage>
  )
}
