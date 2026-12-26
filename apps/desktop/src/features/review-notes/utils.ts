import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { isOnBotPage } from '@/features/bots/chats'
import { errorText } from '@/features/pull-requests/utils'
import { isRunning, submitPrompt, threadRootIn } from '@/features/threads/utils'
import type { Project, Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { PrFile } from '@/lib/ipc'
import { buildReviewPrompt, githubReview, reanchorNote, splitLines } from './notes'
import type { FileVersions } from './notes'
import { reviewKey, useReviewNotes } from './store'
import type { ReviewNote, ReviewTarget } from './types'

const PICKER_LIMIT = 12

// Claude Code's Edit, MultiEdit, Write and NotebookEdit, Codex's edit, and the like in other agents.
const isEditTool = (name: string) => /edit|write|patch|replace/i.test(name)

const editedAny = (thread: Thread, paths: ReadonlyArray<string>) =>
  thread.items.some(
    (item) => item.kind === 'tool' && isEditTool(item.name) && paths.some((path) => item.detail.includes(path))
  )

const isLinkedTo = (thread: Thread, target: ReviewTarget) =>
  target.kind === 'pr' &&
  (thread.pullRequests ?? []).some((pr) => pr.repo === target.repo && pr.number === target.number)

const byRecent = (a: Thread, b: Thread) => b.updatedAt - a.updatedAt

export const takesReviews = (thread: Thread) =>
  thread.archivedAt === null && thread.schedule === undefined && thread.helper === undefined && !isOnBotPage(thread)

export const threadChoices = (
  projects: Array<Project>,
  threads: Array<Thread>,
  viewingThreadId: string | null,
  target: ReviewTarget
) => {
  const { root } = target
  const open = threads.filter(takesReviews)
  const inProject = open.filter(
    (thread) => isLinkedTo(thread, target) || (root !== null && threadRootIn(projects, thread) === root)
  )
  const viewing = open.find((thread) => thread.id === viewingThreadId)
  const pool = (inProject.length > 0 ? inProject : open).sort(byRecent).slice(0, PICKER_LIMIT)
  return viewing && !pool.includes(viewing) ? [viewing, ...pool] : pool
}

// The thread that made the changes, else the thread on screen, else the newest one in the project.
export const defaultThread = (
  choices: ReadonlyArray<Thread>,
  viewingThreadId: string | null,
  target: ReviewTarget,
  notes: ReadonlyArray<ReviewNote>
) => {
  const paths = [...new Set(notes.map((note) => note.path))]
  const author =
    choices.find((thread) => isLinkedTo(thread, target)) ?? choices.find((thread) => editedAny(thread, paths))
  return author ?? choices.find((thread) => thread.id === viewingThreadId) ?? choices[0] ?? null
}

// Files may have changed since the notes were written; outdated notes are still sent, marked as such.
export const reanchorLocal = async (root: string, notes: ReadonlyArray<ReviewNote>) => {
  const paths = [...new Set(notes.map((note) => note.path))]
  const versions = new Map<string, { original: string | null; modified: string | null }>()
  await Promise.all(
    paths.map(async (path) => {
      const found = await ipc.gitFileVersions(root, path).catch(() => null)
      if (found) versions.set(path, { original: found.original, modified: found.modified?.text ?? null })
    })
  )
  return notes.map((note) => {
    const files = versions.get(note.path)
    if (!files) return note
    const text = note.side === 'old' ? files.original : files.modified
    return reanchorNote(note, splitLines(text ?? ''))
  })
}

const snapshotOf = (target: ReviewTarget) => useReviewNotes.getState().reviews[reviewKey(target)] ?? []

export const discardReview = (target: ReviewTarget) => {
  const notes = snapshotOf(target)
  if (notes.length === 0) return
  useReviewNotes.getState().discard(reviewKey(target))
  toast(t`Review notes discarded`, {
    action: { label: t`Undo`, onClick: () => useReviewNotes.getState().replace(reviewKey(target), notes) }
  })
}

export const sendReview = async (target: ReviewTarget, thread: Thread) => {
  const sent = snapshotOf(target)
  if (sent.length === 0) return
  const notes = target.kind === 'local' ? await reanchorLocal(target.root, sent) : sent
  const text = buildReviewPrompt(
    notes,
    target.kind === 'pr' ? { kind: 'pr', repo: target.repo, number: target.number } : { kind: 'local' }
  )
  const wasRunning = isRunning(thread)
  if (!submitPrompt(thread.id, { text, images: [], attachments: [] })) return
  // Notes added while the files were read stay for the next review.
  useReviewNotes.getState().removeSent(reviewKey(target), new Set(sent.map((note) => note.id)))
  const title = thread.title
  toast.success(wasRunning ? t`Review queued for ${title}` : t`Review sent to ${title}`)
}

const loadVersions = async (repo: string, base: string, head: string, file: PrFile): Promise<FileVersions> => {
  const [original, modified] = await Promise.all([
    file.status === 'added' ? null : ipc.prFileText(repo, base, file.previousPath ?? file.path),
    file.status === 'removed' ? null : ipc.prFileText(repo, head, file.path)
  ])
  return { original: original ?? '', modified: modified ?? '' }
}

type PrTarget = Extract<ReviewTarget, { kind: 'pr' }>

// Resolves true once GitHub has the review. Notes GitHub cannot pin to a line go in the review's body.
export const postReview = async (
  target: PrTarget,
  head: string,
  base: string,
  files: ReadonlyArray<PrFile>
): Promise<boolean> => {
  const sent = snapshotOf(target)
  if (sent.length === 0) return false
  const id = toast.loading(t`Posting review comments…`)
  try {
    const versions = new Map<string, FileVersions>()
    await Promise.all(
      [...new Set(sent.map((note) => note.path))].map(async (path) => {
        const file = files.find((candidate) => candidate.path === path)
        if (file) versions.set(path, await loadVersions(target.repo, base, head, file))
      })
    )
    const notes = sent.map((note) => {
      const texts = versions.get(note.path)
      return texts ? reanchorNote(note, splitLines(note.side === 'old' ? texts.original : texts.modified)) : note
    })
    const { comments, body } = githubReview(notes, versions)
    await ipc.prAction(target.repo, target.number, { type: 'review', commitId: head, body, comments }, null)
    useReviewNotes.getState().removeSent(reviewKey(target), new Set(sent.map((note) => note.id)))
    toast.success(t`Review comments posted`, { id })
    return true
  } catch (error) {
    const { number } = target
    toast.error(t`gh could not post the review on #${number}`, { id, description: errorText(error) })
    return false
  }
}
