import type { CaseChange, FormatPart, ResolvedSnippet, ResolvedStop, SnippetPart, Transform } from './types'

const MAX_TRANSFORMED = 500
const MAX_TEXT = 200_000

// Placeholders that repeat each other double with every level.
const MAX_STOPS = 2000

// A repeated group can take a pattern in somebody else's snippet years to give up on.
const REPEATED_GROUP = /\)(?:[*+]|\{\d*,?\d*\})/

const words = (text: string) =>
  text
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .match(/[\p{L}\p{N}\p{M}]+/gu) ?? []

const capitalized = (text: string) => text.replace(/^./u, (letter) => letter.toUpperCase())

const withCase = (text: string, change: CaseChange | null) => {
  const lower = () => words(text).map((word) => word.toLowerCase())
  switch (change) {
    case 'upcase':
      return text.toUpperCase()
    case 'downcase':
      return text.toLowerCase()
    case 'capitalize':
      return capitalized(text)
    case 'pascalcase':
      return lower().map(capitalized).join('')
    case 'camelcase':
      return lower()
        .map((word, index) => (index === 0 ? word : capitalized(word)))
        .join('')
    case 'snakecase':
      return lower().join('_')
    case 'kebabcase':
      return lower().join('-')
    case null:
      return text
  }
}

const formatted = (format: ReadonlyArray<FormatPart>, groups: ReadonlyArray<string | undefined>) =>
  format
    .map((part) => {
      if (part.kind === 'text') return part.text
      const value = groups[part.group] ?? ''
      if (!value) return part.whenEmpty
      return part.whenSet ?? withCase(value, part.change)
    })
    .join('')

export const transformed = (text: string, { pattern, flags, format }: Transform) => {
  if (text.length > MAX_TRANSFORMED || REPEATED_GROUP.test(pattern)) return text
  let regex: RegExp
  try {
    regex = new RegExp(pattern, flags.replace(/[^gimsu]/g, ''))
  } catch {
    return text
  }
  let hasMatch = false
  const result = text.replace(regex, (...args: Array<unknown>) => {
    hasMatch = true
    const end = args.findIndex((arg) => typeof arg === 'number')
    return formatted(format, args.slice(0, end) as Array<string | undefined>)
  })
  // Without a match VS Code still writes what the format gives for empty groups.
  return hasMatch ? result : formatted(format, [])
}

type Resolving = {
  // The indentation of the line the snippet goes into, and one step of the file's own.
  base: string
  unit: string
  // Undefined for a name that is no variable, which becomes a stop with the name in it.
  variable: (name: string) => string | undefined
}

const leading = (line: string) => /^[\t ]*/.exec(line)?.[0] ?? ''

export const resolveSnippet = (
  parts: ReadonlyArray<SnippetPart>,
  { base, unit, variable }: Resolving
): ResolvedSnippet => {
  const stops: Array<ResolvedStop> = []
  const placeholders = new Map<number, SnippetPart & { kind: 'stop' }>()
  let highest = 0
  let text = ''
  let order = 0

  const survey = (list: ReadonlyArray<SnippetPart>) => {
    for (const part of list) {
      if (part.kind === 'text') continue
      if (part.kind === 'stop') {
        highest = Math.max(highest, part.number)
        if ((part.parts || part.choices) && !placeholders.has(part.number)) placeholders.set(part.number, part)
      }
      survey(part.parts ?? [])
    }
  }

  const writeText = (written: string) => {
    if (text.length > MAX_TEXT) return
    text += written
      .replace(/\r\n?/g, '\n')
      .replace(/\n(\t*)/g, (_, tabs: string) => `\n${base}${unit.repeat(tabs.length)}`)
  }

  // Several lines keep their shape and take the indentation of where they land.
  const writeValue = (value: string) => {
    const [first = '', ...rest] = value.replace(/\r\n?/g, '\n').split('\n')
    const written = text.slice(text.lastIndexOf('\n') + 1)
    const indent = (text.includes('\n') ? '' : base) + leading(written)
    const own = rest.filter((line) => line.trim() !== '').map((line) => leading(line).length)
    const common = own.length > 0 ? Math.min(...own) : 0
    text += [first, ...rest.map((line) => (line.trim() === '' ? '' : indent + line.slice(common)))].join('\n')
  }

  const writeStop = (
    number: number,
    write: () => void,
    within: Array<number>,
    choices: Array<string> | null,
    transform: Transform | null
  ) => {
    const stop = { number, from: text.length, to: 0, order: order++, within, choices, transform }
    stops.push(stop)
    write()
    stop.to = text.length
  }

  const write = (list: ReadonlyArray<SnippetPart>, within: Array<number>, open: ReadonlyArray<number>) => {
    for (const part of list) {
      if (order > MAX_STOPS) return
      switch (part.kind) {
        case 'text':
          writeText(part.text)
          break
        case 'stop': {
          const source = part.parts || part.choices ? part : placeholders.get(part.number)
          const inner = [...within, order]
          const isInItself = open.includes(part.number)
          writeStop(
            part.number,
            () => {
              if (!source || isInItself) return
              if (source.choices) writeText(source.choices[0] ?? '')
              else write(source.parts ?? [], inner, [...open, part.number])
            },
            within,
            source?.choices ?? null,
            part.transform
          )
          break
        }
        case 'variable': {
          const value = variable(part.name)
          if (value === undefined && !part.parts) {
            const { name } = part
            writeStop(++highest, () => writeText(name), within, null, null)
          } else if (!value && part.parts) {
            write(part.parts, within, open)
          } else {
            writeValue(part.transform ? transformed(value ?? '', part.transform) : (value ?? ''))
          }
        }
      }
    }
  }

  survey(parts)
  write(parts, [], [])
  if (!stops.some(({ number }) => number === 0)) writeStop(0, () => {}, [], null, null)
  return { text, stops }
}
