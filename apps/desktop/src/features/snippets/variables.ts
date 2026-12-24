import { language } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { baseName, isInside, relativeTo } from '@/features/files/paths'

type Place = { state: EditorState; path: string; root: string | null; clipboard: string; now: Date }

type CommentTokens = { line?: string; block?: { open: string; close: string } }

const padded = (value: number) => String(value).padStart(2, '0')

const named = (now: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', options).format(now)

const offsetOf = (now: Date) => {
  const minutes = -now.getTimezoneOffset()
  const size = Math.abs(minutes)
  return `${minutes < 0 ? '-' : '+'}${padded(Math.floor(size / 60))}:${padded(size % 60)}`
}

const commentTokens = (state: EditorState, pos: number): CommentTokens =>
  state.facet(language) ? (state.languageDataAt<CommentTokens>('commentTokens', pos)[0] ?? {}) : {}

const stemOf = (name: string) => (name.lastIndexOf('.') > 0 ? name.slice(0, name.lastIndexOf('.')) : name)

const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

const digits = (count: number, base: 10 | 16) =>
  Array.from(crypto.getRandomValues(new Uint8Array(count)), (byte) => (byte % base).toString(base)).join('')

// VS Code's variables. An empty text means it has no value here, so a default takes its place.
export const snippetVariable = (
  { state, path, root, clipboard, now }: Place,
  name: string,
  target: { from: number; to: number },
  index: number
): string | undefined => {
  const line = state.doc.lineAt(target.from)
  switch (name) {
    case 'SELECTION':
    case 'TM_SELECTED_TEXT':
      return state.sliceDoc(state.selection.ranges[index]?.from ?? 0, state.selection.ranges[index]?.to ?? 0)
    case 'TM_CURRENT_LINE':
      return line.text
    case 'TM_CURRENT_WORD': {
      const word = state.wordAt(target.from)
      return word ? state.sliceDoc(word.from, word.to) : ''
    }
    case 'TM_LINE_INDEX':
      return String(line.number - 1)
    case 'TM_LINE_NUMBER':
      return String(line.number)
    case 'CURSOR_INDEX':
      return String(index)
    case 'CURSOR_NUMBER':
      return String(index + 1)
    case 'TM_FILENAME':
      return baseName(path)
    case 'TM_FILENAME_BASE':
      return stemOf(baseName(path))
    case 'TM_DIRECTORY':
      return folderOf(path)
    case 'TM_DIRECTORY_BASE':
      return baseName(folderOf(path))
    case 'TM_FILEPATH':
      return path
    case 'RELATIVE_FILEPATH':
      return root !== null && isInside(root, path) ? relativeTo(root, path) : path
    case 'WORKSPACE_NAME':
      return root === null ? '' : baseName(root)
    case 'WORKSPACE_FOLDER':
      return root ?? ''
    case 'CLIPBOARD':
      return clipboard
    case 'CURRENT_YEAR':
      return String(now.getFullYear())
    case 'CURRENT_YEAR_SHORT':
      return String(now.getFullYear()).slice(-2)
    case 'CURRENT_MONTH':
      return padded(now.getMonth() + 1)
    case 'CURRENT_MONTH_NAME':
      return named(now, { month: 'long' })
    case 'CURRENT_MONTH_NAME_SHORT':
      return named(now, { month: 'short' })
    case 'CURRENT_DATE':
      return padded(now.getDate())
    case 'CURRENT_DAY_NAME':
      return named(now, { weekday: 'long' })
    case 'CURRENT_DAY_NAME_SHORT':
      return named(now, { weekday: 'short' })
    case 'CURRENT_HOUR':
      return padded(now.getHours())
    case 'CURRENT_MINUTE':
      return padded(now.getMinutes())
    case 'CURRENT_SECOND':
      return padded(now.getSeconds())
    case 'CURRENT_SECONDS_UNIX':
      return String(Math.floor(now.getTime() / 1000))
    case 'CURRENT_TIMEZONE_OFFSET':
      return offsetOf(now)
    case 'RANDOM':
      return digits(6, 10)
    case 'RANDOM_HEX':
      return digits(6, 16)
    case 'UUID':
      return crypto.randomUUID()
    case 'LINE_COMMENT':
      return commentTokens(state, target.from).line ?? ''
    case 'BLOCK_COMMENT_START':
      return commentTokens(state, target.from).block?.open ?? ''
    case 'BLOCK_COMMENT_END':
      return commentTokens(state, target.from).block?.close ?? ''
    default:
      return undefined
  }
}
