import { startWarnings } from './engine'
import type { Board, JobsWorld, StartWarning } from './engine'
import type { Job, JobColumn, JobView } from './types'

export type Move =
  | { kind: 'none' }
  // The agent waits for an answer, and a move never gives one.
  | { kind: 'answerFirst' }
  | { kind: 'queue' }
  | { kind: 'start'; warnings: Array<StartWarning> }
  | { kind: 'goOn'; warnings: Array<StartWarning> }
  | { kind: 'unqueue'; keepsWork: boolean }
  | { kind: 'pause' }
  | { kind: 'giveUp' }
  | { kind: 'finish' }
  // Handed in, but the check or the review has not let it through.
  | { kind: 'takeAsIs' }
  | { kind: 'close'; hasWork: boolean }
  | { kind: 'reopen' }
  | { kind: 'copy'; to: 'pending' | 'waiting' }

export type MoveContext = { world: JobsWorld; board: Board }

export const hasWork = (job: Job, world: Pick<JobsWorld, 'threads'>) =>
  job.threadId !== null &&
  world.threads.some((thread) => thread.id === job.threadId && thread.items.some((item) => item.kind === 'user'))

const isAsking = (view: JobView) => view.isOpen && view.group === 'needsYou'

const toImplementing = (job: Job, view: JobView, { world, board }: MoveContext): Move => {
  if (view.column === 'implementing') return { kind: 'none' }
  if (isAsking(view)) return { kind: 'answerFirst' }
  // The turn is still on its way out; the job can go on once it has ended.
  if (view.isOpen) return { kind: 'none' }
  const isKept = hasWork(job, world)
  if (view.column === 'done' && isKept) return { kind: 'reopen' }
  if (view.column === 'done' && job.threadId !== null) return { kind: 'copy', to: 'waiting' }
  return {
    kind: isKept ? 'goOn' : 'start',
    warnings: startWarnings(job, world, board)
  }
}

// What a drop on a column does. The menu and the keyboard ask the same question, so the three can never differ.
export const planMove = (job: Job, to: JobColumn, context: MoveContext): Move => {
  const view = context.board.views.get(job.id)
  if (!view) return { kind: 'none' }
  const from = view.column
  const isKept = hasWork(job, context.world)
  switch (to) {
    case 'pending':
      if (from === 'pending') return { kind: 'none' }
      if (from === 'done') return { kind: 'copy', to: 'pending' }
      return view.isOpen || from === 'implementing' ? { kind: 'giveUp' } : { kind: 'unqueue', keepsWork: isKept }
    case 'waiting':
      if (from === 'pending') return { kind: 'queue' }
      if (from === 'done') return { kind: 'copy', to: 'waiting' }
      return from === 'implementing' ? { kind: 'pause' } : { kind: 'none' }
    case 'implementing':
      return toImplementing(job, view, context)
    case 'done':
      if (from === 'done') return { kind: 'none' }
      if (context.board.gates.has(job.id)) return { kind: 'takeAsIs' }
      return view.isOpen || from === 'implementing' ? { kind: 'finish' } : { kind: 'close', hasWork: isKept }
  }
}

// Puts `id` before `beforeId`, or at the end, and gives the whole group new places.
export const reorder = (ids: ReadonlyArray<string>, id: string, beforeId: string | null): Array<string> => {
  if (id === beforeId) return [...ids]
  const rest = ids.filter((candidate) => candidate !== id)
  const at = beforeId === null ? -1 : rest.indexOf(beforeId)
  rest.splice(at === -1 ? rest.length : at, 0, id)
  return rest
}
