import { useEffect, useMemo, useState } from 'react'

import { FlatList, View } from 'react-native'

import { MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { ResultFor } from '@mood-code/protocol'
import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams } from 'expo-router'

import { GlassCircleFace } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { confirmDiscard } from '@/features/git/actions'
import { DiffLine, highlightPatch } from '@/features/git/diff-line'
import { fileName, lineCounts } from '@/features/git/utils'
import { parsePatch } from '@/features/pull-requests/utils'
import { useConnection } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { useThread } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

type Diff = ResultFor<'gitDiff'>

export default function GitDiffScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const headerInset = useHeaderInset()
  const params = useLocalSearchParams<{ threadId: string; path: string }>()
  const threadId = params.threadId
  const path = params.path ?? ''
  const thread = useThread(threadId)
  const status = useGitStatus(threadId)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [diff, setDiff] = useState<Diff | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    request({ type: 'gitDiff', threadId, path }).then(
      (result) => {
        if (live) setDiff(result)
      },
      (failure: unknown) => {
        if (live) setError(errorMessage(failure))
      }
    )
    return () => {
      live = false
    }
  }, [threadId, path, attempt])

  const lines = useMemo(() => (diff?.patch ? parsePatch(diff.patch) : []), [diff])
  const tokens = useMemo(() => highlightPatch(lines, path), [lines, path])

  const file = status?.files.find((candidate) => candidate.path === path)
  const counts = file ? lineCounts(file) : null
  const running = thread?.status === 'running'
  const added = counts?.added ?? 0
  const removed = counts?.removed ?? 0
  const subtitle = counts ? t`${path} · +${added} −${removed}` : path

  const actions = [
    { id: 'copy', title: t`Copy path`, image: 'doc.on.doc' as const },
    {
      id: 'discard',
      title: running ? t`Discard file · after this turn` : t`Discard file`,
      image: 'trash' as const,
      attributes: { destructive: true, disabled: running || !connected || !file }
    }
  ]

  const runAction = (id: string) => {
    if (id === 'copy') void Clipboard.setStringAsync(path)
    if (id === 'discard' && file) confirmDiscard(threadId, path, file.change === 'untracked', () => router.back())
  }

  let body
  if (error)
    body = (
      <StateView
        title={t`Could not load the diff`}
        message={error}
        action={{
          label: t`Try again`,
          onPress: () => {
            setError(null)
            setAttempt((count) => count + 1)
          }
        }}
      />
    )
  else if (!diff) body = <StateView loading message={t`Loading the diff…`} />
  else if (diff.binary) body = <StateView title={t`Binary file`} message={t`It has no text diff to show.`} />
  else if (lines.length === 0)
    body = <StateView title={t`No diff to show`} message={t`Only the file’s mode or name changed.`} />

  return (
    <View style={{ flex: 1, backgroundColor: theme.surfaceCode }}>
      {body ? (
        <View style={{ flex: 1, paddingTop: headerInset }}>{body}</View>
      ) : (
        <FlatList
          data={lines}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item, index }) => <DiffLine line={item} tokens={tokens[index]} />}
          contentContainerStyle={{ paddingTop: headerInset + 8, paddingBottom: 48 }}
          initialNumToRender={60}
          ListFooterComponent={
            diff?.truncated ? (
              <Txt variant='caption' tone='tertiary' style={{ textAlign: 'center', padding: 16 }}>
                {t`The diff is cut short here. See the rest on the computer.`}
              </Txt>
            ) : undefined
          }
        />
      )}
      <ScreenHeader
        title={fileName(path)}
        subtitle={subtitle}
        right={
          <MenuView
            title={fileName(path)}
            actions={actions}
            colorScheme={theme.scheme}
            onPressAction={({ nativeEvent }) => runAction(nativeEvent.event)}
          >
            <View accessible accessibilityRole='button' accessibilityLabel={t`File actions`}>
              <GlassCircleFace icon='ellipsis' />
            </View>
          </MenuView>
        }
      />
    </View>
  )
}
