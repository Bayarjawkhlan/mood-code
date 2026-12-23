import { isInside, relativeTo } from '@/features/files/paths'
import { quoted } from '@/features/search/prompt'
import type { ProblemFile } from './types'

const MAX_PROBLEMS = 150
const MAX_MESSAGE = 600

const onOneLine = (text: string) => quoted(text.replace(/\s+/g, ' ').trim())

// Sent to an agent, so it stays English. What does not fit is counted, so the agent runs the checks for the rest itself.
export const buildFixPrompt = (root: string, files: ReadonlyArray<ProblemFile>) => {
  const total = files.reduce((sum, file) => sum + file.problems.length, 0)
  let left = MAX_PROBLEMS
  const list: Array<string> = []
  for (const file of files) {
    if (left <= 0) break
    const name = isInside(root, file.path) ? relativeTo(root, file.path) : file.path
    const shown = file.problems.slice(0, left)
    left -= shown.length
    const lines = shown.map(({ line, column, severity, message, code }) => {
      const text = message.replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE)
      return `  - ${line}:${column + 1} ${severity}${code ? ` (${onOneLine(code)})` : ''}: ${quoted(text)}`
    })
    list.push(`- ${onOneLine(name)}`, ...lines)
  }
  const more = total - MAX_PROBLEMS
  return [
    total === 1
      ? 'The checks of this project report a problem:'
      : `The checks of this project report ${total} problems:`,
    [...list, ...(more > 0 ? [`- and ${more} more`] : [])].join('\n'),
    'Fix the causes, not the messages: do not silence a check or loosen a type to make it pass. Then run the checks again.'
  ].join('\n\n')
}
