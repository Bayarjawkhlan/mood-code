import type { JobBoardState, JobCard, JobDetail, JobLook } from '@mood-code/protocol'
import { create } from 'zustand'

// `read` is how far the desktop's list of finished jobs was read, newest first.
type FinishedPages = { read: number; hasMore: boolean }

type JobsState = {
  // Null until the desktop answered, and for good when it has no jobs.v1.
  board: JobBoardState | null
  cards: Record<string, JobCard>
  omitted: number
  error: string | null
  // By project id; ALL_PROJECTS holds the unfiltered list.
  finished: Record<string, FinishedPages>
  details: Record<string, JobDetail>
  detailErrors: Record<string, string>
  gone: Record<string, true>
  // The question a start or a delete was answered with, on its way to the sheet that asks it.
  pendingLook: JobLook | null
  // The job this phone deleted last: its screen closes instead of saying that the job is gone.
  deletedHere: string | null
  // By job and hand-in: the desktop would add a follow-up a second time.
  addedFollowUps: Record<string, readonly number[]>
}

export const ALL_PROJECTS = ''

const EMPTY: JobsState = {
  board: null,
  cards: {},
  omitted: 0,
  error: null,
  finished: {},
  details: {},
  detailErrors: {},
  gone: {},
  pendingLook: null,
  deletedHere: null,
  addedFollowUps: {}
}

export const useJobs = create<JobsState>(() => EMPTY)

const byId = (cards: readonly JobCard[]) => Object.fromEntries(cards.map((card) => [card.id, card]))

const isFinished = (card: JobCard | undefined) => card?.group === 'finished'

function without<T>(record: Record<string, T>, ids: readonly string[]) {
  if (!ids.some((id) => id in record)) return record
  return Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)))
}

function withCards(details: Record<string, JobDetail>, cards: readonly JobCard[]) {
  const open = cards.filter((card) => details[card.id])
  if (open.length === 0) return details
  const next = { ...details }
  for (const card of open) {
    const detail = next[card.id]
    if (detail) next[card.id] = { ...detail, card }
  }
  return next
}

export function setJobBoard(board: JobBoardState, cards: JobCard[], omitted: number) {
  const read = cards.filter(isFinished).length
  useJobs.setState((state) => ({
    board,
    cards: byId(cards),
    omitted,
    error: null,
    finished: { [ALL_PROJECTS]: { read, hasMore: board.counts.finished > read } },
    details: withCards(state.details, cards),
    gone: {}
  }))
}

export function setJobsError(message: string) {
  useJobs.setState({ error: message })
}

// A job that left the finished ones moves the later ones up, so the next page starts earlier. One that joined them
// moves nothing here: the next page then repeats a card, which is put in by its id.
function shiftPages(
  finished: Record<string, FinishedPages>,
  before: Record<string, JobCard>,
  change: { cards: readonly JobCard[]; removed: readonly string[] }
) {
  const left = [
    ...change.cards.flatMap((card) => (isFinished(before[card.id]) && !isFinished(card) ? [before[card.id]] : [])),
    ...change.removed.flatMap((id) => (isFinished(before[id]) ? [before[id]] : []))
  ]
  if (left.length === 0) return finished
  return Object.fromEntries(
    Object.entries(finished).map(([key, pages]) => {
      const count = key === ALL_PROJECTS ? left.length : left.filter((card) => card?.projectId === key).length
      return [key, { ...pages, read: Math.max(0, pages.read - count) }]
    })
  )
}

export function changeJobs(cards: JobCard[], removed: string[], board: JobBoardState | null) {
  useJobs.setState((state) => ({
    board: board ?? state.board,
    cards: { ...without(state.cards, removed), ...byId(cards) },
    finished: shiftPages(state.finished, state.cards, { cards, removed }),
    details: withCards(without(state.details, removed), cards),
    gone: removed.length === 0 ? state.gone : { ...state.gone, ...Object.fromEntries(removed.map((id) => [id, true])) }
  }))
}

export function addFinishedJobs(key: string, from: number, cards: JobCard[], hasMore: boolean) {
  useJobs.setState((state) => ({
    cards: { ...state.cards, ...byId(cards) },
    finished: { ...state.finished, [key]: { read: from + cards.length, hasMore: hasMore && cards.length > 0 } }
  }))
}

export function addFoundJobs(cards: JobCard[]) {
  useJobs.setState((state) => ({ cards: { ...state.cards, ...byId(cards) } }))
}

export function setJobDetail(detail: JobDetail) {
  const { id } = detail.card
  useJobs.setState((state) => ({
    cards: { ...state.cards, [id]: detail.card },
    details: { ...state.details, [id]: detail },
    detailErrors: without(state.detailErrors, [id])
  }))
}

export function setJobDetailError(jobId: string, message: string) {
  useJobs.setState((state) => ({ detailErrors: { ...state.detailErrors, [jobId]: message } }))
}

export function setJobGone(jobId: string) {
  changeJobs([], [jobId], null)
}

export function setPendingLook(look: JobLook | null) {
  useJobs.setState({ pendingLook: look })
}

export function setDeletedHere(jobId: string) {
  useJobs.setState({ deletedHere: jobId })
}

const NONE: readonly number[] = []

export function useAddedFollowUps(jobId: string, at: number) {
  return useJobs((state) => state.addedFollowUps[`${jobId}:${at}`] ?? NONE)
}

export function keepAddedFollowUps(jobId: string, at: number, picks: readonly number[]) {
  const key = `${jobId}:${at}`
  useJobs.setState((state) => ({
    addedFollowUps: { ...state.addedFollowUps, [key]: [...(state.addedFollowUps[key] ?? NONE), ...picks] }
  }))
}

export function resetJobs() {
  useJobs.setState(EMPTY)
}

export function useJobCard(id: string | undefined) {
  return useJobs((state) => (id === undefined ? undefined : (state.cards[id] ?? state.details[id]?.card)))
}

export const jobOfThread = (threadId: string, { cards } = useJobs.getState()) =>
  Object.values(cards).find((card) => card.threadId === threadId)

export function useJobOfThread(threadId: string) {
  return useJobs((state) => jobOfThread(threadId, state))
}

const THREAD_REASONS: ReadonlySet<string | undefined> = new Set(['question', 'approval', 'confirm'])

// Its thread asks and says so on its own.
export const isAskedInThread = (card: JobCard) => card.threadId !== null && THREAD_REASONS.has(card.reason?.kind)

export function jobTitle(id: string) {
  return useJobs.getState().cards[id]?.title
}
