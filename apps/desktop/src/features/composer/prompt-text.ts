import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

export type Fence = {
  from: number
  openTo: number
  lang: string
  codeFrom: number
  codeTo: number
  closeFrom: number
  to: number
}

const OPEN_FENCE = /^```([^\s`]*)[ \t]*$/
const CLOSE_FENCE = /^```[ \t]*$/

export const isFenceOpener = (line: string) => OPEN_FENCE.test(line)

export const parseFences = (text: string): Array<Fence> => {
  const fences: Array<Fence> = []
  let open: { from: number; openTo: number; lang: string } | null = null
  let lastTo = -1
  for (let from = 0; from <= text.length;) {
    const end = text.indexOf('\n', from)
    const to = end === -1 ? text.length : end
    const line = text.slice(from, to)
    if (!open) {
      const match = OPEN_FENCE.exec(line)
      if (match) open = { from, openTo: to, lang: match[1] ?? '' }
    } else if (CLOSE_FENCE.test(line)) {
      // A fence with no line between its backticks stays text: there is nowhere to put the cursor.
      if (from > open.openTo + 1) {
        fences.push({ ...open, codeFrom: open.openTo + 1, codeTo: lastTo, closeFrom: from, to })
      }
      open = null
    }
    lastTo = to
    if (end === -1) break
    from = end + 1
  }
  return fences
}

export const fenceAround = (fences: ReadonlyArray<Fence>, pos: number) =>
  fences.find((fence) => pos >= fence.codeFrom && pos <= fence.codeTo)

// A cursor on a hidden fence line would type into the backticks, so it moves into the block's code.
export const clampCursor = (fences: ReadonlyArray<Fence>, pos: number) => {
  for (const fence of fences) {
    if (pos >= fence.from && pos < fence.codeFrom) return fence.codeFrom
    if (pos > fence.codeTo && pos <= fence.to) return fence.codeTo
  }
  return pos
}

// Names and aliases first, then file extensions (`py`, `rs`), then a looser match on the name.
export const findLanguage = (info: string) => {
  if (!info) return null
  const lower = info.toLowerCase()
  return (
    LanguageDescription.matchLanguageName(languages, info, false) ??
    languages.find((description) => description.extensions.some((extension) => extension.toLowerCase() === lower)) ??
    LanguageDescription.matchLanguageName(languages, info, true)
  )
}

const roundTrips = (description: LanguageDescription, token: string) =>
  !/\s/.test(token) && findLanguage(token) === description

// The shortest familiar name a fence can carry: `ts` or `rb` when an alias is also the file extension.
export const languageToken = (description: LanguageDescription) => {
  const [extension] = description.extensions
  const candidates = [
    ...description.alias.filter((alias) => alias === extension),
    description.name.toLowerCase(),
    ...description.alias
  ]
  return candidates.find((token) => roundTrips(description, token)) ?? null
}

export const pickableLanguages = languages
  .flatMap((description) => {
    const token = languageToken(description)
    return token ? [{ description, token }] : []
  })
  .sort((a, b) => a.description.name.localeCompare(b.description.name, 'en', { sensitivity: 'base' }))

export const imageToken = (id: string) => `[image:${id}]`

const IMAGE_TOKEN = /\[image:([\w-]+)\]/g

export const imageTokenRanges = (text: string) =>
  Array.from(text.matchAll(IMAGE_TOKEN), (match) => ({
    id: match[1] ?? '',
    from: match.index,
    to: match.index + match[0].length
  }))

export const imageIdsIn = (text: string) => [...new Set(imageTokenRanges(text).map((range) => range.id))]

export const serializeImages = <T>(text: string, images: ReadonlyMap<string, T>) => {
  const numbers = new Map<string, number>()
  const ordered: Array<T> = []
  const serialized = text.replace(IMAGE_TOKEN, (token: string, id: string) => {
    const image = images.get(id)
    if (image === undefined) return token
    let number = numbers.get(id)
    if (number === undefined) {
      ordered.push(image)
      number = ordered.length
      numbers.set(id, number)
    }
    return `[Image #${number}]`
  })
  return { text: serialized, images: ordered }
}

const SENT_IMAGE = /\[Image #(\d+)\]/g

// Images the text never names (sent from the phone, or before chips existed) get a chip at the end.
export const imagesToTokens = (text: string, ids: ReadonlyArray<string>) => {
  const named = new Set<string>()
  const replaced = text.replace(SENT_IMAGE, (placeholder: string, number: string) => {
    const id = ids[Number(number) - 1]
    if (id === undefined) return placeholder
    named.add(id)
    return imageToken(id)
  })
  const rest = ids.filter((id) => !named.has(id)).map(imageToken)
  if (rest.length === 0) return replaced
  const separator = replaced === '' || /\s$/.test(replaced) ? '' : ' '
  return `${replaced}${separator}${rest.join(' ')}`
}
