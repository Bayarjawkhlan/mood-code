import { memo, useMemo, useState } from 'react'

import { Pressable, ScrollView, Text, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import * as Clipboard from 'expo-clipboard'

import { Icon } from '@/components/icon'
import { type Line, highlightLines, parserFor } from '@/features/files/highlight'
import { FONTS } from '@/theme/fonts'
import { RADIUS } from '@/theme/identity'
import type { Palette } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

export function CodeLine({ line, syntax, size = 14 }: { line: Line; syntax: Palette['syntax']; size?: number }) {
  return (
    <Text style={{ fontFamily: FONTS.mono, fontSize: size, lineHeight: size === 14 ? 23 : 22, color: syntax.text }}>
      {line.length === 0
        ? ' '
        : line.map((token, index) => (
            <Text key={index} style={token.kind ? { color: syntax[token.kind] } : undefined}>
              {token.text}
            </Text>
          ))}
    </Text>
  )
}

export const CodeBlock = memo(function CodeBlock({ code, language }: { code: string; language: string }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [copied, setCopied] = useState(false)
  const lines = useMemo(() => highlightLines(code, parserFor(language)), [code, language])

  const copy = async () => {
    await Clipboard.setStringAsync(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <View
      style={{
        backgroundColor: theme.surfaceCode,
        borderWidth: 1,
        borderColor: theme.separator,
        borderRadius: RADIUS,
        overflow: 'hidden'
      }}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ padding: 12, paddingRight: 44 }}
      >
        <View>
          {lines.map((line, index) => (
            <CodeLine key={index} line={line} syntax={theme.syntax} />
          ))}
        </View>
      </ScrollView>
      <Pressable
        onPress={copy}
        accessibilityRole='button'
        accessibilityLabel={copied ? t`Copied` : t`Copy code`}
        hitSlop={8}
        style={({ pressed }) => ({ position: 'absolute', top: 6, right: 6, padding: 6, opacity: pressed ? 0.5 : 0.8 })}
      >
        <Icon name={copied ? 'check' : 'copy'} size={14} color={theme.textSecondary} />
      </Pressable>
    </View>
  )
})
