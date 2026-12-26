import type { Thread } from '@/features/workspace/types'
import { worksIn } from './targets'

const removing = new Map<string, Promise<void>>()

export const isBeingRemoved = (target: string) => removing.has(target)

// Never rejects: a failed removal leaves the worktree in place, and the turn goes on in it.
export const removalOf = (thread: Thread) => {
  for (const [target, removal] of removing) if (worksIn(thread, target)) return removal
  return null
}

// `remove` also moves the threads off the worktree, so a turn that waited reads the folder it has by then.
export const holdTurnsWhile = async <T>(target: string, remove: () => Promise<T>) => {
  let release = () => {}
  removing.set(
    target,
    new Promise((resolve) => {
      release = resolve
    })
  )
  try {
    return await remove()
  } finally {
    removing.delete(target)
    release()
  }
}

const reading = new Set<string>()

export const isBeingRead = (target: string) => reading.has(target)

// A file deleted while a run's changes are read would go into its pull request as one the run deleted.
export const holdRemovalsWhile = async <T>(target: string, read: () => Promise<T>) => {
  reading.add(target)
  try {
    return await read()
  } finally {
    reading.delete(target)
  }
}

type LeaveListener = (threadId: string) => Promise<void>

let leaveListener: LeaveListener = () => Promise.resolve()

// `threads/utils` ends the agent's session here; importing it would be a cycle.
export const onWorktreeLeft = (listener: LeaveListener) => {
  leaveListener = listener
}

export const leftWorktree = (threadId: string) => leaveListener(threadId)
