import { useCallback, useEffect, useMemo, useState } from 'react'

import { FlatList, RefreshControl, View } from 'react-native'

import { SegmentedControl } from '@expo/ui/community/segmented-control'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_GIT, CAPABILITY_REVIEW_NOTES, CAPABILITY_TURN_CHANGES, type ChangeScope } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { SectionHeader } from '@/components/grouped'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { loadChanges, loadGitStatus } from '@/features/git/actions'
import { ChangeRow, type ChangedFile } from '@/features/git/change-row'
import { LineCounts } from '@/features/git/line-counts'
import { lastFinishedTurn, parseScope, scopeParams } from '@/features/git/scopes'
import { changedCount } from '@/features/git/utils'
import { NOTES_BAR_HEIGHT, NotesBar } from '@/features/notes/notes-bar'
import { useScopeChanges } from '@/stores/changes'
import { useCapability, useConnection } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { useThreadNotes } from '@/stores/notes'
import { useThread } from '@/stores/threads'
import { transcriptKey, useTranscript } from '@/stores/transcripts'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Row =
  | { type: 'heading'; key: 'staged' | 'unstaged' }
  | { type: 'file'; key: string; file: ChangedFile; first: boolean; last: boolean }

const CONTROL_HEIGHT = 48
const COMMIT_HEIGHT = 56

function fileRows(section: string, files: readonly ChangedFile[]): Row[] {
  return files.map((file, index) => ({
    type: 'file',
    key: `${section}:${file.path}`,
    file,
    first: index === 0,
    last: index === files.length - 1
  }))
}

// Null when it worked. Reading the git status gives no reason when it fails.
async function loadScope(threadId: string, scope: ChangeScope, workingTree: boolean) {
  const message = workingTree ? null : await loadChanges(threadId, scope)
  const isLoaded = workingTree ? (await loadGitStatus(threadId)) !== null : message === null
  return isLoaded ? null : { message }
}

function Note({ children, tone = 'secondary' }: { children: string; tone?: 'secondary' | 'tertiary' }) {
  return (
    <Txt variant='caption' tone={tone} style={{ paddingHorizontal: 23, paddingTop: 12 }}>
      {children}
    </Txt>
  )
}

