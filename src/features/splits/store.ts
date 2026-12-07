import { create } from 'zustand'

import { newId, useWorkspace } from '@/features/workspace/store'
import type { Session } from '@/features/workspace/types'

import { MAX_SPLITS } from './constants'
import type { Split, SplitPage } from './types'

type SplitsStore = {
  splits: Array<Split>
  focused: number
  isPickerOpen: boolean
  show: (sessionId: string, subId: string | null) => void
  showPage: (page: SplitPage) => void
  openInSplit: (sessionId: string) => void
  focus: (index: number) => void
  close: (index: number) => void
  resize: (sizes: Record<string, number>) => void
  setPickerOpen: (open: boolean) => void
}

export const pageKey = (page: SplitPage) => (page.kind === 'schedule' ? `schedule:${page.scheduleId}` : page.kind)

const evenSizes = (splits: Array<Split>) => splits.map((split) => ({ ...split, size: 100 / splits.length }))

const scaledTo100 = (splits: Array<Split>) => {
  const total = splits.reduce((sum, split) => sum + split.size, 0)
  return total > 0 ? splits.map((split) => ({ ...split, size: (split.size / total) * 100 })) : evenSizes(splits)
}

const withoutSplit = (splits: Array<Split>, focused: number, index: number) => {
  const closed = splits[index]
  if (!closed) return { splits, focused }
  const neighbor = index > 0 ? index - 1 : index + 1
  const rest = splits
    .map((split, at) => (at === neighbor ? { ...split, size: split.size + closed.size } : split))
    .filter((_, at) => at !== index)
  const next = index < focused || (index === focused && index > 0) ? focused - 1 : focused
  return { splits: rest, focused: Math.max(0, Math.min(next, rest.length - 1)) }
}

const newSplit = (sessionId: string, subId: string | null, size: number): Split => ({
  id: newId(),
  sessionId,
  subId,
  size
})

export const useSplits = create<SplitsStore>()((set, get) => ({
  splits: [],
  focused: 0,
  isPickerOpen: false,
  show: (sessionId, subId) => {
    const { splits, focused } = get()
    if (splits.length === 0) {
      set({ splits: [newSplit(sessionId, subId, 100)], focused: 0 })
      return
    }
    const shownAt = splits.findIndex((split) => !split.page && split.sessionId === sessionId)
    const target = shownAt === -1 ? focused : shownAt
    const current = splits[target]
    if (!current) return
    const changed = current.page !== undefined || current.sessionId !== sessionId || current.subId !== subId
    if (!changed && target === focused) return
    set({
      focused: target,
      splits: changed
        ? splits.map((split, at) => (at === target ? { id: split.id, size: split.size, sessionId, subId } : split))
        : splits
    })
  },
  showPage: (page) => {
    const { splits, focused } = get()
    if (splits.length === 0) {
      set({ splits: [{ ...newSplit('', null, 100), page }], focused: 0 })
      return
    }
    const key = pageKey(page)
    const shownAt = splits.findIndex((split) => split.page && pageKey(split.page) === key)
    const target = shownAt === -1 ? focused : shownAt
    if (shownAt !== -1 && target === focused) return
    set({
      focused: target,
      splits:
        shownAt === -1
          ? splits.map((split, at) =>
              at === target ? { id: split.id, size: split.size, sessionId: '', subId: null, page } : split
            )
          : splits
    })
  },
  openInSplit: (sessionId) => {
    const { splits, focused } = get()
    if (splits.length >= MAX_SPLITS || splits.some((split) => split.sessionId === sessionId)) return
    const at = splits.length === 0 ? 0 : focused + 1
    const next = [...splits.slice(0, at), newSplit(sessionId, null, 0), ...splits.slice(at)]
    set({ splits: evenSizes(next), focused: at })
  },
  focus: (index) => {
    if (index !== get().focused && index >= 0 && index < get().splits.length) set({ focused: index })
  },
  close: (index) => set((state) => withoutSplit(state.splits, state.focused, index)),
  resize: (sizes) =>
    set((state) => ({ splits: state.splits.map((split) => ({ ...split, size: sizes[split.id] ?? split.size })) })),
  setPickerOpen: (isPickerOpen) => set({ isPickerOpen })
}))

useWorkspace.subscribe((state, previous) => {
  if (state.sessions === previous.sessions || state.sessions.length >= previous.sessions.length) return
  const kept = new Set(state.sessions.map((session) => session.id))
  let { splits, focused } = useSplits.getState()
  for (let index = splits.length - 1; index >= 0; index--) {
    const split = splits[index]
    if (split && !split.page && !kept.has(split.sessionId)) ({ splits, focused } = withoutSplit(splits, focused, index))
  }
  if (splits !== useSplits.getState().splits) useSplits.setState({ splits, focused })
})

export const splitsSnapshot = () => {
  const { splits, focused } = useSplits.getState()
  return { splits, focused }
}

const parsePage = (raw: unknown): SplitPage | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { kind, scheduleId } = raw as Record<string, unknown>
  if (kind === 'schedules') return { kind }
  return kind === 'schedule' && typeof scheduleId === 'string' ? { kind, scheduleId } : null
}

const parseSize = (size: unknown) => (typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 0)

const parseSplit = (raw: unknown, sessions: ReadonlyMap<string, Session>): Split | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, sessionId, subId, size, page: rawPage } = raw as Record<string, unknown>
  const page = parsePage(rawPage)
  if (typeof id === 'string' && page) return { id, sessionId: '', subId: null, size: parseSize(size), page }
  if (typeof id !== 'string' || typeof sessionId !== 'string') return null
  const session = sessions.get(sessionId)
  if (!session) return null
  const knownSub = typeof subId === 'string' && session.subSessions.some((sub) => sub.id === subId)
  return {
    id,
    sessionId,
    subId: knownSub ? subId : null,
    size: parseSize(size)
  }
}

export const hydrateSplits = (data: unknown, sessions: Array<Session>) => {
  if (typeof data !== 'object' || data === null) return
  const { splits: rawSplits, focused: rawFocused } = data as Record<string, unknown>
  if (!Array.isArray(rawSplits)) return
  const byId = new Map(sessions.map((session) => [session.id, session]))
  const seen = new Set<string>()
  const splits: Array<Split> = []
  let focused = 0
  rawSplits.forEach((raw, index) => {
    const split = parseSplit(raw, byId)
    const key = split?.page ? pageKey(split.page) : split?.sessionId
    if (!split || key === undefined || seen.has(key) || splits.length >= MAX_SPLITS) return
    seen.add(key)
    if (index === rawFocused) focused = splits.length
    splits.push(split)
  })
  useSplits.setState({ splits: scaledTo100(splits), focused })
}
