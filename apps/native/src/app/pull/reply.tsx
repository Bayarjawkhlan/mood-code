import { useState } from 'react'

import { KeyboardAvoidingView, TextInput, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { router, useLocalSearchParams } from 'expo-router'

import { GlassCircle } from '@/components/glass'
import { SheetHeader } from '@/components/sheet-header'
import { PillButton } from '@/components/state-view'
import { Txt } from '@/components/text'
import { actOnPullRequest } from '@/features/pull-requests/actions'
import { useConnection } from '@/stores/connection'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

export default function PullRequestReplySheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const params = useLocalSearchParams<{ repo: string; number: string; kind: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)

  const repo = params.repo ?? ''
  const number = Number(params.number)
  const isChanges = params.kind === 'requestChanges'
  const body = text.trim()

  const send = async () => {
    setSending(true)
    const done = await actOnPullRequest(
      repo,
      number,
      isChanges ? { type: 'requestChanges', body } : { type: 'comment', body }
    )
    setSending(false)
    if (done) router.back()
  }

  return (
    <KeyboardAvoidingView behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <SheetHeader
        title={isChanges ? t`Request changes` : t`Comment`}
        left={<GlassCircle icon='close' label={t`Cancel`} onPress={() => router.back()} />}
      />
      <View style={{ flex: 1, paddingHorizontal: 20, gap: 12 }}>
        <Txt variant='meta' tone='secondary'>
          {`${repo} #${number}`}
        </Txt>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={isChanges ? t`What should change?` : t`Leave a comment`}
          placeholderTextColor={theme.textTertiary}
          multiline
          autoFocus
          textAlignVertical='top'
          style={{
            flex: 1,
            maxHeight: 280,
            padding: 14,
            borderRadius: 18,
            borderCurve: 'continuous',
            backgroundColor: theme.surfaceGroup,
            color: theme.text,
            fontFamily: FONTS.regular,
            fontSize: 17
          }}
        />
        <PillButton
          label={isChanges ? t`Request changes` : t`Comment`}
          kind='primary'
          grow
          disabled={body.length === 0 || sending || !connected}
          onPress={() => void send()}
        />
      </View>
    </KeyboardAvoidingView>
  )
}
