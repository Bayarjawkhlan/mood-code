import { quoted } from '@/features/search/prompt'
import type { GitConflictFile, GitConflictKind } from '@/lib/ipc'

const MAX_FILES = 100

const NOTES: Record<GitConflictKind, string | null> = {
  bothChanged: null,
  deletedByUs: 'deleted on our side, changed on theirs',
  deletedByThem: 'changed on our side, deleted on theirs',
  other: 'added, renamed or deleted on both sides'
}

// A file name may hold line breaks, which must not start a line of their own here.
const onOneLine = (path: string) =>
  path.replace(/[\p{Cc}\u2028\u2029]/gu, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)

const lineOf = ({ path, kind, count }: GitConflictFile) => {
  const note = NOTES[kind] ?? (count === null ? 'not a text file' : count === 1 ? '1 conflict' : `${count} conflicts`)
  return `- ${quoted(onOneLine(path))}: ${note}`
}

// Sent to an agent, so it stays English.
export const buildConflictPrompt = (files: ReadonlyArray<GitConflictFile>) => {
  const more = files.length - MAX_FILES
  return [
    files.length === 1
      ? 'Git stopped with conflicts in this file:'
      : `Git stopped with conflicts in these ${files.length} files:`,
    [...files.slice(0, MAX_FILES).map(lineOf), ...(more > 0 ? [`- and ${more} more`] : [])].join('\n'),
    'Solve them. Look at what each side changed and why (`git log --merge -p` shows the commits), and keep what both meant to do instead of taking one side. Leave no conflict markers. Run the checks of this project afterwards.',
    'Do not commit, and do not continue or abort the merge or rebase. Tell me where you had to choose between the two sides.'
  ].join('\n\n')
}
