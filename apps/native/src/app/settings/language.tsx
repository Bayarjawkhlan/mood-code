import { useLingui } from '@lingui/react/macro'

import { GroupCard } from '@/components/grouped'
import { setLanguage } from '@/connection/session'
import { LANGUAGE_NAMES } from '@/features/settings/languages'
import { ChoiceRow } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { useConnection } from '@/stores/connection'

export default function LanguageScreen() {
  const { t } = useLingui()
  const language = useConnection((state) => state.settings.language)
  return (
    <SettingsPage title={t`Language`}>
      <GroupCard style={{ marginTop: 8 }}>
        <ChoiceRow
          label={t`Match system`}
          selected={language === 'system'}
          separator
          onSelect={() => setLanguage('system')}
        />
        <ChoiceRow
          label={LANGUAGE_NAMES.en}
          selected={language === 'en'}
          separator
          onSelect={() => setLanguage('en')}
        />
        <ChoiceRow label={LANGUAGE_NAMES.de} selected={language === 'de'} onSelect={() => setLanguage('de')} />
      </GroupCard>
    </SettingsPage>
  )
}
