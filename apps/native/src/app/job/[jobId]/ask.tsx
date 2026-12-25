import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { MAX_JOB_TEXT_CHARS } from '@mood-code/protocol'
import { useLocalSearchParams } from 'expo-router'

import { Txt } from '@/components/text'
import { TextSheet } from '@/components/text-sheet'
import { fileName } from '@/features/git/utils'
import { answerPlan, askChanges } from '@/features/jobs/actions'
import { linesLabel } from '@/features/notes/labels'
import { noteInputs } from '@/features/notes/utils'
import { useConnection } from '@/stores/connection'
import { useJobCard } from '@/stores/jobs'
import { jobNotesKey, removeNotes, useThreadNotes } from '@/stores/notes'

const NOTES_SHOWN = 3

export default function JobAskSheet() {
  const { t } = useLingui()
  const { jobId, plan } = useLocalSearchParams<{ jobId: string; plan?: string }>()
  const card = useJobCard(jobId)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const key = jobNotesKey(jobId)
  const kept = useThreadNotes(key)
  const isPlan = plan !== undefined
  const notes = isPlan ? [] : kept
  const more = notes.length - NOTES_SHOWN

  const send = async (text: string) => {
    if (isPlan) return answerPlan(jobId, Number(plan), text)
    const sent = await askChanges(jobId, text, noteInputs(notes))
    if (sent)
      removeNotes(
        key,
        notes.map((note) => note.id)
      )
    return sent
  }

  return (
    <TextSheet
      title={isPlan ? t`Another plan` : t`Ask for changes`}
      initial=''
      inputLabel={isPlan ? t`What should be different` : t`What its agent should change`}
      placeholder={isPlan ? t`What should be different?` : t`What should its agent change?`}
      maxLength={MAX_JOB_TEXT_CHARS}
      saveLabel={t`Send to its agent`}
      disabled={!connected}
      optional={notes.length > 0}
      onSave={send}
    >
      {card ? (
        <Txt variant='meta' tone='secondary' numberOfLines={2}>
          {card.title}
        </Txt>
      ) : null}
      {notes.length > 0 ? (
        <View style={{ gap: 6 }}>
          <Txt variant='caption' weight='medium' tone='secondary'>
            {t`These notes go with it`}
          </Txt>
          {notes.slice(0, NOTES_SHOWN).map((note) => (
            <Txt key={note.id} variant='small' numberOfLines={2}>
              {`${fileName(note.path)} · ${linesLabel(t, note)}: ${note.text}`}
            </Txt>
          ))}
          {more > 0 ? (
            <Txt variant='caption' tone='secondary'>
              {t`and ${more} more`}
            </Txt>
          ) : null}
        </View>
      ) : null}
    </TextSheet>
  )
}
