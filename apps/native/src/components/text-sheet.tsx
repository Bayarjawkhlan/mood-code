import { type ReactNode, useState } from 'react'

import { KeyboardAvoidingView, TextInput, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle } from '@/components/glass'
import { SheetHeader } from '@/components/sheet-header'
import { Txt } from '@/components/text'
import { FONTS } from '@/theme/fonts'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = {
  title: string
  initial: string
  inputLabel: string
  placeholder?: string
  maxLength?: number
  singleLine?: boolean
  saveLabel: string
  disabled?: boolean
  // It can be sent without a text, because something else goes with it.
  optional?: boolean
  right?: ReactNode
  children?: ReactNode
  // Resolves to whether it was saved; the sheet closes then.
  onSave: (text: string) => Promise<boolean> | boolean
}

export function TextSheet({
  title,
  initial,
  inputLabel,
  placeholder,
  maxLength,
  singleLine = false,
  saveLabel,
  disabled = false,
  optional = false,
  right,
  children,
  onSave
}: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const [text, setText] = useState(initial)
  const [saving, setSaving] = useState(false)

  const canSave = (optional || text.trim() !== '') && !saving && !disabled
  const left = maxLength === undefined ? null : maxLength - text.length

  const save = async () => {
    if (!canSave) return
    setSaving(true)
    const done = await onSave(text.trim())
    setSaving(false)
    if (done) router.back()
  }

  return (
    <KeyboardAvoidingView
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
      // iOS moves the sheet up to the status bar with the keyboard, and the padding is measured from the sheet's top.
      keyboardVerticalOffset={insets.top}
      style={{ flex: 1 }}
    >
      <SheetHeader
        title={title}
        left={<GlassCircle icon='close' label={t`Cancel`} onPress={() => router.back()} />}
        right={right}
      />
      <View style={{ flex: 1, paddingHorizontal: 20, paddingBottom: 12, gap: 12 }}>
        {children}
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={placeholder}
          placeholderTextColor={theme.textTertiary}
          multiline={!singleLine}
          maxLength={maxLength}
          returnKeyType={singleLine ? 'done' : 'default'}
          onSubmitEditing={singleLine ? () => void save() : undefined}
          autoFocus
          selectTextOnFocus={singleLine}
          textAlignVertical='top'
          accessibilityLabel={inputLabel}
          selectionColor={theme.tint}
          style={{
            ...(singleLine ? { minHeight: 48 } : { flex: 1, maxHeight: 280 }),
            padding: 14,
            borderRadius: RADIUS,
            backgroundColor: theme.surfaceGroup,
            color: theme.text,
            fontFamily: FONTS.regular,
            fontSize: 17
          }}
        />
        {left !== null && left < 100 ? (
          <Txt variant='caption' tone={left === 0 ? 'danger' : 'secondary'} style={{ textAlign: 'right' }}>
            {t`${left} characters left`}
          </Txt>
        ) : null}
        <Button label={saveLabel} kind='primary' grow disabled={!canSave} onPress={() => void save()} />
      </View>
    </KeyboardAvoidingView>
  )
}
