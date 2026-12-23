import { t } from '@lingui/core/macro'
import type { FileRead, TextFile, TextFormat } from '@/lib/ipc'

export const PLAIN_FORMAT: TextFormat = { encoding: 'utf8', lineEnding: 'lf' }

const unreadableReason = (read: Exclude<FileRead, { type: 'text' }>) => {
  switch (read.type) {
    case 'tooLarge': {
      const size = read.size
      return t`File is too large to open (${size} bytes)`
    }
    case 'binary':
      return t`Binary file: not shown in the editor`
    case 'unknownEncoding':
      return t`This file is not UTF-8 or UTF-16 text`
    case 'notAFile':
      return t`Not a regular file: not shown in the editor`
    case 'missing':
      return t`This file no longer exists`
  }
}

export const textOf = (read: FileRead): TextFile => {
  if (read.type === 'text') return read
  throw new Error(unreadableReason(read))
}

const BOM = '\uFEFF'

// The other computer sends a file's text as it is. A mixed file takes its commoner ending, since a save from here
// replaces the whole text there.
export const fromRawText = (raw: string): Pick<TextFile, 'text' | 'format'> => {
  const body = raw.startsWith(BOM) ? raw.slice(BOM.length) : raw
  const windows = body.split('\r\n').length - 1
  const unix = body.split('\n').length - 1 - windows
  return {
    text: body.replace(/\r\n?/g, '\n'),
    format: { encoding: body === raw ? 'utf8' : 'utf8Bom', lineEnding: windows > unix ? 'crlf' : 'lf' }
  }
}

export const toRawText = (text: string, { encoding, lineEnding }: TextFormat) => {
  const body = lineEnding === 'crlf' ? text.replaceAll('\n', '\r\n') : text
  return encoding === 'utf8Bom' ? BOM + body : body
}
