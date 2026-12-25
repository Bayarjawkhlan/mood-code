import { useState } from 'react'

import { TextInput, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { MAX_SIMULATOR_TEXT_CHARS, MAX_SIMULATOR_URL_CHARS, type SimulatorInput } from '@mood-code/protocol'

import { GlassCircle } from '@/components/glass'
import { Txt } from '@/components/text'
import { linkOf } from '@/features/simulators/inputs'
import { FONTS } from '@/theme/fonts'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = { typing: 'text' | 'link'; onSend: (input: SimulatorInput) => boolean; onClose: () => void }

export function TypingBar({ typing, onSend, onClose }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [text, setText] = useState('')
  const isLink = typing === 'link'
  const link = isLink ? linkOf(text) : null
  const canSend = isLink ? link !== null : text !== ''

  const send = () => {
    if (!canSend) return
    if (onSend(link === null ? { type: 'text', text } : { type: 'openUrl', url: link })) setText('')
  }

  return (
    <View style={{ paddingHorizontal: 12, paddingBottom: 8, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <GlassCircle icon='close' label={t`Close`} onPress={onClose} />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={isLink ? t`example.com or myapp://page` : t`Type into the field`}
          placeholderTextColor={theme.textTertiary}
          accessibilityLabel={isLink ? t`Link to open` : t`Text to type`}
          maxLength={isLink ? MAX_SIMULATOR_URL_CHARS : MAX_SIMULATOR_TEXT_CHARS}
          autoFocus
          autoCorrect={false}
          autoCapitalize='none'
          keyboardType={isLink ? 'url' : 'default'}
          returnKeyType={isLink ? 'go' : 'send'}
          submitBehavior='submit'
          onSubmitEditing={send}
          selectionColor={theme.tint}
          maxFontSizeMultiplier={1.4}
          style={{
            flex: 1,
            minHeight: 44,
            paddingHorizontal: 14,
            borderRadius: RADIUS,
            borderWidth: HAIRLINE,
            borderColor: theme.line2,
            backgroundColor: theme.surfaceGroup,
            color: theme.text,
            fontFamily: FONTS.regular,
            fontSize: 17
          }}
        />
        {isLink ? null : (
          <GlassCircle
            icon='returnKey'
            label={t`Press Return on the device`}
            onPress={() => onSend({ type: 'key', key: 'enter' })}
          />
        )}
        <GlassCircle icon='arrowUp' label={t`Send`} disabled={!canSend} onPress={send} />
      </View>
      {isLink && text.trim() !== '' && link === null ? (
        <Txt variant='caption' tone='secondary' style={{ paddingLeft: 56, paddingBottom: 8 }}>
          {t`That is not a link yet.`}
        </Txt>
      ) : null}
    </View>
  )
}
