import { isInside, relativeTo } from '@/features/files/paths'
import type { SearchFile } from '@/lib/ipc'
import { isTicked, tickedIn } from './results'
import type { SearchOptions, Ticks } from './types'

const MAX_FILES = 60
const MAX_MATCHES = 150

type Ask = {
  query: string
  replacement: string
  options: SearchOptions
  showReplace: boolean
  files: ReadonlyArray<SearchFile>
  ticks: Ticks
}

export const quoted = (text: string) => {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), ([run]) => run.length))
  const fence = '`'.repeat(longest + 1)
  return longest > 0 ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

// Sent to an agent, so it stays English. What does not fit is counted, so the agent searches for the rest itself.
export const buildAsk = (root: string, { query, replacement, options, showReplace, files, ticks }: Ask) => {
  const rules = [
    options.isRegex ? 'regular expression' : 'plain text',
    ...(options.matchCase ? ['match case'] : []),
    ...(options.wholeWord ? ['whole words'] : [])
  ].join(', ')
  const picked = files.filter((file) => tickedIn(file, ticks) > 0)
  const total = picked.reduce((sum, file) => sum + tickedIn(file, ticks), 0)
  let left = MAX_MATCHES
  const list = picked.slice(0, MAX_FILES).map((file) => {
    const name = isInside(root, file.path) ? relativeTo(root, file.path) : file.path
    const shown = file.matches.filter((_, index) => isTicked(file, index, ticks)).slice(0, left)
    left -= shown.length
    const lines = shown.map(
      ({ line, before, text, after }) => `  - ${line}: ${quoted(`${before}${text}${after}`.trim())}`
    )
    const more = tickedIn(file, ticks) - shown.length
    return [`- ${name}`, ...lines, ...(more > 0 ? [`  - and ${more} more in this file`] : [])].join('\n')
  })
  const hidden = picked.length - list.length
  return [
    `I searched this project for ${quoted(query)} (${rules}) and picked ${total} matches in ${picked.length} files.`,
    ...(showReplace && replacement ? [`I had thought of replacing it with ${quoted(replacement)}.`] : []),
    'Change these places:',
    `${list.join('\n')}${hidden > 0 ? `\n- and ${hidden} more files` : ''}`,
    'What I want: '
  ].join('\n\n')
}
