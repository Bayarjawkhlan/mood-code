import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { locationKeyOf, useWorkspace } from '@/features/workspace/store'
import { splitsFit } from './fit'
import { pageKey, useSplits } from './store'
import type { Split } from './types'

export const focusSplit = (index: number) => {
  const splits = useSplits.getState()
  const split = splits.splits[index]
  if (!split) return
  splits.focus(index)
  const workspace = useWorkspace.getState()
  const thread = workspace.threads.find((candidate) => candidate.id === split.threadId)
  const key = thread ? locationKeyOf(thread) : null
  if (key !== null && key !== workspace.activeProjectKey) workspace.setActiveProjectKey(key)
}

const isScheduleChatShown = (threadId: string) => {
  const link = useWorkspace.getState().threads.find((thread) => thread.id === threadId)?.schedule
  if (link?.role !== 'chat') return false
  const { scheduleId } = link
  return useSplits
    .getState()
    .splits.some((split) => split.page?.kind === 'schedule' && split.page.scheduleId === scheduleId)
}

// `viewingThreadId` is null while the thread area shows a draft or nothing, so no split is on screen then.
export const isThreadShown = (threadId: string) =>
  (useWorkspace.getState().viewingThreadId !== null &&
    useSplits.getState().splits.some((split) => !split.page && split.threadId === threadId)) ||
  isScheduleChatShown(threadId)

export const splitKey = (split: Split | undefined) => {
  if (!split) return null
  return split.page ? pageKey(split.page) : `${split.threadId}/${split.subId ?? ''}`
}

export const splitsLayout = (splits: Array<Split>) => Object.fromEntries(splits.map((split) => [split.id, split.size]))

export const hasRoomForSplit = () => {
  const { splits, areaWidth } = useSplits.getState()
  return splitsFit(splits.length + 1, areaWidth)
}

export const useHasRoomForSplit = () => useSplits((state) => splitsFit(state.splits.length + 1, state.areaWidth))

export const useIsThreadInSplit = (threadId: string) =>
  useSplits((state) => state.splits.some((split) => !split.page && split.threadId === threadId))

export const notEnoughRoom = () =>
  toast(t`Not enough room`, { description: t`Close a split, the right panel or the right sidebar to add another.` })

export const openSplitPicker = () => {
  if (hasRoomForSplit()) useSplits.getState().setPickerOpen(true)
  else notEnoughRoom()
}

let startupHandled = false
let restoredKey: string | null = null

// The app always launches on `/`; only the first route load reopens the saved splits.
export const takeStartupSplit = () => {
  if (startupHandled) return null
  startupHandled = true
  const { splits, focused } = useSplits.getState()
  const split = splits[focused]
  restoredKey = splitKey(split)
  return split ?? null
}

// True until the focused split first shows something else, so the split reopened at launch keeps the saved project.
export const isRestoredFocus = (key: string | null) => {
  if (key !== restoredKey) restoredKey = null
  return key !== null && key === restoredKey
}
