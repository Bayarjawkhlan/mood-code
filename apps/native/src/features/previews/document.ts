import { withFrontMatterShown } from '@mood-code/viewers/documents'

export type DocumentPart = { type: 'text'; text: string } | { type: 'image'; address: string; alt: string }

const FENCE = /^\s*(```|~~~)/
const LINKED_IMAGE = /\[!\[([^\]]*)\]\(([^)\s]+)[^)]*\)\]\(([^)\s]+)[^)]*\)/g
const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?[^)]*\)/g
const IMAGE_LINE = /^\s*(?:!\[[^\]]*\]\([^)]+\)\s*)+$/
const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]\s/

const attribute = (tag: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find(Boolean) ?? ''

const isOnWeb = (address: string) => /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(address)

const withoutComments = (text: string) => {
  const [start = '', ...others] = text.split('<!--')
  return start + others.map((other) => other.split('-->').slice(1).join('-->')).join('')
}

// What is left after one round can be a tag again, as in `<scr<b>ipt>`.
function withoutScripts(source: string) {
  let [before, text] = ['', source]
  while (text !== before) {
    before = text
    text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  }
  return text
}

function withoutTags(source: string) {
  let [before, text] = ['', source]
  while (text !== before) {
    before = text
    text = text.replace(/<\/?[a-z][^<>\n]*>/gi, '')
  }
  return text
}

// The app's Markdown reads no HTML, so the tags that READMEs use become Markdown and the rest go.
const withoutHtml = (text: string) =>
  withoutTags(
    withoutScripts(withoutComments(text))
      .replace(/<img\b[^>]*>/gi, (tag) => `![${attribute(tag, 'alt')}](${attribute(tag, 'src')})`)
      .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (tag, inside: string) => {
        const href = attribute(/^<[^>]*>/.exec(tag)?.[0] ?? '', 'href')
        return href === '' ? inside : `[${inside.trim()}](${href})`
      })
      .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level: string, inside: string) => {
        return `\n${'#'.repeat(Number(level))} ${inside.replace(/\s+/g, ' ').trim()}\n`
      })
      .replace(/<\/?(?:strong|b)>/gi, '**')
      .replace(/<\/?code>/gi, '`')
      .replace(/<br\s*\/?>/gi, '\n')
  )

const readable = (line: string) =>
  line
    .replace(TASK, (_, before: string, mark: string) => `${before}${mark === ' ' ? '☐' : '☑'} `)
    .replace(LINKED_IMAGE, (_, alt: string, address: string, href: string) => `[${alt || address}](${href})`)

export function documentParts(source: string): DocumentPart[] {
  const parts: DocumentPart[] = []
  let kept: string[] = []

  const keep = () => {
    const text = kept.join('\n')
    if (text.trim() !== '') parts.push({ type: 'text', text })
    kept = []
  }

  const addProse = (prose: string[]) => {
    for (const raw of withoutHtml(prose.join('\n')).split('\n')) {
      const line = readable(raw)
      const images = [...line.matchAll(IMAGE)].map((match) => ({ alt: match[1] ?? '', address: match[2] ?? '' }))
      if (IMAGE_LINE.test(line) && images.some(({ address }) => !isOnWeb(address))) {
        keep()
        for (const { alt, address } of images) {
          if (isOnWeb(address)) kept.push(`[${alt || address}](${address})`, '')
          else {
            keep()
            parts.push({ type: 'image', address, alt })
          }
        }
      } else kept.push(line.replace(IMAGE, (_, alt: string, address: string) => `[${alt || address}](${address})`))
    }
  }

  let prose: string[] = []
  let fence: string | null = null
  for (const line of withFrontMatterShown(source.replace(/\r\n?/g, '\n')).split('\n')) {
    const marker = FENCE.exec(line)?.[1]
    if (fence === null && marker === undefined) prose.push(line)
    else {
      if (prose.length > 0) addProse(prose)
      prose = []
      kept.push(line)
      if (fence === null) fence = marker ?? null
      else if (marker === fence) fence = null
    }
  }
  if (prose.length > 0) addProse(prose)
  keep()
  return parts
}
