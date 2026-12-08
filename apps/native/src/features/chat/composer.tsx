import { useState } from 'react'

import { Alert, Pressable, TextInput, View } from 'react-native'

import { Plural, useLingui } from '@lingui/react/macro'
import Animated from 'react-native-reanimated'

import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { errorMessage } from '@/connection/session'
import { appear, disappear } from '@/lib/motion'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

type Props = {
  placeholder: string
  running: boolean
  queued: number
  disabled?: boolean
  onSend: (text: string) => Promise<unknown>
  onStop?: () => Promise<unknown>
  autoFocus?: boolean
}

export function Composer({ placeholder, running, queued, disabled, onSend, onStop, autoFocus }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const empty = text.trim().length === 0
  const showStop = running && empty && onStop !== undefined

  const submit = async () => {
    if (empty || busy) return
    const draft = text
    setBusy(true)
    try {
      await onSend(draft.trim())
      setText((current) => (current === draft ? '' : current))
    } catch (error) {
      const reason = errorMessage(error)
      Alert.alert(t`Not sent`, t`${reason} Your message is still in the box.`)
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    setBusy(true)
    try {
      await onStop?.()
    } catch (error) {
      Alert.alert(t`Could not stop the turn`, errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const buttonEnabled = showStop ? !busy : !empty && !busy && !disabled

  return (
    <View style={{ gap: 8 }}>
      {queued > 0 ? (
        <Animated.View
          entering={appear}
          exiting={disappear}
          style={{
            alignSelf: 'center',
            paddingHorizontal: 12,
            paddingVertical: 5,
            borderRadius: 14,
            backgroundColor: theme.surfaceGroup
          }}
        >
          <Txt variant='caption' tone='secondary'>
            <Plural
              value={queued}
              one='# message queued · sends when this turn ends'
              other='# messages queued · sends when this turn ends'
            />
          </Txt>
        </Animated.View>
      ) : null}
      <Glass interactive style={{ borderRadius: 24, minHeight: 48 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            paddingLeft: 18,
            paddingRight: 9,
            paddingVertical: 9,
            gap: 10
          }}
        >
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={placeholder}
            placeholderTextColor={theme.textSecondary}
            multiline
            editable={!disabled}
            autoFocus={autoFocus}
            accessibilityLabel={t`Message`}
            style={{
              flex: 1,
              maxHeight: 130,
              minHeight: 30,
              paddingTop: 4,
              paddingBottom: 4,
              fontFamily: FONTS.regular,
              fontSize: 17,
              lineHeight: 22,
              color: theme.text
            }}
          />
          <Pressable
            onPress={showStop ? stop : submit}
            disabled={!buttonEnabled}
            accessibilityRole='button'
            accessibilityLabel={showStop ? t`Stop the turn` : running ? t`Queue message` : t`Send`}
            hitSlop={8}
            style={({ pressed }) => ({
              width: 30,
              height: 30,
              borderRadius: 15,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: showStop ? theme.text : buttonEnabled ? theme.tint : theme.tintMuted,
              opacity: pressed ? 0.7 : 1
            })}
          >
            <Icon
              name={showStop ? 'stop' : 'arrowUp'}
              size={showStop ? 12 : 15}
              weight='bold'
              color={showStop ? theme.background : theme.onTint}
            />
          </Pressable>
        </View>
      </Glass>
    </View>
  )
}
