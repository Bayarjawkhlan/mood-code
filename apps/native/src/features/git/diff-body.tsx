import { useCallback, useEffect, useMemo, useState } from 'react'

import { FlatList, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { ResultFor } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage } from '@/connection/session'
import { DiffLine, highlightPatch } from '@/features/git/diff-line'
import { writeNote } from '@/features/notes/actions'
import { NoteCard } from '@/features/notes/note-card'
import { NOTES_BAR_HEIGHT, NotesBar } from '@/features/notes/notes-bar'
import { SelectionBar } from '@/features/notes/selection-bar'
import { noteRange, placeNotes, rangeIncludes } from '@/features/notes/utils'
import { type PatchLine, parsePatch } from '@/features/pull-requests/utils'
import { type DiffScopeParams, type ReviewNote, useThreadNotes } from '@/stores/notes'

export type Diff = Pick<ResultFor<'gitDiff'>, 'patch' | 'binary' | 'truncated'>

type Row = { type: 'line'; line: PatchLine; index: number } | { type: 'note'; note: ReviewNote }

type Props = {
  // A thread's id, or a job's key from `jobNotesKey`.
  notesKey: string
  path: string
  oldPath: string | null
  noteScope: DiffScopeParams
  canNote: boolean
  // Keep it stable: a new function loads the diff again.
  load: () => Promise<Diff>
}

export function DiffBody({ notesKey, path, oldPath, noteScope, canNote, load }: Props) {
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const allNotes = useThreadNotes(notesKey)
  const [diff, setDiff] = useState<Diff | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)

  useEffect(() => {
    let live = true
    load().then(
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
  }, [load, attempt])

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
    writeNote({ threadId: notesKey, path, side, from, to, quote, scope: noteScope })
    setSelection(null)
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
    <>
      {body ? (
        <View style={{ flex: 1, paddingTop: headerInset }}>{body}</View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => (row.type === 'line' ? String(row.index) : row.note.id)}
          renderItem={({ item }) =>
            item.type === 'note' ? (
              <NoteCard threadId={notesKey} note={item.note} />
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
                      <NoteCard key={note.id} threadId={notesKey} note={note} />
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
            <NotesBar threadId={notesKey} />
          )}
        </View>
      ) : null}
    </>
  )
}
