import type { PickedImage } from '@/lib/pick-images'

export type Draft = { text: string; images: PickedImage[] }

const drafts = new Map<string, Draft>()
const listeners = new Map<string, Set<(draft: Draft) => void>>()

export function draftOf(threadId: string | undefined): Draft {
  return (threadId === undefined ? undefined : drafts.get(threadId)) ?? { text: '', images: [] }
}

export function keepDraft(threadId: string, draft: Draft) {
  if (draft.text === '' && draft.images.length === 0) drafts.delete(threadId)
  else drafts.set(threadId, draft)
}

export function placeText(threadId: string, text: string) {
  const { text: typed, images } = draftOf(threadId)
  const joined = typed.trim() === '' ? text : typed.includes(text) ? typed : `${text}\n\n${typed}`
  const draft = { text: joined, images }
  keepDraft(threadId, draft)
  for (const listener of listeners.get(threadId) ?? []) listener(draft)
}

export function onPlacedText(threadId: string, listener: (draft: Draft) => void) {
  const set = listeners.get(threadId) ?? new Set()
  set.add(listener)
  listeners.set(threadId, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(threadId)
  }
}

export function resetDrafts() {
  drafts.clear()
}
