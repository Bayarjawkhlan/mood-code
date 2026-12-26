import { memo } from 'react'

import { Pressable, StyleSheet, Text, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Txt } from '@/components/text'
import { type Line, highlightLines, parserFor } from '@/features/files/highlight'
import type { PatchLine } from '@/features/pull-requests/utils'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

const SIZE = 12.5

// The hunks are highlighted as one text so a token that spans lines keeps its colour; a hunk header gets no tokens.
export function highlightPatch(lines: readonly PatchLine[], path: string): (Line | null)[] {
  const code = lines.filter((line) => line.kind !== 'hunk').map((line) => line.text)
  const tokens = highlightLines(code.join('\n'), parserFor(path))
  let at = 0
  return lines.map((line) => (line.kind === 'hunk' ? null : (tokens[at++] ?? null)))
}

type Props = {
  line: PatchLine
  tokens?: Line | null
  index?: number
  selected?: boolean
  noted?: boolean
  onPress?: (index: number) => void
}

export const DiffLine = memo(function DiffLine({ line, tokens, index = 0, selected, noted, onPress }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  if (line.kind === 'hunk')
    return (
      <View style={{ backgroundColor: theme.surfaceGroup, paddingHorizontal: 12, paddingVertical: 6 }}>
        <Txt variant='codeSmall' tone='secondary' style={{ fontFamily: FONTS.mono }} numberOfLines={1}>
          {line.text}
        </Txt>
      </View>
    )
  const tone = line.kind === 'add' ? theme.success : line.kind === 'remove' ? theme.danger : null
  const sign = line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ' '
  const content = (
    <>
      {tone ? <View style={[StyleSheet.absoluteFill, { backgroundColor: tone, opacity: 0.12 }]} /> : null}
      {selected ? <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.tint, opacity: 0.18 }]} /> : null}
      {selected || noted ? (
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: theme.tint }} />
      ) : null}
      <Txt
        variant='codeSmall'
        tone='tertiary'
        style={{ width: 44, textAlign: 'right', fontFamily: FONTS.mono, fontVariant: ['tabular-nums'] }}
      >
        {line.newLine ?? line.oldLine ?? ''}
      </Txt>
      <Txt
        variant='codeSmall'
        color={tone ?? theme.textTertiary}
        style={{ width: 20, textAlign: 'center', fontFamily: FONTS.mono }}
      >
        {sign}
      </Txt>
      {tokens && tokens.length > 0 ? (
        <Text
          selectable
          style={{
            flex: 1,
            paddingRight: 12,
            fontFamily: FONTS.mono,
            fontSize: SIZE,
            lineHeight: 22,
            color: theme.syntax.text
          }}
        >
          {tokens.map((token, index) => (
            <Text key={index} style={token.kind ? { color: theme.syntax[token.kind] } : undefined}>
              {token.text}
            </Text>
          ))}
        </Text>
      ) : (
        <Txt
          variant='codeSmall'
          color={theme.syntax.text}
          selectable
          style={{ flex: 1, paddingRight: 12, fontFamily: FONTS.mono }}
        >
          {line.text || ' '}
        </Txt>
      )}
    </>
  )
  if (!onPress) return <View style={{ flexDirection: 'row' }}>{content}</View>
  return (
    <Pressable
      onPress={() => onPress(index)}
      accessibilityRole='button'
      accessibilityState={{ selected }}
      accessibilityHint={t`Selects the line for a note`}
      style={{ flexDirection: 'row' }}
    >
      {content}
    </Pressable>
  )
})
