const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

// Markdown reads the lines between the two rules as a heading.
export const withFrontMatterShown = (text: string) =>
  text.replace(FRONT_MATTER, (_, fields: string) => (fields.trim() === '' ? '' : `~~~yaml\n${fields}\n~~~\n`))

const SCHEME = /^[a-z][a-z\d+.-]*:/i

export type LocalLink = { path: string; line: number | null }

// Where a link or a picture in a document leads on the disk. Null for the web, and for a place in the same document.
export const localLink = (href: string, folder: string, root: string | null): LocalLink | null => {
  if (href === '' || href.startsWith('#') || href.startsWith('//') || SCHEME.test(href)) return null
  const [target = '', anchor = ''] = href.split('#')
  let decoded: string
  try {
    decoded = decodeURIComponent(target.split('?', 1)[0] ?? '')
  } catch {
    return null
  }
  // A leading slash means the top of the repository, as on GitHub.
  const parts = (decoded.startsWith('/') ? (root ?? folder) : folder).split('/')
  for (const part of decoded.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  const line = /^L(\d+)/.exec(anchor)?.[1]
  return { path: parts.join('/'), line: line === undefined ? null : Number(line) }
}
