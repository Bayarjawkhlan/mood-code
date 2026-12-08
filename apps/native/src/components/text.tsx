import { Text, type TextProps } from 'react-native'

import { TEXT_SIZE } from '@/lib/text-size'
import { useConnection } from '@/stores/connection'
import { FONTS, type FontWeight } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

const SIZES = {
  brand: { fontSize: 21, lineHeight: 26 },
  stateTitle: { fontSize: 21, lineHeight: 27 },
  navTitle: { fontSize: 17, lineHeight: 22 },
  rowTitle: { fontSize: 17, lineHeight: 23 },
  body: { fontSize: 17, lineHeight: 24 },
  chat: { fontSize: 16.5, lineHeight: 23 },
  meta: { fontSize: 15, lineHeight: 20 },
  caption: { fontSize: 13, lineHeight: 17 },
  small: { fontSize: 14, lineHeight: 19 },
  tab: { fontSize: 11, lineHeight: 13 },
  badge: { fontSize: 11, lineHeight: 13 },
  code: { fontSize: 14, lineHeight: 23 },
  codeSmall: { fontSize: 12.5, lineHeight: 22 }
} as const

type TextVariant = keyof typeof SIZES

type ToneName = 'primary' | 'secondary' | 'tertiary' | 'disabled' | 'tint' | 'danger' | 'warning' | 'success'

type Props = TextProps & { variant?: TextVariant; weight?: FontWeight; tone?: ToneName; mono?: boolean; color?: string }

export function Txt({ variant = 'body', weight = 'regular', tone = 'primary', mono, color, style, ...rest }: Props) {
  const theme = useTheme()
  const scale = useConnection((state) => state.settings.textSize) / TEXT_SIZE.default
  const size = SIZES[variant]
  const tones: Record<ToneName, string> = {
    primary: theme.text,
    secondary: theme.textSecondary,
    tertiary: theme.textTertiary,
    disabled: theme.textDisabled,
    tint: theme.tint,
    danger: theme.danger,
    warning: theme.warning,
    success: theme.success
  }
  return (
    <Text
      {...rest}
      style={[
        scale === 1 ? size : { fontSize: size.fontSize * scale, lineHeight: Math.round(size.lineHeight * scale) },
        { color: color ?? tones[tone], fontFamily: mono ? FONTS.mono : FONTS[weight] },
        mono && weight !== 'regular' ? { fontWeight: '600' } : null,
        style
      ]}
    />
  )
}
