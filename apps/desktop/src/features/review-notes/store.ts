import { create } from 'zustand'
import { reanchorNote } from './notes'
import type { NoteSide, ReviewKey, ReviewNote, ReviewTarget } from './types'

type ReviewNotesStore = {
  reviews: Record<ReviewKey, Array<ReviewNote>>
  add: (key: ReviewKey, note: ReviewNote) => void
  edit: (key: ReviewKey, id: string, text: string) => void
  remove: (key: ReviewKey, id: string) => void
  discard: (key: ReviewKey) => void
  removeSent: (key: ReviewKey, ids: ReadonlySet<string>) => void
  replace: (key: ReviewKey, notes: Array<ReviewNote>) => void
  reanchor: (key: ReviewKey, path: string, side: NoteSide, lines: ReadonlyArray<string>) => void
}

export const reviewKey = (target: ReviewTarget): ReviewKey =>
  target.kind === 'local' ? `local:${target.root}` : `pr:${target.repo}#${target.number}`

const withReview = (
  reviews: Record<ReviewKey, Array<ReviewNote>>,
  key: ReviewKey,
  notes: Array<ReviewNote>
): Record<ReviewKey, Array<ReviewNote>> => {
  const { [key]: _dropped, ...rest } = reviews
  return notes.length === 0 ? rest : { ...rest, [key]: notes }
}

export const useReviewNotes = create<ReviewNotesStore>()((set) => ({
  reviews: {},
  add: (key, note) =>
    set((state) => ({ reviews: withReview(state.reviews, key, [...(state.reviews[key] ?? []), note]) })),
  edit: (key, id, text) =>
    set((state) => ({
      reviews: withReview(
        state.reviews,
        key,
        (state.reviews[key] ?? []).map((note) => (note.id === id ? { ...note, text } : note))
      )
    })),
  remove: (key, id) =>
    set((state) => ({
      reviews: withReview(
        state.reviews,
        key,
        (state.reviews[key] ?? []).filter((note) => note.id !== id)
      )
    })),
  discard: (key) => set((state) => ({ reviews: withReview(state.reviews, key, []) })),
  removeSent: (key, ids) =>
    set((state) => ({
      reviews: withReview(
        state.reviews,
        key,
        (state.reviews[key] ?? []).filter((note) => !ids.has(note.id))
      )
    })),
  replace: (key, notes) => set((state) => ({ reviews: withReview(state.reviews, key, notes) })),
  reanchor: (key, path, side, lines) =>
    set((state) => {
      const notes = state.reviews[key]
      if (!notes) return state
      let changed = false
      const next = notes.map((note) => {
        if (note.path !== path || note.side !== side) return note
        const moved = reanchorNote(note, lines)
        if (moved !== note) changed = true
        return moved
      })
      return changed ? { reviews: { ...state.reviews, [key]: next } } : state
    })
}))

export const reviewNotesSnapshot = () => useReviewNotes.getState().reviews

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isLine = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0

const parseNote = (raw: unknown): ReviewNote | null => {
  if (!isRecord(raw)) return null
  const { id, path, side, from, to, quote, text, outdated, createdAt } = raw
  if (typeof id !== 'string' || typeof path !== 'string' || typeof text !== 'string') return null
  if (side !== 'old' && side !== 'new') return null
  if (!isLine(from) || !isLine(to) || to < from || !Array.isArray(quote)) return null
  return {
    id,
    path,
    side,
    from,
    to,
    quote: quote.filter((line): line is string => typeof line === 'string'),
    text,
    outdated: outdated === true,
    createdAt: typeof createdAt === 'number' ? createdAt : 0
  }
}

export const hydrateReviewNotes = (raw: unknown) => {
  if (!isRecord(raw)) return
  const reviews: Record<ReviewKey, Array<ReviewNote>> = {}
  for (const [key, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue
    const notes = list.map(parseNote).filter((note) => note !== null)
    if (notes.length > 0) reviews[key] = notes
  }
  useReviewNotes.setState({ reviews })
}
