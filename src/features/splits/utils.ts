import { locationKeyOf, useWorkspace } from '@/features/workspace/store'

import { MAX_SPLITS } from './constants'
import { pageKey, useSplits } from './store'
import type { Split } from './types'

export const focusSplit = (index: number) => {
  const splits = useSplits.getState()
  const split = splits.splits[index]
  if (!split) return
  splits.focus(index)
  const workspace = useWorkspace.getState()
  const session = workspace.sessions.find((candidate) => candidate.id === split.sessionId)
  const key = session ? locationKeyOf(session) : null
  if (key !== null && key !== workspace.activeProjectKey) workspace.setActiveProjectKey(key)
}

const isScheduleChatShown = (sessionId: string) => {
  const link = useWorkspace.getState().sessions.find((session) => session.id === sessionId)?.schedule
  if (link?.role !== 'chat') return false
  const { scheduleId } = link
  return useSplits
    .getState()
    .splits.some((split) => split.page?.kind === 'schedule' && split.page.scheduleId === scheduleId)
}

// `viewingSessionId` is null while the session area shows a draft or nothing, so no split is on screen then.
export const isSessionShown = (sessionId: string) =>
  (useWorkspace.getState().viewingSessionId !== null &&
    useSplits.getState().splits.some((split) => !split.page && split.sessionId === sessionId)) ||
  isScheduleChatShown(sessionId)

export const splitKey = (split: Split | undefined) => {
  if (!split) return null
  return split.page ? pageKey(split.page) : `${split.sessionId}/${split.subId ?? ''}`
}

export const splitsLayout = (splits: Array<Split>) => Object.fromEntries(splits.map((split) => [split.id, split.size]))

const canOpenInSplit = (splits: Array<Split>, sessionId: string) =>
  splits.length < MAX_SPLITS && !splits.some((split) => !split.page && split.sessionId === sessionId)

export const useCanOpenInSplit = (sessionId: string) => useSplits((state) => canOpenInSplit(state.splits, sessionId))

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
