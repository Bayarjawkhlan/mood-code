const MANUAL_KEY = 'disable-model-invocation'

const frontMatterRange = (text: string) => {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)^---\s*$/m.exec(text)
  if (match?.index !== 0) return null
  const body = match[1] ?? ''
  const start = match[0].indexOf(body)
  return { start, end: start + body.length, body }
}

export const isManualOnly = (text: string) => {
  const range = frontMatterRange(text)
  if (!range) return false
  return range.body
    .split(/\r?\n/)
    .some((line) => new RegExp(`^${MANUAL_KEY}:\\s*["']?true["']?\\s*$`).test(line.trim()))
}

export const setManualOnly = (text: string, isManual: boolean) => {
  if (isManualOnly(text) === isManual) return text
  const range = frontMatterRange(text)
  if (!range) return isManual ? `---\n${MANUAL_KEY}: true\n---\n\n${text}` : text
  const lines = range.body.split('\n').filter((line) => !line.trim().startsWith(`${MANUAL_KEY}:`))
  if (lines.at(-1) === '') lines.pop()
  if (isManual) lines.push(`${MANUAL_KEY}: true`)
  const body = `${lines.join('\n')}\n`
  return text.slice(0, range.start) + body + text.slice(range.end)
}
