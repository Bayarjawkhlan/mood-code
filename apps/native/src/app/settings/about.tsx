import { useEffect, useState } from 'react'

import { Trans, useLingui } from '@lingui/react/macro'
import { PROTOCOL_VERSION } from '@mood-code/protocol'
import { router } from 'expo-router'

import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { APP_VERSION } from '@/connection/session'
import { loadDeviceKey } from '@/connection/storage'
import { Footnote } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { keyFingerprint } from '@/lib/fingerprint'
import { useActiveDesktop, useConnection } from '@/stores/connection'

export default function AboutScreen() {
  const { t } = useLingui()
  const hello = useConnection((state) => state.hello)
  const desktop = useActiveDesktop()
  const [fingerprint, setFingerprint] = useState<string | null>(null)

  useEffect(() => {
    void loadDeviceKey().then((key) => (key ? keyFingerprint(key.publicKey).then(setFingerprint) : undefined))
  }, [])

  const desktopVersion = hello?.appVersion ?? desktop?.appVersion ?? null

  return (
    <SettingsPage title={t`About Mood Code`}>
      <SectionHeader title={t`Versions`} />
      <GroupCard>
        <GroupRow icon='info' label={t`This app`} value={APP_VERSION} />
        <GroupRow
          icon='desktop'
          label={desktop?.machineName ?? t`Desktop app`}
          value={desktopVersion ?? t`Not connected`}
        />
        <GroupRow icon='link' label={t`Protocol`} value={`v${PROTOCOL_VERSION}`} />
      </GroupCard>

      <SectionHeader title={t`Security`} />
      <GroupCard>
        <GroupRow
          icon='shield'
          label={t`This phone’s key`}
          value={fingerprint ? `${fingerprint.slice(0, 4)} ${fingerprint.slice(4)}` : '—'}
        />
      </GroupCard>
      <Footnote>
        <Trans>The desktop shows the same code under Settings → Devices.</Trans>
      </Footnote>

      <SectionHeader title={t`Legal`} />
      <GroupCard>
        <GroupRow icon='license' label={t`Licenses`} chevron onPress={() => router.push('/settings/licenses')} />
      </GroupCard>
    </SettingsPage>
  )
}
