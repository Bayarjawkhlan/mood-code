import type { ReactNode } from 'react'

import { Pressable, View } from 'react-native'

import * as Haptics from 'expo-haptics'

import { Icon, type IconName } from '@/components/icon'
import { NativeSwitch } from '@/components/native-controls'
import { Txt } from '@/components/text'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function Notice({ title, message }: { title: string; message: string }) {
  const theme = useTheme()
  return (
    <View
      style={{
        marginHorizontal: 17,
        marginTop: 8,
        padding: 20,
        gap: 6,
        borderRadius: RADIUS,
        borderWidth: 1,
        borderColor: theme.rule
      }}
    >
      <Txt weight='semibold'>{title}</Txt>
      <Txt variant='meta' tone='secondary'>
        {message}
      </Txt>
    </View>
  )
}

export function Footnote({ children }: { children: ReactNode }) {
  return (
    <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 8 }}>
      {children}
    </Txt>
  )
}

function Separator({ inset }: { inset: number }) {
  const theme = useTheme()
  return <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: inset }} />
}

type ChoiceProps = {
  label: string
  description?: string
  selected: boolean
  separator?: boolean
  onSelect: () => void
}

export function ChoiceRow({ label, description, selected, separator, onSelect }: ChoiceProps) {
  const theme = useTheme()
  const select = () => {
    if (selected) return
    void Haptics.selectionAsync()
    onSelect()
  }
  return (
    <Pressable
      onPress={select}
      accessibilityRole='radio'
      accessibilityState={{ selected }}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.selected : 'transparent' })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 18 }}>
        <View style={{ flex: 1, paddingVertical: 12, gap: 2 }}>
          <Txt>{label}</Txt>
          {description ? (
            <Txt variant='meta' tone='secondary'>
              {description}
            </Txt>
          ) : null}
        </View>
        {selected ? <Icon name='check' size={17} color={theme.tint} weight='semibold' /> : null}
      </View>
      {separator ? <Separator inset={16} /> : null}
    </Pressable>
  )
}

type SwitchProps = {
  icon?: IconName
  label: string
  description?: string
  value: boolean
  separator?: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}

export function SwitchRow({ icon, label, description, value, separator, disabled, onChange }: SwitchProps) {
  const theme = useTheme()
  const change = (next: boolean) => {
    void Haptics.selectionAsync()
    onChange(next)
  }
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 14, paddingRight: 16 }}>
        {icon ? (
          <View style={{ width: 18, alignItems: 'center' }}>
            <Icon name={icon} size={18} color={theme.text} />
          </View>
        ) : null}
        <View style={{ flex: 1, paddingVertical: 12, gap: 2, paddingLeft: icon ? 0 : 2 }}>
          <Txt>{label}</Txt>
          {description ? (
            <Txt variant='meta' tone='secondary'>
              {description}
            </Txt>
          ) : null}
        </View>
        <NativeSwitch label={label} value={value} onValueChange={change} disabled={disabled} />
      </View>
      {separator ? <Separator inset={icon ? 44 : 16} /> : null}
    </View>
  )
}
