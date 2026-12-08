import { memo } from 'react'

import { FlatList, StyleSheet, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { useLocalSearchParams } from 'expo-router'

import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { type PatchLine, parsePatch } from '@/features/pull-requests/utils'
import { usePullRequestDetail } from '@/stores/pull-requests'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

const DiffLine = memo(function DiffLine({ line }: { line: PatchLine }) {
  const theme = useTheme()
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
  return (
    <View style={{ flexDirection: 'row' }}>
      {tone ? <View style={[StyleSheet.absoluteFill, { backgroundColor: tone, opacity: 0.12 }]} /> : null}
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
      <Txt
        variant='codeSmall'
        color={theme.syntax.text}
        selectable
        style={{ flex: 1, paddingRight: 12, fontFamily: FONTS.mono }}
      >
        {line.text || ' '}
      </Txt>
    </View>
  )
})

export default function PullRequestFileScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const headerInset = useHeaderInset()
  const params = useLocalSearchParams<{ repo: string; number: string; path: string }>()
  const pr = usePullRequestDetail(params.repo ?? '', Number(params.number))
  const file = pr?.files?.find((candidate) => candidate.path === params.path)
  const patch = file?.patch ?? null
  const lines = patch ? parsePatch(patch) : []
  const path = params.path ?? ''
  const name = path.split('/').at(-1) ?? path
  const additions = file?.additions ?? 0
  const deletions = file?.deletions ?? 0

  return (
    <View style={{ flex: 1, backgroundColor: theme.surfaceCode }}>
      {!file ? (
        <View style={{ flex: 1, paddingTop: headerInset }}>
          <StateView title={t`This file is no longer in the pull request`} />
        </View>
      ) : lines.length === 0 ? (
        <View style={{ flex: 1, paddingTop: headerInset }}>
          <StateView
            title={t`No diff to show`}
            message={t`GitHub sends no diff for binary files, renames without changes and very large files.`}
          />
        </View>
      ) : (
        <FlatList
          data={lines}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item }) => <DiffLine line={item} />}
          contentContainerStyle={{ paddingTop: headerInset + 8, paddingBottom: 48 }}
          initialNumToRender={60}
        />
      )}
      <ScreenHeader title={name} subtitle={t`${path} · +${additions} −${deletions}`} />
    </View>
  )
}
