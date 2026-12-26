import { useEffect, useRef, useState } from 'react'

import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  ScrollView,
  type ScrollViewInstance,
  TextInput,
  View
} from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { MOCK_DESKTOP } from '@/dev/flag'
import { linkProblemMessage, stagePairLink } from '@/features/pairing/pending-link'
import { appear, disappear } from '@/lib/motion'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { useConnection } from '@/stores/connection'
import { FONTS } from '@/theme/fonts'
import { RADIUS } from '@/theme/identity'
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
        <Txt variant='caption' weight='semibold' tone='secondary'>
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
  const { t } = useLingui()
  const hasDesktops = useConnection((state) => state.desktops.length > 0)
  const notice = useConnection((state) => state.notice)
  const scroll = useRef<ScrollViewInstance>(null)
  const [manual, setManual] = useState(false)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const keyboard = useKeyboardVisible()

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => scroll.current?.scrollToEnd())
    return () => shown.remove()
  }, [])

  const submitLink = (raw: string) => {
    const result = stagePairLink(raw)
    if (!result.ok) {
      setProblem(linkProblemMessage(t, result.problem))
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
    <KeyboardAvoidingView
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.background }}
    >
      <ScrollView
        ref={scroll}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + 56,
          paddingBottom: (keyboard ? 0 : insets.bottom) + 24,
          paddingHorizontal: 28
        }}
        keyboardShouldPersistTaps='handled'
      >
        <View style={{ alignItems: 'center', gap: 14 }}>
          <Image source={MARK} style={{ width: 96, height: 96 }} accessibilityIgnoresInvertColors />
          <Txt variant='stateTitle' weight='semibold' style={{ fontSize: 28, lineHeight: 34 }}>
            Mood Code
          </Txt>
          <Txt tone='secondary' style={{ textAlign: 'center' }}>
            <Trans>
              Drive your desktop’s agent threads from your phone: read along, answer approvals, send prompts, open a
              terminal and browse files.
            </Trans>
          </Txt>
        </View>

        {notice ? (
          <Animated.View entering={appear} exiting={disappear}>
            <Txt variant='meta' tone='warning' selectable style={{ marginTop: 24, textAlign: 'center' }}>
              {notice}
            </Txt>
          </Animated.View>
        ) : null}

        <View style={{ marginTop: 36, gap: 14 }}>
          <Step number={1} text={t`Open Mood Code on your computer.`} />
          <Step number={2} text={t`Go to Settings → Devices and turn on Allow mobile connections.`} />
          <Step number={3} text={t`Choose Pair a phone, then scan the code it shows.`} />
        </View>

        <View style={{ flex: 1, minHeight: 32 }} />

        <View style={{ gap: 2 }}>
          {manual ? (
            <Animated.View entering={appear} exiting={disappear} style={{ gap: 8, marginBottom: 8 }}>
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
                  borderRadius: RADIUS,
                  paddingHorizontal: 18,
                  backgroundColor: theme.surfaceGroup,
                  color: theme.text,
                  fontFamily: FONTS.mono,
                  fontSize: 14
                }}
              />
              {problem ? (
                <Animated.View entering={appear} exiting={disappear}>
                  <Txt variant='meta' tone='danger' selectable>
                    {problem}
                  </Txt>
                </Animated.View>
              ) : null}
              <Button
                label={t`Pair with this link`}
                kind='primary'
                grow
                disabled={!text.trim()}
                onPress={() => submitLink(text)}
              />
            </Animated.View>
          ) : null}
          <Button
            label={t`Scan QR code`}
            kind={manual ? 'secondary' : 'primary'}
            grow
            onPress={() => router.push('/scan')}
          />
          {manual ? null : (
            <Animated.View exiting={disappear}>
              <Button label={t`Paste link`} grow onPress={() => void pasteLink()} />
            </Animated.View>
          )}
          {MOCK_DESKTOP ? <Button label={t`Use the demo desktop`} grow onPress={() => void pairDemo()} /> : null}
          {hasDesktops ? <Button label={t`Cancel`} grow onPress={() => router.back()} /> : null}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', marginTop: 16 }}>
            <Icon name='shield' size={14} color={theme.textTertiary} />
            <Txt variant='caption' tone='tertiary' style={{ flexShrink: 1 }}>
              <Trans>No account. The phone talks only to your computer, encrypted.</Trans>
            </Txt>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
