import type { CaseChange, FormatPart, SnippetPart, Transform } from './types'

const NAME = /[A-Za-z_][A-Za-z0-9_]*/y
const DIGITS = /\d+/y

const CASES: Record<string, CaseChange> = {
  upcase: 'upcase',
  downcase: 'downcase',
  capitalize: 'capitalize',
  camelcase: 'camelcase',
  pascalcase: 'pascalcase',
  snakecase: 'snakecase',
  kebabcase: 'kebabcase'
}

const MAX_DEPTH = 20

// Braces that are never closed are read again and again; past this many characters `${` is only text.
const MAX_WORK = 2_000_000

// VS Code's snippet syntax. What does not read as syntax stays as text, as it does there.
export const parseSnippet = (source: string): Array<SnippetPart> => {
  let at = 0
  let depth = 0
  let work = 0

  const match = (pattern: RegExp) => {
    pattern.lastIndex = at
    const found = pattern.exec(source)?.[0] ?? null
    if (found !== null) at += found.length
    return found
  }

  const take = (text: string) => {
    if (!source.startsWith(text, at)) return false
    at += text.length
    return true
  }

  // Up to one of `ends`, which is not taken. Null when the snippet ends first.
  const readUntil = (ends: string, escapable: string) => {
    let text = ''
    while (at < source.length) {
      work++
      const char = source[at] ?? ''
      const next = source[at + 1]
      if (char === '\\' && next !== undefined && escapable.includes(next)) {
        text += next
        at += 2
      } else if (ends.includes(char)) {
        return text
      } else {
        text += char
        at++
      }
    }
    return null
  }

  const readChoices = () => {
    const choices: Array<string> = []
    for (;;) {
      const choice = readUntil(',|', '$}\\,|')
      if (choice === null) return null
      choices.push(choice)
      if (take('|}')) return choices
      if (!take(',')) return null
    }
  }

  const readGroup = (): FormatPart | null => {
    const start = at
    at++
    const isBraced = take('{')
    const group = match(DIGITS)
    const plain = { kind: 'group' as const, group: Number(group), change: null, whenSet: null, whenEmpty: '' }
    if (group !== null && !isBraced) return plain
    if (group !== null && take('}')) return plain
    if (group !== null && take(':')) {
      if (take('/')) {
        const change = CASES[match(NAME) ?? '']
        if (change && take('}')) return { ...plain, change }
      } else if (take('+')) {
        const whenSet = readUntil('}', '$}\\')
        if (whenSet !== null && take('}')) return { ...plain, whenSet }
      } else if (take('?')) {
        const whenSet = readUntil(':', '$}\\:')
        const whenEmpty = whenSet !== null && take(':') ? readUntil('}', '$}\\') : null
        if (whenEmpty !== null && take('}')) return { ...plain, whenSet, whenEmpty }
      } else {
        take('-')
        const whenEmpty = readUntil('}', '$}\\')
        if (whenEmpty !== null && take('}')) return { ...plain, whenEmpty }
      }
    }
    at = start
    return null
  }

  const readTransform = (): Transform | null => {
    let pattern = ''
    while (at < source.length && source[at] !== '/') {
      work++
      if (source.startsWith('\\/', at)) {
        pattern += '/'
        at += 2
      } else {
        const length = source[at] === '\\' ? 2 : 1
        pattern += source.slice(at, at + length)
        at += length
      }
    }
    if (!take('/')) return null
    const format: Array<FormatPart> = []
    let text = ''
    const endText = () => {
      if (text) format.push({ kind: 'text', text })
      text = ''
    }
    while (at < source.length && source[at] !== '/') {
      work++
      const next = source[at + 1]
      if (source[at] === '\\' && next !== undefined) {
        text += next === 'n' ? '\n' : next === 't' ? '\t' : '$}\\/'.includes(next) ? next : `\\${next}`
        at += 2
        continue
      }
      const group = source[at] === '$' ? readGroup() : null
      if (group) {
        endText()
        format.push(group)
      } else {
        text += source[at] ?? ''
        at++
      }
    }
    endText()
    if (!take('/')) return null
    const flags = readUntil('}', '')
    return flags !== null && take('}') ? { pattern, flags, format } : null
  }

  // More than one part when it was never closed: its own beginning as text, and all there was after it.
  const readBraced = (start: number): Array<SnippetPart> | null => {
    const number = match(DIGITS)
    const name = number === null ? match(NAME) : null
    if (number === null && name === null) return null
    const part = (inner: Partial<Pick<SnippetPart & { kind: 'stop' }, 'parts' | 'choices' | 'transform'>>) => {
      const { parts = null, choices = null, transform = null } = inner
      if (name !== null) return [{ kind: 'variable' as const, name, parts, transform }]
      return [{ kind: 'stop' as const, number: Number(number), parts, choices, transform }]
    }
    if (take('}')) return part({})
    if (take(':')) {
      const opening = source.slice(start, at)
      const parts = readParts(true)
      return take('}') ? part({ parts }) : [{ kind: 'text', text: opening }, ...parts]
    }
    if (number !== null && take('|')) {
      const choices = readChoices()
      return choices ? part({ choices }) : null
    }
    if (take('/')) {
      const transform = readTransform()
      return transform ? part({ transform }) : null
    }
    return null
  }

  const readDollar = (): Array<SnippetPart> | null => {
    const start = at
    at++
    const number = match(DIGITS)
    if (number !== null) return [{ kind: 'stop', number: Number(number), parts: null, choices: null, transform: null }]
    const name = match(NAME)
    if (name !== null) return [{ kind: 'variable', name, parts: null, transform: null }]
    if (depth < MAX_DEPTH && work < MAX_WORK && take('{')) {
      depth++
      const parts = readBraced(start)
      depth--
      if (parts) return parts
    }
    at = start
    return null
  }

  const readParts = (isNested: boolean): Array<SnippetPart> => {
    const parts: Array<SnippetPart> = []
    let text = ''
    const endText = () => {
      if (text) parts.push({ kind: 'text', text })
      text = ''
    }
    while (at < source.length) {
      work++
      const char = source[at] ?? ''
      const next = source[at + 1]
      if (char === '\\' && next !== undefined && '$}\\'.includes(next)) {
        text += next
        at += 2
        continue
      }
      if (isNested && char === '}') break
      const read = char === '$' ? readDollar() : null
      if (read) {
        endText()
        for (const part of read) parts.push(part)
      } else {
        text += char
        at++
      }
    }
    endText()
    return parts
  }

  return readParts(false)
}

export const variablesIn = (parts: ReadonlyArray<SnippetPart>): Array<string> =>
  parts.flatMap((part) => {
    if (part.kind === 'text') return []
    const inner = variablesIn(part.parts ?? [])
    return part.kind === 'variable' ? [part.name, ...inner] : inner
  })
