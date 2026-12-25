import { useState } from 'react'

import { View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { MAX_REVIEW_NOTE_TEXT_CHARS } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'

import { GlassCircle } from '@/components/glass'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { TextSheet } from '@/components/text-sheet'
import { fileName } from '@/features/git/utils'
import { confirmDeleteNote, keepNote } from '@/features/notes/actions'
import { linesLabel } from '@/features/notes/labels'
import { useNotes } from '@/stores/notes'
import { useTheme } from '@/theme/use-theme'

const PREVIEW_LINES = 4

export default function NoteSheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const { threadId, noteId } = useLocalSearchParams<{ threadId: string; noteId?: string }>()
  const [saved] = useState(() => useNotes.getState().notes[threadId]?.find((note) => note.id === noteId) ?? null)
  const [draft] = useState(() => useNotes.getState().draft)
  const about = saved ?? (draft?.threadId === threadId ? draft : null)
  if (!about) return <StateView title={t`This note is gone`} message={t`Select the lines again to write a new one.`} />

  const hiddenCount = Math.max(0, about.quote.length - PREVIEW_LINES)
  const place = `${fileName(about.path)} · ${linesLabel(t, about)}`

  const save = (text: string) => {
    const { path, side, from, to, quote, scope } = about
    const id = saved?.id ?? `${Date.now().toString(36)}-${from}-${to}`
    return keepNote(threadId, { id, path, side, from, to, quote, scope, text })
  }

  return (
    <TextSheet
      title={saved ? t`Edit note` : t`New note`}
      initial={saved?.text ?? ''}
      inputLabel={t`Note`}
      placeholder={t`What should the agent do here?`}
      maxLength={MAX_REVIEW_NOTE_TEXT_CHARS}
      saveLabel={saved ? t`Save` : t`Add note`}
      right={
        saved ? (
          <GlassCircle
            icon='trash'
            label={t`Delete note`}
            color={theme.danger}
            onPress={() => confirmDeleteNote(threadId, saved, () => router.back())}
          />
        ) : undefined
      }
      onSave={save}
    >
      <View style={{ gap: 6 }}>
        <Txt variant='caption' tone='secondary' numberOfLines={1} ellipsizeMode='middle'>
          {place}
        </Txt>
        <View
          style={{
            backgroundColor: theme.surfaceGroup,
            borderLeftWidth: 3,
            borderLeftColor: theme.tint,
            paddingHorizontal: 12,
            paddingVertical: 8
          }}
        >
          {about.quote.slice(0, PREVIEW_LINES).map((line, index) => (
            <Txt key={index} variant='codeSmall' mono numberOfLines={1}>
              {line || ' '}
            </Txt>
          ))}
          {hiddenCount > 0 ? (
            <Txt variant='caption' tone='tertiary'>
              {t`${plural(hiddenCount, { one: '# more line', other: '# more lines' })}`}
            </Txt>
          ) : null}
        </View>
      </View>
    </TextSheet>
  )
}
