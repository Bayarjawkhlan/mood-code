import { useEffect, useRef, useState } from 'react'

import { Pressable, TextInput, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { SettingNumber } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { Icon, type IconName } from '@/components/icon'
import { BlockRow } from '@/features/settings/rows'
import { FONTS } from '@/theme/fonts'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

// Several quick presses are one change.
const SETTLE_MS = 700
const REPEAT_MS = 110

type StepProps = { icon: IconName; label: string; disabled: boolean; onStep: () => void }

function Step({ icon, label, disabled, onStep }: StepProps) {
  const theme = useTheme()
  const repeat = useRef<ReturnType<typeof setInterval> | null>(null)
  const latest = useRef(onStep)
  useEffect(() => {
    latest.current = onStep
  })
  const stop = () => {
    if (repeat.current) clearInterval(repeat.current)
    repeat.current = null
  }
  useEffect(() => stop, [])
  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync()
        onStep()
      }}
      onLongPress={() => {
        repeat.current = setInterval(() => latest.current(), REPEAT_MS)
      }}
      onPressOut={stop}
      disabled={disabled}
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        width: 48,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? theme.selected : 'transparent'
      })}
    >
      <Icon name={icon} size={16} color={disabled ? theme.textDisabled : theme.text} weight='semibold' />
    </Pressable>
  )
}

type Props = {
  number: SettingNumber
  label: string
  description: string
  separator?: boolean
  // Resolves to whether the change was made; a turned down one shows the old value again.
  onChange: (value: number) => Promise<boolean>
}

export function NumberRow({ number, label, description, separator, onChange }: Props) {
  const { value, min, max } = number
  const theme = useTheme()
  const { t } = useLingui()
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  const commit = async (next: number) => {
    cancel()
    if (next !== value) await onChange(next)
    setDraft(null)
  }

  // A value that was set just before the page closes is still sent.
  const pending = useRef<(() => void) | null>(null)
  useEffect(() => () => pending.current?.(), [])

  const shown = draft ?? String(value)
  const current = Number.parseInt(shown, 10)
  const clamped = Number.isNaN(current) ? value : Math.min(max, Math.max(min, current))

  useEffect(() => {
    latest.current = clamped
  })

  const step = (by: 1 | -1) => {
    const next = Math.min(max, Math.max(min, latest.current + by))
    if (next === latest.current) return
    latest.current = next
    setDraft(String(next))
    cancel()
    pending.current = () => {
      pending.current = null
      void commit(next)
    }
    timer.current = setTimeout(() => pending.current?.(), SETTLE_MS)
  }

  return (
    <BlockRow label={label} description={description} separator={separator}>
      <View
        accessible={false}
        style={{
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          marginTop: 8,
          marginBottom: 6,
          borderRadius: RADIUS,
          borderWidth: HAIRLINE,
          borderColor: theme.line2,
          overflow: 'hidden'
        }}
      >
        <Step icon='minus' label={t`${label}: fewer`} disabled={clamped <= min} onStep={() => step(-1)} />
        <TextInput
          value={shown}
          onChangeText={(text) => setDraft(text.replaceAll(/\D/g, '').slice(0, 4))}
          onEndEditing={() => {
            pending.current = null
            void commit(clamped)
          }}
          keyboardType='number-pad'
          selectTextOnFocus
          accessibilityLabel={t`${label}, from ${min} to ${max}`}
          selectionColor={theme.tint}
          maxFontSizeMultiplier={1.4}
          style={{
            minWidth: 56,
            height: 44,
            paddingVertical: 0,
            textAlign: 'center',
            color: theme.text,
            fontFamily: FONTS.monoMedium,
            fontSize: 17,
            borderLeftWidth: HAIRLINE,
            borderRightWidth: HAIRLINE,
            borderColor: theme.line2
          }}
        />
        <Step icon='plus' label={t`${label}: more`} disabled={clamped >= max} onStep={() => step(1)} />
      </View>
    </BlockRow>
  )
}
