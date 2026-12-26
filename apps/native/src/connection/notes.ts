import { loadNotes, saveNotes } from '@/connection/storage'
import { setAllNotes, useNotes } from '@/stores/notes'

let wanted: string | null = null

export async function openNotes(desktopId: string | null) {
  wanted = desktopId
  setAllNotes(null, {})
  if (desktopId === null) return
  const notes = await loadNotes(desktopId)
  if (wanted === desktopId) setAllNotes(desktopId, notes)
}

export function keepNotesSaved() {
  useNotes.subscribe((state, previous) => {
    if (state.desktopId === null || state.desktopId !== previous.desktopId || state.notes === previous.notes) return
    void saveNotes(state.desktopId, state.notes).catch(() => undefined)
  })
}
