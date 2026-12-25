import { Pressable } from 'react-native'

import { Txt } from '@/components/text'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = {
  label: string
  onPress: () => void
  kind?: 'primary' | 'secondary' | 'destructive'
  disabled?: boolean
  grow?: boolean
  fill?: boolean
}

export function Button({ label, onPress, kind = 'secondary', disabled, grow, fill }: Props) {
  const theme = useTheme()
  const color = kind === 'primary' ? theme.background : kind === 'destructive' ? theme.bad : theme.text
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole='button'
      accessibilityState={{ disabled: disabled ?? false }}
      style={({ pressed }) => ({
        marginTop: fill ? 0 : 8,
        height: fill ? 42 : 48,
        paddingHorizontal: 20,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: kind === 'primary' ? theme.text : kind === 'destructive' ? theme.bad : theme.line2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: kind === 'primary' ? theme.text : 'transparent',
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
        alignSelf: grow ? 'stretch' : 'center',
        ...(fill ? { flexGrow: 1, alignSelf: 'auto' } : null)
      })}
    >
      <Txt
        weight='medium'
        color={color}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        maxFontSizeMultiplier={1.4}
      >
        {label}
      </Txt>
    </Pressable>
  )
}
