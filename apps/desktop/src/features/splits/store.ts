import { create } from 'zustand'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { splitsFit } from './fit'
import type { Split, SplitPage } from './types'

type SplitsStore = {
  splits: Array<Split>
  focused: number
  isPickerOpen: boolean
  // The splits card's inner width in pixels, null until it is first measured.
  areaWidth: number | null
  show: (threadId: string, subId: string | null) => void
  showPage: (page: SplitPage) => void
  openInSplit: (threadId: string) => void
  focus: (index: number) => void
  close: (index: number) => void
  resize: (sizes: Record<string, number>) => void
  setPickerOpen: (open: boolean) => void
  setAreaWidth: (areaWidth: number) => void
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

const newSplit = (threadId: string, subId: string | null, size: number): Split => ({
  id: newId(),
  threadId,
  subId,
  size
})

export const useSplits = create<SplitsStore>()((set, get) => ({
  splits: [],
  focused: 0,
  isPickerOpen: false,
  areaWidth: null,
  show: (threadId, subId) => {
    const { splits, focused } = get()
    if (splits.length === 0) {
      set({ splits: [newSplit(threadId, subId, 100)], focused: 0 })
      return
    }
    const shownAt = splits.findIndex((split) => !split.page && split.threadId === threadId)
    const target = shownAt === -1 ? focused : shownAt
    const current = splits[target]
    if (!current) return
    const changed = current.page !== undefined || current.threadId !== threadId || current.subId !== subId
    if (!changed && target === focused) return
    set({
      focused: target,
      splits: changed
        ? splits.map((split, at) => (at === target ? { id: split.id, size: split.size, threadId, subId } : split))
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
              at === target ? { id: split.id, size: split.size, threadId: '', subId: null, page } : split
            )
          : splits
    })
  },
  openInSplit: (threadId) => {
    const { splits, focused, areaWidth } = get()
    if (!splitsFit(splits.length + 1, areaWidth) || splits.some((split) => split.threadId === threadId)) return
    const at = splits.length === 0 ? 0 : focused + 1
    const next = [...splits.slice(0, at), newSplit(threadId, null, 0), ...splits.slice(at)]
    set({ splits: evenSizes(next), focused: at })
  },
  focus: (index) => {
    if (index !== get().focused && index >= 0 && index < get().splits.length) set({ focused: index })
  },
  close: (index) => set((state) => withoutSplit(state.splits, state.focused, index)),
  resize: (sizes) =>
    set((state) => ({ splits: state.splits.map((split) => ({ ...split, size: sizes[split.id] ?? split.size })) })),
  setPickerOpen: (isPickerOpen) => set({ isPickerOpen }),
  setAreaWidth: (areaWidth) => {
    if (areaWidth !== get().areaWidth) set({ areaWidth })
  }
}))

useWorkspace.subscribe((state, previous) => {
  if (state.threads === previous.threads || state.threads.length >= previous.threads.length) return
  const kept = new Set(state.threads.map((thread) => thread.id))
  let { splits, focused } = useSplits.getState()
  for (let index = splits.length - 1; index >= 0; index--) {
    const split = splits[index]
    if (split && !split.page && !kept.has(split.threadId)) ({ splits, focused } = withoutSplit(splits, focused, index))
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
  if (kind === 'schedules' || kind === 'inbox') return { kind }
  return kind === 'schedule' && typeof scheduleId === 'string' ? { kind, scheduleId } : null
}

const parseSize = (size: unknown) => (typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 0)

const parseSplit = (raw: unknown, threads: ReadonlyMap<string, Thread>): Split | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, threadId, subId, size, page: rawPage } = raw as Record<string, unknown>
  const page = parsePage(rawPage)
  if (typeof id === 'string' && page) return { id, threadId: '', subId: null, size: parseSize(size), page }
  if (typeof id !== 'string' || typeof threadId !== 'string') return null
  const thread = threads.get(threadId)
  if (!thread) return null
  const knownSub = typeof subId === 'string' && thread.subThreads.some((sub) => sub.id === subId)
  return {
    id,
    threadId,
    subId: knownSub ? subId : null,
    size: parseSize(size)
  }
}

export const hydrateSplits = (data: unknown, threads: Array<Thread>) => {
  if (typeof data !== 'object' || data === null) return
  const { splits: rawSplits, focused: rawFocused } = data as Record<string, unknown>
  if (!Array.isArray(rawSplits)) return
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const seen = new Set<string>()
  const splits: Array<Split> = []
  let focused = 0
  rawSplits.forEach((raw, index) => {
    const split = parseSplit(raw, byId)
    const key = split?.page ? pageKey(split.page) : split?.threadId
    if (!split || key === undefined || seen.has(key)) return
    seen.add(key)
    if (index === rawFocused) focused = splits.length
    splits.push(split)
  })
  useSplits.setState({ splits: scaledTo100(splits), focused })
}
