import type { Text } from '@codemirror/state'

type Tidy = { trimTrailingSpaces: boolean; finalNewline: boolean }

export const tidyChanges = (doc: Text, { trimTrailingSpaces, finalNewline }: Tidy) => {
  const changes: Array<{ from: number; to?: number; insert?: string }> = []
  let end = 0
  let isOpen: boolean
  if (trimTrailingSpaces) {
    let from = 0
    for (const line of doc.iterLines()) {
      const { length } = line.replace(/[\t ]+$/, '')
      if (length < line.length) changes.push({ from: from + length, to: from + line.length })
      end = length
      from += line.length + 1
    }
    isOpen = end > 0
  } else {
    isOpen = doc.line(doc.lines).length > 0
  }
  if (finalNewline && isOpen) changes.push({ from: doc.length, insert: '\n' })
  return changes
}
