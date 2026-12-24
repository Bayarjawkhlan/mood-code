import { create } from 'zustand'
import type {
  DirGrantRequest,
  FindScope,
  FindTarget,
  PendingApproval,
  PendingQuestion,
  QuestionsDraft,
  RewindRequest
} from './types'

type PendingStore<T> = {
  byThread: Record<string, Array<T>>
  add: (threadId: string, request: T) => void
  remove: (threadId: string, requestId: string) => void
  clear: (threadId: string) => void
}

// Not persisted: a pending request lives only as long as the CLI process that asked.
const pendingStore = <T extends { requestId: string }>(none: Array<T>) =>
  create<PendingStore<T>>()((set) => ({
    byThread: {},
    add: (threadId, request) =>
      set((state) => ({
        byThread: { ...state.byThread, [threadId]: [...(state.byThread[threadId] ?? none), request] }
      })),
    remove: (threadId, requestId) =>
      set((state) => {
        const current = state.byThread[threadId]
        if (!current?.some((request) => request.requestId === requestId)) return state
        return {
          byThread: { ...state.byThread, [threadId]: current.filter((request) => request.requestId !== requestId) }
        }
      }),
    clear: (threadId) =>
      set((state) => {
        if (!state.byThread[threadId]?.length) return state
        return { byThread: { ...state.byThread, [threadId]: none } }
      })
  }))

const NO_APPROVALS: Array<PendingApproval> = []
const NO_QUESTIONS: Array<PendingQuestion> = []

export const useApprovals = pendingStore(NO_APPROVALS)

export const useQuestions = pendingStore(NO_QUESTIONS)

export const usePendingApprovals = (threadId: string) =>
  useApprovals((state) => state.byThread[threadId] ?? NO_APPROVALS)

export const usePendingQuestions = (threadId: string) =>
  useQuestions((state) => state.byThread[threadId] ?? NO_QUESTIONS)

export const useNeedsApproval = (threadId: string) =>
  useApprovals((state) => (state.byThread[threadId]?.length ?? 0) > 0)

export const useNeedsInput = (threadId: string) => useQuestions((state) => (state.byThread[threadId]?.length ?? 0) > 0)

export const useHasPendingRequest = (threadId: string) => {
  const needsApproval = useNeedsApproval(threadId)
  const needsInput = useNeedsInput(threadId)
  return needsApproval || needsInput
}

// Kept outside the panel so answers in progress survive switching threads.
type QuestionDraftsStore = {
  byRequest: Record<string, QuestionsDraft>
  save: (requestId: string, draft: QuestionsDraft) => void
  drop: (requestId: string) => void
}

export const useQuestionDrafts = create<QuestionDraftsStore>()((set) => ({
  byRequest: {},
  save: (requestId, draft) => set((state) => ({ byRequest: { ...state.byRequest, [requestId]: draft } })),
  drop: (requestId) =>
    set((state) => {
      if (!(requestId in state.byRequest)) return state
      const { [requestId]: _dropped, ...rest } = state.byRequest
      return { byRequest: rest }
    })
}))

// Not persisted: one request per send that attaches folders outside the thread's root, answered in order.
type DirGrantsStore = {
  requests: Array<DirGrantRequest>
  ask: (dirs: Array<string>, withheld: Array<string>) => Promise<boolean>
  answer: (request: DirGrantRequest, granted: boolean) => void
}

export const useDirGrants = create<DirGrantsStore>()((set, get) => ({
  requests: [],
  ask: (dirs, withheld) =>
    new Promise<boolean>((resolve) => set((state) => ({ requests: [...state.requests, { dirs, withheld, resolve }] }))),
  answer: (request, granted) => {
    if (!get().requests.includes(request)) return
    set((state) => ({ requests: state.requests.filter((pending) => pending !== request) }))
    request.resolve(granted)
  }
}))

// Not persisted: the last title asked for wins, so an older answer that comes later is dropped.
type TitleRequestStore = {
  byThread: Record<string, string>
  start: (threadId: string, requestId: string) => void
  finish: (threadId: string, requestId: string) => void
}

export const useTitleRequests = create<TitleRequestStore>()((set) => ({
  byThread: {},
  start: (threadId, requestId) => set((state) => ({ byThread: { ...state.byThread, [threadId]: requestId } })),
  finish: (threadId, requestId) =>
    set((state) => {
      if (state.byThread[threadId] !== requestId) return state
      const { [threadId]: _done, ...byThread } = state.byThread
      return { byThread }
    })
}))

export const useKeepAwake = create<{ isHeld: boolean }>()(() => ({ isHeld: false }))

// Not persisted: menus outside the chat ask for a rewind here, and that thread's chat shows the dialog.
type RewindStore = { request: RewindRequest | null; open: (request: RewindRequest) => void; close: () => void }

export const useRewind = create<RewindStore>()((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null })
}))

// Not persisted. A chat is a thread or one of its sub-threads; `asked` grows with every ask, so ⌘F in an open panel
// goes back to its field.
type FindStore = {
  panels: Record<string, { scope: FindScope; asked: number }>
  targets: Record<string, FindTarget>
  jumps: number
  isOnlyMine: boolean
  open: (chatId: string, scope: FindScope) => void
  close: (chatId: string) => void
  jump: (target: Omit<FindTarget, 'at'>) => void
  leave: (chatId: string) => void
  setOnlyMine: (isOnlyMine: boolean) => void
}

export const useThreadFind = create<FindStore>()((set) => ({
  panels: {},
  targets: {},
  jumps: 0,
  isOnlyMine: false,
  open: (chatId, scope) =>
    set((state) => ({
      panels: { ...state.panels, [chatId]: { scope, asked: (state.panels[chatId]?.asked ?? 0) + 1 } }
    })),
  close: (chatId) =>
    set((state) => {
      const { [chatId]: _closed, ...panels } = state.panels
      return { panels }
    }),
  jump: (target) =>
    set((state) => {
      const at = state.jumps + 1
      return { jumps: at, targets: { ...state.targets, [target.chatId]: { ...target, at } } }
    }),
  leave: (chatId) =>
    set((state) => {
      const { [chatId]: _closed, ...panels } = state.panels
      const { [chatId]: _left, ...targets } = state.targets
      return { panels, targets }
    }),
  setOnlyMine: (isOnlyMine) => set({ isOnlyMine })
}))
