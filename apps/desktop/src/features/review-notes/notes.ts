import { diff } from '@codemirror/merge'
import type { PrReviewComment } from '@/lib/ipc'
import type { LineRange, NoteSide, ReviewNote } from './types'

// GitHub shows three unchanged lines around every change, and only lines it shows take a line comment.
const GITHUB_CONTEXT_LINES = 3

export const splitLines = (text: string) => text.split('\n').map((line) => line.replace(/\r$/, ''))

export const quoteAt = (lines: ReadonlyArray<string>, { from, to }: LineRange) => lines.slice(from - 1, to)

const matchesAt = (lines: ReadonlyArray<string>, quote: ReadonlyArray<string>, start: number) =>
  quote.every((line, offset) => lines[start + offset] === line)

// The quoted lines stay where they were, move with lines added or removed above them (to the nearest copy), or the
// note turns outdated and keeps its old range.
export const reanchorNote = (note: ReviewNote, lines: ReadonlyArray<string>): ReviewNote => {
  const { quote } = note
  const start = note.from - 1
  if (quote.length > 0 && start + quote.length <= lines.length && matchesAt(lines, quote, start)) {
    return note.outdated ? { ...note, outdated: false } : note
  }
  let best: number | null = null
  for (let index = 0; index + quote.length <= lines.length && quote.length > 0; index += 1) {
    if (!matchesAt(lines, quote, index)) continue
    if (best === null || Math.abs(index - start) < Math.abs(best - start)) best = index
  }
  if (best === null) return note.outdated ? note : { ...note, outdated: true }
  return { ...note, from: best + 1, to: best + quote.length, outdated: false }
}

export const rangeLabel = ({ from, to }: LineRange) => (from === to ? `${from}` : `${from}-${to}`)

const fenceFor = (lines: ReadonlyArray<string>) => {
  const longest = Math.max(
    0,
    ...lines.map((line) => Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length)))
  )
  return '`'.repeat(Math.max(3, longest + 1))
}

const byPosition = (a: ReviewNote, b: ReviewNote) =>
  a.path.localeCompare(b.path) || a.side.localeCompare(b.side) || a.from - b.from || a.createdAt - b.createdAt

export type PromptSource = { kind: 'local' } | { kind: 'pr'; repo: string; number: number }

// Prompts go to the agent as written, so this text is never translated.
export const buildReviewPrompt = (notes: ReadonlyArray<ReviewNote>, source: PromptSource) => {
  const intro =
    source.kind === 'pr'
      ? `Here are my review notes on pull request ${source.repo}#${source.number}. Please address each one.`
      : 'Here are my review notes on your changes. Please address each one.'
  const sections = [...notes].sort(byPosition).map((note, index) => {
    const tags = [
      note.side === 'old' ? 'in the version before the change' : null,
      note.outdated ? 'outdated: these lines have changed since the note was written' : null
    ].filter((tag) => tag !== null)
    const heading = `${index + 1}. \`${note.path}:${rangeLabel(note)}\`${tags.length > 0 ? ` (${tags.join('; ')})` : ''}`
    const fence = fenceFor(note.quote)
    return [heading, fence, ...note.quote, fence, note.text.trim()].join('\n')
  })
  return [intro, ...sections].join('\n\n')
}

const lineAt = (text: string, offset: number) => {
  let line = 1
  for (let index = text.indexOf('\n'); index !== -1 && index < offset; index = text.indexOf('\n', index + 1)) line += 1
  return line
}

const merged = (ranges: Array<LineRange>) =>
  ranges
    .sort((a, b) => a.from - b.from)
    .reduce<Array<LineRange>>((all, range) => {
      const last = all.at(-1)
      if (last && range.from <= last.to + 1) last.to = Math.max(last.to, range.to)
      else all.push({ ...range })
      return all
    }, [])

// The line ranges a pull request's diff shows on each side, as GitHub cuts its hunks.
export const diffHunks = (original: string, modified: string, context = GITHUB_CONTEXT_LINES) => {
  const old: Array<LineRange> = []
  const added: Array<LineRange> = []
  for (const change of diff(original, modified)) {
    const fromA = lineAt(original, change.fromA)
    const toA = change.toA > change.fromA ? lineAt(original, change.toA - 1) : fromA
    const fromB = lineAt(modified, change.fromB)
    const toB = change.toB > change.fromB ? lineAt(modified, change.toB - 1) : fromB
    old.push({ from: Math.max(1, fromA - context), to: toA + context })
    added.push({ from: Math.max(1, fromB - context), to: toB + context })
  }
  return { old: merged(old), new: merged(added) } satisfies Record<NoteSide, Array<LineRange>>
}

const isInside = (range: LineRange, hunks: ReadonlyArray<LineRange>) =>
  hunks.some((hunk) => hunk.from <= range.from && range.to <= hunk.to)

export type FileVersions = { original: string; modified: string }

const quoted = (note: ReviewNote) => note.quote.map((line) => `> ${line}`).join('\n')

// Notes on lines GitHub's diff does not show, and notes already outdated, go in the review's body instead.
export const githubReview = (
  notes: ReadonlyArray<ReviewNote>,
  versions: ReadonlyMap<string, FileVersions>
): { comments: Array<PrReviewComment>; body: string } => {
  const comments: Array<PrReviewComment> = []
  const leftover: Array<string> = []
  for (const note of [...notes].sort(byPosition)) {
    const files = versions.get(note.path)
    const hunks = files ? diffHunks(files.original, files.modified) : null
    if (hunks && !note.outdated && isInside(note, hunks[note.side])) {
      comments.push({
        path: note.path,
        side: note.side === 'old' ? 'LEFT' : 'RIGHT',
        startLine: note.from,
        line: note.to,
        body: note.text.trim()
      })
    } else {
      leftover.push(`\`${note.path}:${rangeLabel(note)}\`\n${quoted(note)}\n\n${note.text.trim()}`)
    }
  }
  return { comments, body: leftover.join('\n\n') }
}
