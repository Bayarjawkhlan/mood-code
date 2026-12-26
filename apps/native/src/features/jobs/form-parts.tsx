import type { ComponentProps, ReactNode } from 'react'

import { Pressable, TextInput, type TextInputProps, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'

import { Icon } from '@/components/icon'
import { NativeSwitch } from '@/components/native-controls'
import { Txt } from '@/components/text'
import { FONTS } from '@/theme/fonts'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type FieldProps = Omit<TextInputProps, 'style'> & { label: string; tall?: boolean; plain?: boolean }

export function Field({ label, tall = false, plain = false, ...input }: FieldProps) {
  const theme = useTheme()
  return (
    <TextInput
      {...input}
      multiline
      // A scrolling input that opens with long text cuts off its first line on iOS, so a tall one grows instead.
      scrollEnabled={!tall}
      accessibilityLabel={label}
      placeholderTextColor={theme.textTertiary}
      selectionColor={theme.tint}
      textAlignVertical='top'
      style={{
        minHeight: tall ? 108 : 46,
        maxHeight: tall ? undefined : 110,
        paddingHorizontal: 14,
        paddingTop: 11,
        paddingBottom: 11,
        color: theme.text,
        fontFamily: FONTS.regular,
        fontSize: 17,
        ...(plain
          ? null
          : {
              borderRadius: RADIUS,
              borderWidth: HAIRLINE,
              borderColor: theme.line,
              backgroundColor: theme.surfaceGroup
            })
      }}
    />
  )
}

type SettingProps = { label: string; hint?: string; trailing: ReactNode; separator?: boolean; wrap?: boolean }

export function Setting({ label, hint, trailing, separator, wrap = true }: SettingProps) {
  const theme = useTheme()
  return (
    <>
      <View style={{ paddingLeft: 14, paddingRight: 6, paddingVertical: 3 }}>
        <View
          style={{
            minHeight: 46,
            flexDirection: 'row',
            flexWrap: wrap ? 'wrap' : 'nowrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            columnGap: 10
          }}
        >
          <Txt style={{ flexShrink: 1 }}>{label}</Txt>
          <View style={{ marginLeft: 'auto' }}>{trailing}</View>
        </View>
        {hint ? (
          <Txt variant='caption' tone='secondary' style={{ marginTop: -4, paddingBottom: 9, paddingRight: 8 }}>
            {hint}
          </Txt>
        ) : null}
      </View>
      {separator ? <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 14 }} /> : null}
    </>
  )
}

export function SwitchValue(props: ComponentProps<typeof NativeSwitch>) {
  return (
    <View style={{ paddingRight: 8 }}>
      <NativeSwitch {...props} />
    </View>
  )
}

type MenuProps = {
  label: string
  value: string
  leading?: ReactNode
  options: readonly { id: string; label: string; hint?: string }[]
  selected: string | null
  // Starts at the edge of the text above it, for a menu on a line of its own.
  flush?: boolean
  onChoose: (id: string) => void
}

export function MenuValue({ label, value, leading, options, selected, flush = false, onChoose }: MenuProps) {
  const theme = useTheme()
  const actions: MenuAction[] = options.map((option) => ({
    id: option.id,
    title: option.label,
    ...(option.hint && { subtitle: option.hint }),
    state: option.id === selected ? 'on' : 'off'
  }))
  return (
    <MenuView
      title={label}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => onChoose(nativeEvent.event)}
    >
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={label}
        accessibilityValue={{ text: value }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingHorizontal: flush ? 0 : 8 }}
      >
        {leading}
        <Txt variant='meta' tone={flush ? 'tint' : 'secondary'} numberOfLines={1} style={{ maxWidth: 270 }}>
          {value}
        </Txt>
        <Icon name='chevronUpDown' size={10} color={theme.textSecondary} weight='semibold' />
      </View>
    </MenuView>
  )
}

export function AddRow({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={label}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingHorizontal: 14,
        paddingVertical: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: pressed ? theme.selected : 'transparent'
      })}
    >
      <Icon name='plus' size={15} color={theme.tint} weight='semibold' />
      <Txt tone='tint'>{label}</Txt>
    </Pressable>
  )
}
