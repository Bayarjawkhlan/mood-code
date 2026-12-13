import { useEffect, useState } from 'react'

import { ActivityIndicator, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { getLocales } from 'expo-localization'
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition'

import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { setSettings } from '@/connection/session'
import { languageName } from '@/features/settings/languages'
import { ChoiceRow, Footnote } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { dictationLocale } from '@/lib/dictation-locale'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

type Language = { tag: string; name: string }

async function recognizerLanguages(): Promise<{ languages: Language[]; phoneTag: string | null }> {
  const { locales, installedLocales } = await ExpoSpeechRecognitionModule.getSupportedLocales({})
  const tags = [...new Set([...installedLocales, ...locales])]
  const phoneTag = getLocales()[0]?.languageTag
  return {
    languages: tags.map((tag) => ({ tag, name: languageName(tag) })).sort((a, b) => a.name.localeCompare(b.name)),
    phoneTag: phoneTag ? (dictationLocale(phoneTag, tags) ?? phoneTag) : null
  }
}

export default function MicrophoneScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const language = useConnection((state) => state.settings.dictationLanguage)
  const [languages, setLanguages] = useState<Language[] | null>(null)
  const [phoneTag, setPhoneTag] = useState<string | null>(getLocales()[0]?.languageTag ?? null)

  useEffect(() => {
    recognizerLanguages()
      .then((result) => {
        setLanguages(result.languages)
        setPhoneTag(result.phoneTag)
      })
      .catch(() => setLanguages([]))
  }, [])

  const phoneName = phoneTag ? languageName(phoneTag) : null

  return (
    <SettingsPage title={t`Microphone`}>
      <SectionHeader title={t`Transcribes on`} />
      <GroupCard>
        <GroupRow icon='mic' label={t`This phone`} value={t`Speech recognition`} />
      </GroupCard>
      <Footnote>
        {t`Dictation in the composer uses the phone’s own speech recognition. The desktop does not offer transcription to the phone yet; when it does, the choice appears here.`}
      </Footnote>

      <SectionHeader title={t`Dictation language`} />
      <GroupCard>
        <ChoiceRow
          label={t`Phone language`}
          description={phoneName ?? undefined}
          selected={language === null}
          separator={languages !== null && languages.length > 0}
          onSelect={() => setSettings({ dictationLanguage: null })}
        />
        {languages === null ? (
          <View style={{ padding: 16 }}>
            <ActivityIndicator color={theme.textSecondary} accessibilityLabel={t`Loading languages…`} />
          </View>
        ) : (
          languages.map((option, index) => (
            <ChoiceRow
              key={option.tag}
              label={option.name}
              description={option.name === option.tag ? undefined : option.tag}
              selected={language === option.tag}
              separator={index < languages.length - 1}
              onSelect={() => setSettings({ dictationLanguage: option.tag })}
            />
          ))
        )}
      </GroupCard>
    </SettingsPage>
  )
}
