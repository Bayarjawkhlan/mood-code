import { Trans, useLingui } from '@lingui/react/macro'

import { GroupCard, GroupRow } from '@/components/grouped'
import { Footnote } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'

const LIBRARIES: [name: string, license: string][] = [
  ['React Native', 'MIT'],
  ['React', 'MIT'],
  ['Expo and Expo modules', 'MIT'],
  ['Expo Router', 'MIT'],
  ['React Native Screens', 'MIT'],
  ['React Native Reanimated', 'MIT'],
  ['React Native Gesture Handler', 'MIT'],
  ['React Native WebView', 'MIT'],
  ['Expo UI', 'MIT'],
  ['Lingui', 'MIT'],
  ['React Native Safe Area Context', 'MIT'],
  ['xterm.js', 'MIT'],
  ['Lezer parsers', 'MIT'],
  ['three.js', 'MIT'],
  ['Mermaid', 'MIT'],
  ['react-markdown and remark-gfm', 'MIT'],
  ['TweetNaCl.js', 'Unlicense'],
  ['Zustand', 'MIT'],
  ['React Native SVG', 'MIT'],
  ['IBM Plex Sans and IBM Plex Mono', 'SIL Open Font License 1.1']
]

export default function LicensesScreen() {
  const { t } = useLingui()
  return (
    <SettingsPage title={t`Licenses`}>
      <GroupCard style={{ marginTop: 8 }}>
        {LIBRARIES.map(([name, license]) => (
          <GroupRow key={name} label={name} value={license} />
        ))}
      </GroupCard>
      <Footnote>
        <Trans>
          Mood Code is built on these open source projects. Their full license texts ship with their packages.
        </Trans>
      </Footnote>
    </SettingsPage>
  )
}
