import type { ApprovalView, ChatItemView, QuestionView, SubThreadView } from '@mood-code/protocol'
import { create } from 'zustand'

export type Transcript = {
  items: ChatItemView[]
  hasMore: boolean
  epoch: string | null
  loading: boolean
  loadingOlder: boolean
  error: string | null
}

export type ThreadDetail = {
  approvals: ApprovalView[]
  questions: QuestionView[]
  queued: number
  subThreads: SubThreadView[]
}

type TranscriptsState = {
  transcripts: Record<string, Transcript>
  details: Record<string, ThreadDetail>
}

const EMPTY: Transcript = { items: [], hasMore: false, epoch: null, loading: true, loadingOlder: false, error: null }

const EMPTY_DETAIL: ThreadDetail = { approvals: [], questions: [], queued: 0, subThreads: [] }

export const useTranscripts = create<TranscriptsState>(() => ({ transcripts: {}, details: {} }))

export function transcriptKey(threadId: string, subThreadId?: string | null) {
  return subThreadId ? `${threadId}/${subThreadId}` : threadId
}

function update(key: string, change: (transcript: Transcript) => Transcript) {
  useTranscripts.setState((state) => ({
    transcripts: { ...state.transcripts, [key]: change(state.transcripts[key] ?? EMPTY) }
  }))
}

export function markLoading(key: string) {
  update(key, (transcript) => ({ ...transcript, loading: transcript.items.length === 0, error: null }))
}

export function markFailed(key: string, error: string) {
  update(key, (transcript) => ({ ...transcript, loading: false, loadingOlder: false, error }))
}

// Items arrive newest last. Events that landed after the last fetched item while the request was in flight stay.
export function setTail(key: string, items: ChatItemView[], hasMore: boolean, epoch: string) {
  update(key, (transcript) => {
    const fetched = new Set(items.map((item) => item.id))
    const lastKnown = transcript.items.findLastIndex((item) => fetched.has(item.id))
    // A null epoch is a seeded transcript: events that came in on top of the seed still count.
    const trailing =
      (transcript.epoch === epoch || transcript.epoch === null) && lastKnown !== -1
        ? transcript.items.slice(lastKnown + 1).filter((item) => !fetched.has(item.id))
        : []
    return { items: [...items, ...trailing], hasMore, epoch, loading: false, loadingOlder: false, error: null }
  })
}

// The first prompt shows before the desktop's transcript arrives; the first fetch replaces the seed.
export function seedTranscript(key: string, item: ChatItemView) {
  update(key, (transcript) =>
    transcript.items.length > 0 ? transcript : { ...transcript, items: [item], loading: false, error: null }
  )
}

export function setLoadingOlder(key: string, loadingOlder: boolean) {
  update(key, (transcript) => ({ ...transcript, loadingOlder }))
}

export function prependOlder(key: string, items: ChatItemView[], hasMore: boolean) {
  update(key, (transcript) => {
    const ids = new Set(transcript.items.map((item) => item.id))
    return {
      ...transcript,
      items: [...items.filter((item) => !ids.has(item.id)), ...transcript.items],
      hasMore,
      loadingOlder: false
    }
  })
}

export function appendItem(key: string, item: ChatItemView) {
  update(key, (transcript) => {
    const index = transcript.items.findIndex((existing) => existing.id === item.id)
    if (index === -1) return { ...transcript, items: [...transcript.items, item] }
    const items = transcript.items.slice()
    items[index] = item
    return { ...transcript, items }
  })
}

export function updateItem(key: string, item: ChatItemView) {
  update(key, (transcript) => {
    const index = transcript.items.findIndex((existing) => existing.id === item.id)
    if (index === -1) return transcript
    const items = transcript.items.slice()
    items[index] = item
    return { ...transcript, items }
  })
}

export function streamText(key: string, itemId: string, append: string) {
  update(key, (transcript) => {
    const index = transcript.items.findIndex((existing) => existing.id === itemId)
    if (index === -1) {
      return { ...transcript, items: [...transcript.items, { kind: 'assistant', id: itemId, text: append }] }
    }
    const current = transcript.items[index]
    if (current?.kind !== 'assistant') return transcript
    const items = transcript.items.slice()
    items[index] = { ...current, text: current.text + append }
    return { ...transcript, items }
  })
}

export function setDetail(threadId: string, detail: ThreadDetail) {
  useTranscripts.setState((state) => ({ details: { ...state.details, [threadId]: detail } }))
}

export function patchDetail(threadId: string, change: (detail: ThreadDetail) => ThreadDetail) {
  useTranscripts.setState((state) => ({
    details: { ...state.details, [threadId]: change(state.details[threadId] ?? EMPTY_DETAIL) }
  }))
}

export function useTranscript(key: string) {
  return useTranscripts((state) => state.transcripts[key] ?? EMPTY)
}

export function useDetail(threadId: string) {
  return useTranscripts((state) => state.details[threadId] ?? EMPTY_DETAIL)
}

export function resetTranscripts() {
  useTranscripts.setState({ transcripts: {}, details: {} })
}
