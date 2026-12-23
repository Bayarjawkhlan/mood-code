import { t } from '@lingui/core/macro'
import type { FileRead, TextFile, TextFormat } from '@/lib/ipc'

export const PLAIN_FORMAT: TextFormat = { encoding: 'utf8', lineEnding: 'lf' }

const unreadableReason = (read: Exclude<FileRead, { type: 'text' }>) => {
  switch (read.type) {
    case 'start':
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

export class UnreadableFile extends Error {
  readonly type: FileRead['type']

  constructor(read: Exclude<FileRead, { type: 'text' }>) {
    super(unreadableReason(read))
    this.type = read.type
  }
}

export const textOf = (read: FileRead): TextFile => {
  if (read.type === 'text') return read
  throw new UnreadableFile(read)
}

const BOM = '\uFEFF'

// Another computer sends a file's text as it is. One that cannot keep the endings of a mixed file apart when it saves
// gets the commoner one for all of it.
export const fromRawText = (raw: string, canKeepMixed: boolean): Pick<TextFile, 'text' | 'format'> => {
  const body = raw.startsWith(BOM) ? raw.slice(BOM.length) : raw
  const text = body.replace(/\r\n?/g, '\n')
  const breaks = text.split('\n').length - 1
  const windows = body.split('\r\n').length - 1
  const isMixed = body.includes('\r') && windows < breaks
  const commoner = windows * 2 > breaks ? 'crlf' : 'lf'
  return {
    text,
    format: { encoding: body === raw ? 'utf8' : 'utf8Bom', lineEnding: isMixed && canKeepMixed ? 'mixed' : commoner }
  }
}

export const toRawText = (text: string, { encoding, lineEnding }: TextFormat) => {
  const body = lineEnding === 'crlf' ? text.replaceAll('\n', '\r\n') : text
  return encoding === 'utf8Bom' ? BOM + body : body
}