export default function ChangesScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const params = useLocalSearchParams<{ threadId: string; scope?: string; turn?: string }>()
  const threadId = params.threadId
  const thread = useThread(threadId)
  const status = useGitStatus(threadId)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canGit = useCapability(CAPABILITY_GIT)
  const canScope = useCapability(CAPABILITY_TURN_CHANGES)
  const canNote = useCapability(CAPABILITY_REVIEW_NOTES)
  const noteCount = useThreadNotes(threadId).length
  const lastTurn = lastFinishedTurn(useTranscript(transcriptKey(threadId)).items)
  const [scope, setScope] = useState<ChangeScope>(() => parseScope(params))
  const [openedTurn] = useState(() => (scope.type === 'turn' ? scope.turn : null))
  const changes = useScopeChanges(threadId, scope)
  const [refreshing, setRefreshing] = useState(false)
  // Named by scope, so a slow answer for one segment is not shown under another.
  const [problem, setProblem] = useState<{ scope: ChangeScope; message: string | null } | null>(null)

  const workingTree = scope.type === 'uncommitted' && canGit
  const turn = openedTurn ?? lastTurn

  useEffect(() => {
    if (!connected) return
    let live = true
    void loadScope(threadId, scope, workingTree).then((failure) => {
      if (live) setProblem(failure && { scope, ...failure })
    })
    return () => {
      live = false
    }
  }, [connected, threadId, scope, workingTree])

  const refresh = async () => {
    setRefreshing(true)
    const failure = await loadScope(threadId, scope, workingTree)
    setProblem(failure && { scope, ...failure })
    setRefreshing(false)
  }

  const running = thread?.status === 'running'
  const openFile = useCallback(
    (path: string) =>
      router.push({ pathname: '/thread/[threadId]/diff', params: { threadId, path, ...scopeParams(scope) } }),
    [threadId, scope]
  )

  const segments: { label: string; scope: ChangeScope }[] = [
    ...(turn === null
      ? []
      : [{ label: openedTurn === null ? t`Last turn` : t`This turn`, scope: { type: 'turn' as const, turn } }]),
    { label: t`Thread`, scope: { type: 'thread' } },
    { label: t`Uncommitted`, scope: { type: 'uncommitted' } }
  ]
  const selected = segments.findIndex((segment) => segment.scope.type === scope.type)

  const rows = useMemo((): Row[] => {
    if (!workingTree) return fileRows('changed', changes?.files ?? [])
    const staged = status?.files.filter((file) => file.staged) ?? []
    const unstaged = status?.files.filter((file) => !file.staged) ?? []
    return [
      ...(staged.length > 0 ? [{ type: 'heading' as const, key: 'staged' as const }] : []),
      ...fileRows('staged', staged),
      ...(unstaged.length > 0 ? [{ type: 'heading' as const, key: 'unstaged' as const }] : []),
      ...fileRows('unstaged', unstaged)
    ]
  }, [workingTree, changes, status])

  const total = workingTree ? (status ? changedCount(status) : 0) : (changes?.total ?? 0)
  const omitted = workingTree ? (status?.omitted ?? 0) : (changes?.omitted ?? 0)
  const tooLarge = workingTree ? 0 : (changes?.tooLarge ?? 0)
  const isLoaded = workingTree ? status !== undefined : changes !== undefined
  const isRepo = !workingTree || status?.isRepo !== false
  const failure = problem?.scope === scope ? problem : null
  const branch = status?.branch ?? t`Detached HEAD`
  const subtitle = workingTree && status?.isRepo ? t`${branch} · ${total} changed` : (thread?.title ?? '')
  const canCommit = workingTree && isLoaded && isRepo && total > 0
  const top = headerInset + (canScope ? CONTROL_HEIGHT : 0)
  const bottom =
    Math.max(insets.bottom, 12) +
    (canCommit ? COMMIT_HEIGHT : 0) +
    (canNote && noteCount > 0 ? NOTES_BAR_HEIGHT + 8 : 0)

  const emptyText = () => {
    if (scope.type === 'turn') return t`This turn changed no files.`
    if (scope.type === 'thread') return t`This thread has changed no files.`
    return t`The working tree is clean.`
  }

  const header = (
    <View>
      {!workingTree && changes ? (
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 23, paddingVertical: 12 }}
        >
          <Txt variant='small' tone='secondary'>
            {t`${plural(total, { one: '# file', other: '# files' })}`}
          </Txt>
          <LineCounts added={changes.added} removed={changes.removed} />
        </View>
      ) : null}
      {workingTree && running ? (
        <Note>{t`The agent is working. Commit, push and discard are available after this turn.`}</Note>
      ) : null}
    </View>
  )

  const footer = (
    <View>
      {omitted > 0 ? (
        <Note>
          {t`${plural(omitted, { one: '# more file is not listed. Review it on the computer.', other: '# more files are not listed. Review them on the computer.' })}`}
        </Note>
      ) : null}
      {tooLarge > 0 ? (
        <Note>
          {t`${plural(tooLarge, { one: '# new file is too large to compare and is left out.', other: '# new files are too large to compare and are left out.' })}`}
        </Note>
      ) : null}
      {!workingTree && changes?.live ? (
        <Note tone='tertiary'>{t`Compared with the files as they are now. Pull down to compare again.`}</Note>
      ) : null}
    </View>
  )

  let body
  if (!isLoaded || !isRepo || failure) {
    if (!isRepo)
      body = <StateView title={t`Not a git repository`} message={t`This thread’s folder is not under git.`} />
    else if (failure)
      body = (
        <StateView
          title={t`Could not read the changes`}
          message={failure.message ?? t`The desktop did not answer.`}
          action={{ label: t`Try again`, onPress: () => void refresh() }}
        />
      )
    else body = <StateView loading message={t`Reading the changes…`} />
  } else if (total === 0 && tooLarge === 0) body = <StateView title={t`No changes`} message={emptyText()} />

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {body ? (
        <View style={{ flex: 1, paddingTop: top }}>{body}</View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => row.key}
          renderItem={({ item }) =>
            item.type === 'heading' ? (
              <SectionHeader title={item.key === 'staged' ? t`Staged` : t`Changes`} />
            ) : (
              <View
                style={{
                  marginHorizontal: 17,
                  backgroundColor: theme.surfaceGroup,
                  borderColor: theme.line,
                  borderLeftWidth: HAIRLINE,
                  borderRightWidth: HAIRLINE,
                  borderTopWidth: item.first ? HAIRLINE : 0,
                  borderBottomWidth: item.last ? HAIRLINE : 0,
                  borderTopLeftRadius: item.first ? RADIUS : 0,
                  borderTopRightRadius: item.first ? RADIUS : 0,
                  borderBottomLeftRadius: item.last ? RADIUS : 0,
                  borderBottomRightRadius: item.last ? RADIUS : 0
                }}
              >
                <ChangeRow file={item.file} last={item.last} onPress={openFile} />
              </View>
            )
          }
          ListHeaderComponent={header}
          ListFooterComponent={footer}
          contentContainerStyle={{ paddingTop: top, paddingBottom: bottom + 24 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} progressViewOffset={top} />
          }
        />
      )}
      <View
        pointerEvents='box-none'
        style={{ position: 'absolute', left: 17, right: 17, bottom: Math.max(insets.bottom, 12), gap: 8 }}
      >
        {canNote ? <NotesBar threadId={threadId} /> : null}
        {canCommit ? (
          <View style={{ backgroundColor: theme.background }}>
            <Button
              label={running ? t`Commit after this turn` : t`Commit…`}
              kind='primary'
              grow
              fill
              disabled={running || !connected}
              onPress={() =>
                router.push({ pathname: '/thread/[threadId]/commit', params: { threadId, plan: 'commitPush' } })
              }
            />
          </View>
        ) : null}
      </View>
      {canScope ? (
        <View
          style={{
            position: 'absolute',
            top: headerInset,
            left: 0,
            right: 0,
            height: CONTROL_HEIGHT,
            justifyContent: 'center',
            paddingHorizontal: 17,
            backgroundColor: theme.background
          }}
        >
          <SegmentedControl
            values={segments.map((segment) => segment.label)}
            selectedIndex={selected}
            appearance={theme.scheme}
            accessibilityLabel={t`Which changes to show`}
            onChange={({ nativeEvent }) => {
              const next = segments[nativeEvent.selectedSegmentIndex]
              if (!next || next.scope.type === scope.type) return
              void Haptics.selectionAsync()
              setScope(next.scope)
            }}
          />
        </View>
      ) : null}
      <ScreenHeader title={t`Review changes`} subtitle={subtitle} />
    </View>
  )
}
