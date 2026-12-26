import { Alert } from 'react-native'

import { msg, plural } from '@lingui/core/macro'
import { MAX_REVIEW_NOTES } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'

import { errorMessage, request } from '@/connection/session'
import { noteInputs, storedBytes } from '@/features/notes/utils'
import { showActions } from '@/lib/action-sheet'
import { openThread } from '@/lib/open-thread'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { type NoteDraft, type ReviewNote, removeNotes, saveNote, setNoteDraft, useNotes } from '@/stores/notes'

// Every note of one desktop shares one entry in the phone's secure storage, which is not made for large values.
const MAX_STORED_BYTES = 128 * 1024

export function writeNote(draft: NoteDraft) {
  const count = useNotes.getState().notes[draft.threadId]?.length ?? 0
  if (count >= MAX_REVIEW_NOTES) {
    Alert.alert(
      i18n._(msg`No more notes`),
      i18n._(msg`One prompt carries at most ${MAX_REVIEW_NOTES} notes. Send these to the agent first.`)
    )
    return
  }
  setNoteDraft(draft)
  router.push({ pathname: '/thread/[threadId]/note', params: { threadId: draft.threadId } })
}

export function editNote(threadId: string, note: ReviewNote) {
  router.push({ pathname: '/thread/[threadId]/note', params: { threadId, noteId: note.id } })
}

export function keepNote(threadId: string, note: ReviewNote) {
  const { notes } = useNotes.getState()
  const others = (notes[threadId] ?? []).filter((existing) => existing.id !== note.id)
  if (storedBytes({ ...notes, [threadId]: [...others, note] }) > MAX_STORED_BYTES) {
    Alert.alert(
      i18n._(msg`Too many notes to keep`),
      i18n._(msg`The phone has no room for more unsent notes. Send or discard some first.`)
    )
    return false
  }
  saveNote(threadId, note)
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  return true
}

export function confirmDeleteNote(threadId: string, note: ReviewNote, onDone?: () => void) {
  showActions(i18n._(msg`Delete this note?`), [
    {
      label: i18n._(msg`Delete note`),
      destructive: true,
      onPress: () => {
        removeNotes(threadId, [note.id])
        onDone?.()
      }
    }
  ])
}

export function confirmDiscardNotes(threadId: string, notes: readonly ReviewNote[]) {
  const count = notes.length
  showActions(
    i18n._(msg`${plural(count, { one: 'Discard # note?', other: 'Discard # notes?' })}`),
    [
      {
        label: i18n._(msg`Discard`),
        destructive: true,
        onPress: () =>
          removeNotes(
            threadId,
            notes.map((note) => note.id)
          )
      }
    ],
    i18n._(msg`They were not sent to the agent. This can’t be undone.`)
  )
}

export async function sendNotes(threadId: string, notes: readonly ReviewNote[]) {
  try {
    const { disposition } = await request({ type: 'sendReviewNotes', threadId, notes: noteInputs(notes) })
    removeNotes(
      threadId,
      notes.map((note) => note.id)
    )
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    if (disposition === 'queued')
      showToast('success', i18n._(msg`Notes queued`), i18n._(msg`The agent gets them when this turn ends.`))
    openThread(threadId)
  } catch (error) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    const reason = errorMessage(error)
    Alert.alert(i18n._(msg`Notes not sent`), i18n._(msg`${reason} Your notes are still here.`))
  }
}
