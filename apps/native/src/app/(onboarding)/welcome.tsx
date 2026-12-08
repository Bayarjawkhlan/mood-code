import { useState } from 'react'

import { Image, ScrollView, TextInput, View } from 'react-native'

import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Icon } from '@/components/icon'
import { PillButton } from '@/components/state-view'
import { Txt } from '@/components/text'
import { MOCK_DESKTOP } from '@/dev/flag'
import { linkProblemMessage, stagePairLink } from '@/features/pairing/pending-link'
import { useConnection } from '@/stores/connection'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

const MARK = require('../../../assets/mark.png') as number

function Step({ number, text }: { number: number; text: string }) {
  const theme = useTheme()
  return (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: theme.surfaceGroup,
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <Txt variant='caption' weight='bold' tone='secondary'>
          {number}
        </Txt>
      </View>
      <Txt variant='meta' tone='secondary' style={{ flex: 1, paddingTop: 2 }}>
        {text}
      </Txt>
    </View>
  )
}

export default function WelcomeScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const hasDesktops = useConnection((state) => state.desktops.length > 0)
  const notice = useConnection((state) => state.notice)
  const [manual, setManual] = useState(false)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const submitLink = (raw: string) => {
    const result = stagePairLink(raw)
    if (!result.ok) {
      setProblem(linkProblemMessage(result.problem))
      setManual(true)
      return
    }
    setProblem(null)
    useConnection.setState({ notice: null })
    router.push('/pair')
  }

  const pasteLink = async () => {
    const clipboard = await Clipboard.getStringAsync().catch(() => '')
    if (clipboard.trim().startsWith('moodcode://')) submitLink(clipboard)
    else setManual(true)
  }

  const pairDemo = async () => {
    if (process.env.EXPO_PUBLIC_MOCK_DESKTOP === '1') submitLink((await import('@/dev/mock-desktop')).mockPairLink())
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: insets.top + 56,
        paddingBottom: insets.bottom + 24,
        paddingHorizontal: 28
      }}
      keyboardShouldPersistTaps='handled'
    >
      <View style={{ alignItems: 'center', gap: 14 }}>
        <Image source={MARK} style={{ width: 96, height: 96 }} accessibilityIgnoresInvertColors />
        <Txt variant='stateTitle' weight='bold' style={{ fontSize: 28, lineHeight: 34 }}>
          Mood Code
        </Txt>
        <Txt tone='secondary' style={{ textAlign: 'center' }}>
          Drive your desktop's agent threads from your phone: read along, answer approvals, send prompts, open a
          terminal and browse files.
        </Txt>
      </View>

      {notice ? (
        <Txt variant='meta' tone='warning' selectable style={{ marginTop: 24, textAlign: 'center' }}>
          {notice}
        </Txt>
      ) : null}

      <View style={{ marginTop: 36, gap: 14 }}>
        <Step number={1} text='Open Mood Code on your computer.' />
        <Step number={2} text='Go to Settings → Devices and turn on Allow mobile connections.' />
        <Step number={3} text='Choose Pair a phone, then scan the code it shows.' />
      </View>

      <View style={{ flex: 1, minHeight: 32 }} />

      <View style={{ gap: 2 }}>
        {manual ? (
          <View style={{ gap: 8, marginBottom: 8 }}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder='moodcode://pair#…'
              placeholderTextColor={theme.textTertiary}
              autoCapitalize='none'
              autoCorrect={false}
              autoFocus
              returnKeyType='go'
              onSubmitEditing={() => submitLink(text)}
              selectionColor={theme.tint}
              style={{
                height: 50,
                borderRadius: 25,
                paddingHorizontal: 18,
                backgroundColor: theme.surfaceGroup,
                color: theme.text,
                fontFamily: FONTS.mono,
                fontSize: 14
              }}
            />
            {problem ? (
              <Txt variant='meta' tone='danger' selectable>
                {problem}
              </Txt>
            ) : null}
            <PillButton
              label='Pair with this link'
              kind='primary'
              grow
              disabled={!text.trim()}
              onPress={() => submitLink(text)}
            />
          </View>
        ) : null}
        <PillButton
          label='Scan QR code'
          kind={manual ? 'secondary' : 'primary'}
          grow
          onPress={() => router.push('/scan')}
        />
        {manual ? null : <PillButton label='Paste link' grow onPress={() => void pasteLink()} />}
        {MOCK_DESKTOP ? <PillButton label='Use the demo desktop' grow onPress={() => void pairDemo()} /> : null}
        {hasDesktops ? <PillButton label='Cancel' grow onPress={() => router.back()} /> : null}
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', marginTop: 16 }}>
          <Icon name='shield' size={14} color={theme.textTertiary} />
          <Txt variant='caption' tone='tertiary'>
            No account. The phone talks only to your computer, encrypted.
          </Txt>
        </View>
      </View>
    </ScrollView>
  )
}
