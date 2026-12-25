import { useState } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Txt } from '@/components/text'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = { text: string; lines: number; keeps?: 'start' | 'end' }

// The end of what a command said is where its reason is; what a command does begins at the start.
export function MonoBox({ text, lines, keeps = 'end' }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const all = text.replace(/[ \t\n]+$/, '').split('\n')
  const hidden = all.length - lines
  const isFolded = hidden > 0 && !open
  const shown = !isFolded ? all : keeps === 'end' ? all.slice(-lines) : all.slice(0, lines)
  const less = keeps === 'end' ? t`Show only the end` : t`Show less`
  const toggle =
    hidden > 0 ? (
      <Pressable
        onPress={() => setOpen((current) => !current)}
        accessibilityRole='button'
        style={({ pressed }) => ({
          minHeight: 44,
          [keeps === 'end' ? 'marginTop' : 'marginBottom']: -8,
          justifyContent: 'center',
          opacity: pressed ? 0.6 : 1
        })}
      >
        <Txt variant='caption' tone='tint'>
          {open ? less : t`Show all ${all.length} lines`}
        </Txt>
      </Pressable>
    ) : null
  return (
    <View
      style={{
        padding: 12,
        gap: 4,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: theme.surfaceCode
      }}
    >
      {keeps === 'end' ? toggle : null}
      <Txt variant='codeSmall' mono selectable showsHidden style={{ lineHeight: 18 }}>
        {shown.join('\n')}
      </Txt>
      {keeps === 'start' ? toggle : null}
    </View>
  )
}
