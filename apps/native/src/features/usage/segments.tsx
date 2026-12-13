import { Pressable, View } from 'react-native'

import * as Haptics from 'expo-haptics'

import { Txt } from '@/components/text'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Option<T extends string> = { value: T; label: string }

type Props<T extends string> = {
  options: readonly Option<T>[]
  value: T
  label: string
  stretch?: boolean
  onChange: (value: T) => void
}

export function Segments<T extends string>({ options, value, label, stretch, onChange }: Props<T>) {
  const theme = useTheme()
  const choose = (next: T) => {
    if (next === value) return
    void Haptics.selectionAsync()
    onChange(next)
  }
  return (
    <View accessibilityRole='tablist' accessibilityLabel={label} style={{ flexDirection: 'row', gap: 4 }}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole='tab'
            accessibilityState={{ selected }}
            onPress={() => choose(option.value)}
            style={({ pressed }) => ({
              flex: stretch ? 1 : undefined,
              alignItems: 'center',
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: RADIUS,
              backgroundColor: selected ? theme.surfaceGroup : pressed ? theme.selected : 'transparent'
            })}
          >
            <Txt variant='meta' weight={selected ? 'medium' : 'regular'} tone={selected ? 'primary' : 'secondary'}>
              {option.label}
            </Txt>
          </Pressable>
        )
      })}
    </View>
  )
}
