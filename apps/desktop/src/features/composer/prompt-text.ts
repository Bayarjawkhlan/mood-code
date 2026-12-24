import { spaceBetween } from '@/features/voice/transcript'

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

export const appendText = (draft: string, text: string) => `${draft}${spaceBetween(draft, text)}${text}`
