import type { ReviewNoteInput } from '@mood-code/protocol'
import { create } from 'zustand'

export type DiffScopeParams = { scope: string; turn?: string }

// `scope` is the diff the note was written on, so the note can be opened there again.
export type ReviewNote = ReviewNoteInput & { id: string; scope: DiffScopeParams }

export type NoteDraft = Omit<ReviewNote, 'id' | 'text'> & { threadId: string }

type NotesState = {
  // null until the active desktop's saved notes are read.
  desktopId: string | null
  notes: Record<string, ReviewNote[]>
  draft: NoteDraft | null
}

const EMPTY: ReviewNote[] = []

export const useNotes = create<NotesState>(() => ({ desktopId: null, notes: {}, draft: null }))

function setThreadNotes(threadId: string, change: (notes: ReviewNote[]) => ReviewNote[]) {
  useNotes.setState((state) => {
    const { [threadId]: current = EMPTY, ...others } = state.notes
    const next = change(current)
    return { notes: next.length === 0 ? others : { ...others, [threadId]: next } }
  })
}

const JOB = 'job:'

// A job's notes are kept beside those of the threads: they go to its agent with the job, not as a prompt.
export const jobNotesKey = (jobId: string) => `${JOB}${jobId}`

export const jobOfNotes = (key: string) => (key.startsWith(JOB) ? key.slice(JOB.length) : null)

export function setAllNotes(desktopId: string | null, notes: Record<string, ReviewNote[]>) {
  useNotes.setState({ desktopId, notes, draft: null })
}

export function saveNote(threadId: string, note: ReviewNote) {
  setThreadNotes(threadId, (notes) =>
    notes.some((existing) => existing.id === note.id)
      ? notes.map((existing) => (existing.id === note.id ? note : existing))
      : [...notes, note]
  )
}

export function removeNotes(threadId: string, ids: readonly string[]) {
  setThreadNotes(threadId, (notes) => notes.filter((note) => !ids.includes(note.id)))
}

export function setNoteDraft(draft: NoteDraft | null) {
  useNotes.setState({ draft })
}

export function useThreadNotes(threadId: string) {
  return useNotes((state) => state.notes[threadId] ?? EMPTY)
}
