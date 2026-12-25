import { useCallback, useEffect, useMemo, useState } from 'react'

import { FlatList, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_GIT, CAPABILITY_REVIEW_NOTES, type ResultFor } from '@mood-code/protocol'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircleFace } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { confirmDiscard } from '@/features/git/actions'
import { DiffLine, highlightPatch } from '@/features/git/diff-line'
import { parseScope, scopeParams } from '@/features/git/scopes'
import { fileName, lineCounts } from '@/features/git/utils'
import { writeNote } from '@/features/notes/actions'
import { NoteCard } from '@/features/notes/note-card'
import { NOTES_BAR_HEIGHT, NotesBar } from '@/features/notes/notes-bar'
import { SelectionBar } from '@/features/notes/selection-bar'
import { noteRange, placeNotes, rangeIncludes } from '@/features/notes/utils'
import { type PatchLine, parsePatch } from '@/features/pull-requests/utils'
import { useScopeChanges } from '@/stores/changes'
import { useCapability, useConnection } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { type ReviewNote, useThreadNotes } from '@/stores/notes'
import { useThread } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

type Diff = Pick<ResultFor<'gitDiff'>, 'patch' | 'binary' | 'truncated'>

type Row = { type: 'line'; line: PatchLine; index: number } | { type: 'note'; note: ReviewNote }

export default function DiffScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const params = useLocalSearchParams<{ threadId: string; path: string; scope?: string; turn?: string }>()
  const threadId = params.threadId
  const path = params.path ?? ''
  const { scope: scopeName, turn } = params
  const scope = useMemo(() => parseScope({ scope: scopeName, turn }), [scopeName, turn])
  const thread = useThread(threadId)
  const status = useGitStatus(threadId)
  const changes = useScopeChanges(threadId, scope)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canGit = useCapability(CAPABILITY_GIT)
  const canNote = useCapability(CAPABILITY_REVIEW_NOTES)
  const allNotes = useThreadNotes(threadId)
  const [diff, setDiff] = useState<Diff | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)

  const workingTree = scope.type === 'uncommitted' && canGit

  useEffect(() => {
    let live = true
    const loading = workingTree
      ? request({ type: 'gitDiff', threadId, path })
      : request({ type: 'getChangePatch', threadId, scope, path })
    loading.then(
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
  }, [threadId, path, scope, workingTree, attempt])

  const lines = useMemo(() => (diff?.patch ? parsePatch(diff.patch) : []), [diff])
  const tokens = useMemo(() => highlightPatch(lines, path), [lines, path])
  const placed = useMemo(
    () =>
      placeNotes(
        lines,
        allNotes.filter((note) => note.path === path)
      ),
    [lines, allNotes, path]
  )
  const rows = useMemo(
    () =>
      lines.flatMap((line, index): Row[] => [
        { type: 'line', line, index },
        ...(placed.after.get(index) ?? []).map((note): Row => ({ type: 'note', note }))
      ]),
    [lines, placed]
  )
  const range = useMemo(() => (selection ? noteRange(lines, selection.start, selection.end) : null), [lines, selection])

  const pressLine = useCallback(
    (index: number) => {
      void Haptics.selectionAsync()
      setSelection((current) => {
        if (!current) return { start: index, end: index }
        if (current.start === index && current.end === index) return null
        const isRange = current.start !== current.end
        if (isRange || !noteRange(lines, current.start, index)) return { start: index, end: index }
        return { start: current.start, end: index }
      })
    },
    [lines]
  )

  const write = () => {
    if (!range) return
    const { side, from, to, quote } = range
    writeNote({ threadId, path, side, from, to, quote, scope: scopeParams(scope) })
    setSelection(null)
  }

  const file = workingTree
    ? status?.files.find((candidate) => candidate.path === path)
    : changes?.files.find((candidate) => candidate.path === path)
  const counts = file ? lineCounts(file) : null
  const running = thread?.status === 'running'
  const added = counts?.added ?? 0
  const removed = counts?.removed ?? 0
  const oldPath = file && 'oldPath' in file ? file.oldPath : null
  const subtitle = added + removed > 0 ? t`${path} · +${added} −${removed}` : path

  const actions: MenuAction[] = [
    { id: 'copy', title: t`Copy path`, image: 'doc.on.doc' },
    ...(workingTree
      ? [
          {
            id: 'discard',
            title: running ? t`Discard file · after this turn` : t`Discard file`,
            image: 'trash' as const,
            attributes: { destructive: true, disabled: running || !connected || !file }
          }
        ]
      : [])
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
  else if (diff.binary || diff.patch === null)
    body = <StateView title={t`Binary file`} message={t`It has no text diff to show.`} />
  else if (lines.length === 0)
    body = (
      <StateView
        title={t`No diff to show`}
        message={oldPath ? t`Only the name changed, from ${oldPath}` : t`Only the file’s mode or name changed.`}
      />
    )

  return (
    <View style={{ flex: 1, backgroundColor: theme.surfaceCode }}>
      {body ? (
        <View style={{ flex: 1, paddingTop: headerInset }}>{body}</View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => (row.type === 'line' ? String(row.index) : row.note.id)}
          renderItem={({ item }) =>
            item.type === 'note' ? (
              <NoteCard threadId={threadId} note={item.note} />
            ) : (
              <DiffLine
                line={item.line}
                index={item.index}
                tokens={tokens[item.index]}
                selected={range !== null && rangeIncludes(lines, range, item.index)}
                noted={placed.marked.has(item.index)}
                onPress={canNote ? pressLine : undefined}
              />
            )
          }
          extraData={range}
          contentContainerStyle={{ paddingTop: headerInset + 8, paddingBottom: insets.bottom + NOTES_BAR_HEIGHT + 44 }}
          initialNumToRender={60}
          ListHeaderComponent={
            canNote ? (
              <>
                {placed.hidden.length > 0 ? (
                  <View style={{ paddingBottom: 8 }}>
                    <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 12, paddingTop: 4 }}>
                      {t`These notes are on lines this diff does not show.`}
                    </Txt>
                    {placed.hidden.map((note) => (
                      <NoteCard key={note.id} threadId={threadId} note={note} />
                    ))}
                  </View>
                ) : null}
                {allNotes.length === 0 ? (
                  <Txt variant='caption' tone='tertiary' style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
                    {t`Tap a line to write a note to the agent.`}
                  </Txt>
                ) : null}
              </>
            ) : undefined
          }
          ListFooterComponent={
            diff?.truncated ? (
              <Txt variant='caption' tone='secondary' style={{ textAlign: 'center', padding: 16 }}>
                {t`The diff is cut short here. See the rest on the computer.`}
              </Txt>
            ) : undefined
          }
        />
      )}
      {canNote ? (
        <View style={{ position: 'absolute', left: 13, right: 13, bottom: Math.max(insets.bottom, 12) }}>
          {range ? (
            <SelectionBar range={range} onWrite={write} onClear={() => setSelection(null)} />
          ) : (
            <NotesBar threadId={threadId} />
          )}
        </View>
      ) : null}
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
