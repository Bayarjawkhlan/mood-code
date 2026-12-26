const FENCE = /^\s{0,3}(```|~~~)/

// Cuts a long Markdown text at blank lines into parts a list can show one at a time. A code block stays whole.
export function markdownChunks(text: string, size = 1500): string[] {
  const chunks: string[] = []
  let lines: string[] = []
  let length = 0
  let isCode = false
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) isCode = !isCode
    if (length >= size && !isCode && line.trim() === '') {
      chunks.push(lines.join('\n'))
      lines = []
      length = 0
      continue
    }
    lines.push(line)
    length += line.length + 1
  }
  if (lines.some((line) => line.trim() !== '')) chunks.push(lines.join('\n'))
  return chunks
}
