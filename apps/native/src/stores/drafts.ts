import type { PickedImage } from '@/lib/pick-images'

export type Draft = { text: string; images: PickedImage[] }

const drafts = new Map<string, Draft>()

export function draftOf(threadId: string | undefined): Draft {
  return (threadId === undefined ? undefined : drafts.get(threadId)) ?? { text: '', images: [] }
}

export function keepDraft(threadId: string, draft: Draft) {
  if (draft.text === '' && draft.images.length === 0) drafts.delete(threadId)
  else drafts.set(threadId, draft)
}

export function resetDrafts() {
  drafts.clear()
}
