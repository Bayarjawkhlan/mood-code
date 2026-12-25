import { useState } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Txt } from '@/components/text'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

// The end of what a command said is where its reason is.
export function MonoBox({ text, lines }: { text: string; lines: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const all = text.trimEnd().split('\n')
  const hidden = all.length - lines
  const shown = open || hidden <= 0 ? all : all.slice(-lines)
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
      {hidden > 0 ? (
        <Pressable
          onPress={() => setOpen((current) => !current)}
          accessibilityRole='button'
          style={({ pressed }) => ({
            minHeight: 44,
            marginTop: -8,
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1
          })}
        >
          <Txt variant='caption' tone='tint'>
            {open ? t`Show only the end` : t`Show all ${all.length} lines`}
          </Txt>
        </Pressable>
      ) : null}
      <Txt variant='codeSmall' mono selectable style={{ lineHeight: 18 }}>
        {shown.join('\n')}
      </Txt>
    </View>
  )
}
