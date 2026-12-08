import { useLingui } from '@lingui/react/macro'
import { THEME_FAMILIES } from '@mood-code/themes'
import { router } from 'expo-router'

import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { setLanguage } from '@/connection/session'
import { languageName } from '@/features/settings/languages'
import { MenuRow } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import type { Language } from '@/locales/i18n'
import { useActiveDesktop, useConnection } from '@/stores/connection'

export default function SettingsScreen() {
  const { t } = useLingui()
  const desktop = useActiveDesktop()
  const theme = useConnection((state) => state.settings.theme)
  const returnKey = useConnection((state) => state.settings.returnKey)
  const dictationLanguage = useConnection((state) => state.settings.dictationLanguage)
  const language = useConnection((state) => state.settings.language)

  // Language names stay in their own language, so someone stuck in the wrong one can still find theirs.
  const languages: { value: Language; label: string }[] = [
    { value: 'system', label: t`Match system` },
    { value: 'en', label: 'English' },
    { value: 'de', label: 'Deutsch' }
  ]

  return (
    <SettingsPage title={t`Settings`} root>
      <SectionHeader title={t`Connections`} />
      <GroupCard>
        <GroupRow
          icon='network'
          label={t`Environments`}
          value={desktop?.machineName}
          chevron
          onPress={() => router.push('/settings/environments')}
        />
        <GroupRow icon='bell' label={t`Notifications`} chevron onPress={() => router.push('/settings/notifications')} />
      </GroupCard>

      <SectionHeader title={t`Interface`} />
      <GroupCard>
        <GroupRow
          icon='palette'
          label={t`Appearance`}
          value={THEME_FAMILIES.find((family) => family.id === theme)?.label}
          chevron
          onPress={() => router.push('/settings/appearance')}
        />
        <GroupRow
          icon='keyboard'
          label={t`Keyboard`}
          value={returnKey === 'send' ? t`Send message` : t`Insert new line`}
          chevron
          onPress={() => router.push('/settings/keyboard')}
        />
        <GroupRow
          icon='mic'
          label={t`Microphone`}
          value={dictationLanguage ? languageName(dictationLanguage) : t`Phone language`}
          chevron
          onPress={() => router.push('/settings/microphone')}
        />
        <MenuRow icon='globe' label={t`Language`} options={languages} value={language} onChange={setLanguage} />
      </GroupCard>

      <SectionHeader title={t`Projects and threads`} />
      <GroupCard>
        <GroupRow icon='stack' label={t`Organization`} chevron onPress={() => router.push('/settings/organization')} />
        <GroupRow
          icon='bubble'
          label={t`Thread behavior`}
          chevron
          onPress={() => router.push('/settings/thread-behavior')}
        />
        <GroupRow
          icon='archive'
          label={t`Archived threads`}
          chevron
          onPress={() => router.push('/settings/archived')}
        />
      </GroupCard>

      <SectionHeader title={t`Server settings`} />
      <GroupCard>
        <GroupRow
          icon='person'
          label={t`Provider accounts`}
          chevron
          onPress={() => router.push('/settings/provider-accounts')}
        />
        <GroupRow
          icon='newThread'
          label={t`New threads`}
          chevron
          onPress={() => router.push('/settings/new-threads')}
        />
        <GroupRow
          icon='branch'
          label={t`Source control`}
          chevron
          onPress={() => router.push('/settings/source-control')}
        />
        <GroupRow
          icon='agentBehavior'
          label={t`Agent behavior`}
          chevron
          onPress={() => router.push('/settings/agent-behavior')}
        />
        <GroupRow icon='wrench' label={t`Maintenance`} chevron onPress={() => router.push('/settings/maintenance')} />
      </GroupCard>

      <SectionHeader title={t`App`} />
      <GroupCard>
        <GroupRow icon='chart' label={t`Usage`} chevron onPress={() => router.push('/settings/usage')} />
        <GroupRow icon='info' label={t`About Mood Code`} chevron onPress={() => router.push('/settings/about')} />
      </GroupCard>
    </SettingsPage>
  )
}
