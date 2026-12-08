import { ScrollView } from 'react-native'

import { Trans } from '@lingui/react/macro'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GroupCard, GroupRow } from '@/components/grouped'
import { Txt } from '@/components/text'

const LIBRARIES: [name: string, license: string][] = [
  ['React Native', 'MIT'],
  ['React', 'MIT'],
  ['Expo and Expo modules', 'MIT'],
  ['Expo Router', 'MIT'],
  ['React Native Screens', 'MIT'],
  ['React Native Reanimated', 'MIT'],
  ['React Native Gesture Handler', 'MIT'],
  ['React Native WebView', 'MIT'],
  ['React Native Safe Area Context', 'MIT'],
  ['xterm.js', 'MIT'],
  ['Lezer parsers', 'MIT'],
  ['TweetNaCl.js', 'Unlicense'],
  ['Zustand', 'MIT'],
  ['DM Sans', 'SIL Open Font License 1.1']
]

export default function LicensesScreen() {
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      contentInsetAdjustmentBehavior='automatic'
      contentContainerStyle={{ paddingTop: 12, paddingBottom: insets.bottom + 24 }}
    >
      <GroupCard>
        {LIBRARIES.map(([name, license]) => (
          <GroupRow key={name} label={name} value={license} />
        ))}
      </GroupCard>
      <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 10 }}>
        <Trans>
          Mood Code is built on these open source projects. Their full license texts ship with their packages.
        </Trans>
      </Txt>
    </ScrollView>
  )
}
