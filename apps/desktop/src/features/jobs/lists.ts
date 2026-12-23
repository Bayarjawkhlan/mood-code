import { MAX_CHECKS, MAX_PASTED_JOBS, MAX_TITLE_CHARS } from './constants'

export type ListedJob = { title: string; description: string; doneWhen: Array<string> }

const ITEM = /^(\s*)(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/

const HEADING = /^#{1,6}\s+/

const clean = (text: string) =>
  text
    .replace(/^\*\*(.+?)\*\*:?/, '$1')
    .replace(/\s+/g, ' ')
    .trim()

const cut = (text: string): Pick<ListedJob, 'title' | 'description'> =>
  text.length <= MAX_TITLE_CHARS
    ? { title: text, description: '' }
    : { title: `${text.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`, description: text }

// A pasted list: each item at the outer level is a job, and what is indented under it belongs to it. Checkboxes under
// an item become its "Done when". Plain lines are a list only when every line looks like a short title.
export const jobsInText = (text: string): Array<ListedJob> => {
  const lines = text.replaceAll('\r', '').split('\n')
  const matches = lines.map((line) => ITEM.exec(line))
  const indents = matches.flatMap((match) => (match ? [(match[1] ?? '').replaceAll('\t', '  ').length] : []))
  if (indents.length < 2) return plainLines(lines)
  const outer = Math.min(...indents)
  const jobs: Array<{ title: string; body: Array<string>; doneWhen: Array<string> }> = []
  lines.forEach((line, index) => {
    const match = matches[index]
    const indent = (match?.[1] ?? '').replaceAll('\t', '  ').length
    if (match && indent <= outer) {
      const title = clean(match[2] ?? '')
      if (title !== '') jobs.push({ title, body: [], doneWhen: [] })
      return
    }
    const job = jobs.at(-1)
    if (!job || line.trim() === '' || HEADING.test(line)) return
    if (match && /\[[ xX]\]/.test(line)) job.doneWhen.push(clean(match[2] ?? ''))
    else job.body.push(line.trim())
  })
  return jobs.slice(0, MAX_PASTED_JOBS).map(({ title, body, doneWhen }) => {
    const short = cut(title)
    return {
      title: short.title,
      description: [short.description, ...body].filter((part) => part !== '').join('\n'),
      doneWhen: doneWhen.filter((check) => check !== '').slice(0, MAX_CHECKS)
    }
  })
}

const MAX_PLAIN_LINE = 120

const plainLines = (lines: ReadonlyArray<string>): Array<ListedJob> => {
  const titles = lines.map((line) => line.trim()).filter((line) => line !== '')
  const isList = titles.length > 1 && titles.every((line) => line.length <= MAX_PLAIN_LINE && !/[.:;,]$/.test(line))
  return isList
    ? titles.slice(0, MAX_PASTED_JOBS).map((line) => ({ ...cut(clean(line.replace(HEADING, ''))), doneWhen: [] }))
    : []
}
