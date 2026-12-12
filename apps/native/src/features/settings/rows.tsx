import type { ReactNode } from 'react'

import { Pressable, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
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
        <NativeSwitch value={value} onValueChange={change} disabled={disabled} />
      </View>
      {separator ? <Separator inset={icon ? 44 : 16} /> : null}
    </View>
  )
}

type MenuOption<T extends string> = { value: T; label: string }

type MenuRowProps<T extends string> = {
  icon?: IconName
  label: string
  options: readonly MenuOption<T>[]
  value: T
  onChange: (value: T) => void
}

export function MenuRow<T extends string>({ icon, label, options, value, onChange }: MenuRowProps<T>) {
  const theme = useTheme()
  const current = options.find((option) => option.value === value)?.label ?? ''
  const actions: MenuAction[] = options.map((option) => ({
    id: option.value,
    title: option.label,
    state: option.value === value ? 'on' : 'off'
  }))
  const choose = (id: string) => {
    const option = options.find((candidate) => candidate.value === id)
    if (!option || option.value === value) return
    void Haptics.selectionAsync()
    onChange(option.value)
  }
  return (
    <MenuView
      title={label}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
    >
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={label}
        accessibilityValue={{ text: current }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 47,
          paddingLeft: 14,
          paddingRight: 16,
          gap: 12
        }}
      >
        {icon ? (
          <View style={{ width: 18, alignItems: 'center' }}>
            <Icon name={icon} size={18} color={theme.text} />
          </View>
        ) : null}
        <Txt style={{ flex: 1, paddingVertical: 10, paddingLeft: icon ? 0 : 2 }}>{label}</Txt>
        <Txt variant='meta' tone='secondary' numberOfLines={1} style={{ maxWidth: '50%' }}>
          {current}
        </Txt>
        <Icon name='chevronUpDown' size={13} color={theme.chevron} weight='semibold' />
      </View>
    </MenuView>
  )
}
