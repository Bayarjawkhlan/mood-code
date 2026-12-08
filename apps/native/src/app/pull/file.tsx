import { FlatList, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { useLocalSearchParams } from 'expo-router'

import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { DiffLine, highlightPatch } from '@/features/git/diff-line'
import { parsePatch } from '@/features/pull-requests/utils'
import { usePullRequestDetail } from '@/stores/pull-requests'
import { useTheme } from '@/theme/use-theme'

export default function PullRequestFileScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const headerInset = useHeaderInset()
  const params = useLocalSearchParams<{ repo: string; number: string; path: string }>()
  const pr = usePullRequestDetail(params.repo ?? '', Number(params.number))
  const file = pr?.files?.find((candidate) => candidate.path === params.path)
  const patch = file?.patch ?? null
  const path = params.path ?? ''
  const lines = patch ? parsePatch(patch) : []
  const tokens = highlightPatch(lines, path)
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
          renderItem={({ item, index }) => <DiffLine line={item} tokens={tokens[index]} />}
          contentContainerStyle={{ paddingTop: headerInset + 8, paddingBottom: 48 }}
          initialNumToRender={60}
        />
      )}
      <ScreenHeader title={name} subtitle={t`${path} · +${additions} −${deletions}`} />
    </View>
  )
}
