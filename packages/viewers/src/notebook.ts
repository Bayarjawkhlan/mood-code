export type NotebookOutput =
  | { type: 'text'; text: string; isError: boolean }
  | { type: 'image'; src: string }
  | { type: 'html'; html: string }
  | { type: 'markdown'; text: string }

export type NotebookCell =
  | { type: 'markdown'; text: string }
  | { type: 'raw'; text: string }
  | { type: 'code'; text: string; count: number | null; outputs: Array<NotebookOutput> }

export type Notebook = { cells: Array<NotebookCell>; language: string }

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const listOf = (value: unknown): Array<Json> => (Array.isArray(value) ? value.filter(isRecord) : [])

const textOf = (value: unknown) => {
  if (typeof value === 'string') return value
  return Array.isArray(value) ? value.filter((line) => typeof line === 'string').join('') : ''
}

// oxlint-disable-next-line no-control-regex -- the escape character starts every colour code
const COLOUR_CODES = /\u001B\[[\d;?]*[A-Za-z]/g

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

const dataOutput = (data: Json): NotebookOutput | null => {
  const image = IMAGE_TYPES.find((type) => type in data)
  if (image) return { type: 'image', src: `data:${image};base64,${textOf(data[image]).replace(/\s/g, '')}` }
  if ('image/svg+xml' in data)
    return { type: 'image', src: `data:image/svg+xml;utf8,${encodeURIComponent(textOf(data['image/svg+xml']))}` }
  if ('text/html' in data) return { type: 'html', html: textOf(data['text/html']) }
  if ('text/markdown' in data) return { type: 'markdown', text: textOf(data['text/markdown']) }
  if ('text/plain' in data) return { type: 'text', text: textOf(data['text/plain']), isError: false }
  return null
}

const readOutput = (raw: Json): NotebookOutput | null => {
  switch (raw.output_type) {
    case 'stream':
      return { type: 'text', text: textOf(raw.text).replace(COLOUR_CODES, ''), isError: raw.name === 'stderr' }
    case 'error': {
      const trace = Array.isArray(raw.traceback) ? raw.traceback.filter((line) => typeof line === 'string') : []
      const text = trace.length > 0 ? trace.join('\n') : `${textOf(raw.ename)}: ${textOf(raw.evalue)}`
      return { type: 'text', text: text.replace(COLOUR_CODES, ''), isError: true }
    }
    case 'display_data':
    case 'execute_result':
      return isRecord(raw.data) ? dataOutput(raw.data) : null
    default:
      return null
  }
}

const readCell = (raw: Json): NotebookCell => {
  const text = textOf(raw.source ?? raw.input)
  if (raw.cell_type === 'markdown') return { type: 'markdown', text }
  if (raw.cell_type !== 'code') return { type: 'raw', text }
  return {
    type: 'code',
    text,
    count: typeof raw.execution_count === 'number' ? raw.execution_count : null,
    outputs: listOf(raw.outputs).flatMap((output) => readOutput(output) ?? [])
  }
}

// Null for text that is no notebook, or one whose last edit left the JSON broken.
export const parseNotebook = (text: string): Notebook | null => {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(raw)) return null
  // Version 3 kept its cells in worksheets.
  const cells = Array.isArray(raw.cells) ? raw.cells : listOf(raw.worksheets).flatMap((sheet) => listOf(sheet.cells))
  if (!Array.isArray(raw.cells) && !Array.isArray(raw.worksheets)) return null
  const metadata = isRecord(raw.metadata) ? raw.metadata : {}
  const language = isRecord(metadata.language_info) ? textOf(metadata.language_info.name) : ''
  return { cells: listOf(cells).map(readCell), language }
}
