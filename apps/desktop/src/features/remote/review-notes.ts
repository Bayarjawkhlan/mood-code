import type { CommandOf, Outcome } from '@mood-code/protocol'
import { buildReviewPrompt } from '@/features/review-notes/notes'
import { reanchorLocal, takesReviews } from '@/features/review-notes/utils'
import { isRunning, submitPrompt, threadRootIn } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { failure, localThread, noThread, ok } from './lookup'
import { notesProblem, toReviewNotes } from './review-notes-views'

export const sendReviewNotes = async (command: CommandOf<'sendReviewNotes'>): Promise<Outcome> => {
  const problem = notesProblem(command.notes)
  if (problem !== null) return failure('badRequest', problem)
  const thread = localThread(command.threadId)
  if (!thread) return noThread(command.threadId)
  if (!takesReviews(thread)) return failure('invalidState', 'This thread takes no review notes.')
  const notes = toReviewNotes(command.notes)
  const root = thread.removedWorktree ? null : threadRootIn(useWorkspace.getState().projects, thread)
  // The old side of a turn's diff is the folder before that turn, which the last commit says nothing about.
  const placed =
    root === null
      ? notes
      : [
          ...notes.filter((note) => note.side === 'old'),
          ...(await reanchorLocal(
            root,
            notes.filter((note) => note.side === 'new')
          ))
        ]
  const current = localThread(thread.id)
  if (!current) return noThread(command.threadId)
  const disposition = isRunning(current) ? 'queued' : 'sent'
  const text = buildReviewPrompt(placed, { kind: 'local' })
  if (!submitPrompt(thread.id, { text, images: [], attachments: [] })) {
    return failure('invalidState', 'The desktop did not accept that prompt.')
  }
  return ok({ type: 'sendReviewNotes', disposition })
}
