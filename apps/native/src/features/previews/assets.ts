import { extensionOf } from '@mood-code/viewers/kinds'

// A web view on the phone has no folder to read from, so the files a page or a model names go into it as data.
type ReadBase64 = (path: string) => Promise<string | null>

const MIME: Record<string, string> = {
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf'
}

const MAX_ASSETS = 40

const BLOCKED =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data: blob:; " +
  'img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src data: blob:; worker-src data: blob:; ' +
  "form-action 'none'; base-uri 'none'"

const TAG = /<(?:script|link|img|source|video|audio)\b[^>]*>/gi
const ADDRESS = /(\s(?:src|href|poster)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi
const CSS_ADDRESS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi

const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

// Null for the web, for data already inside, and for a place outside the project.
export function besideFile(address: string, from: string): string | null {
  if (address === '' || address.startsWith('#') || address.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(address))
    return null
  let decoded: string
  try {
    decoded = decodeURIComponent(address.replace(/[?#].*$/, ''))
  } catch {
    return null
  }
  const parts = decoded.startsWith('/') ? [] : folderOf(from).split('/').filter(Boolean)
  for (const part of decoded.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.length === 0 ? null : parts.join('/')
}

const dataUrl = (path: string, base64: string) =>
  `data:${MIME[extensionOf(path)] ?? 'application/octet-stream'};base64,${base64}`

async function readAll(addresses: Iterable<string>, from: string, read: ReadBase64) {
  const paths = [...new Set(addresses)].flatMap((address) => {
    const path = besideFile(address, from)
    return path === null ? [] : [{ address, path }]
  })
  const found = await Promise.all(
    paths.slice(0, MAX_ASSETS).map(async ({ address, path }) => {
      const base64 = await read(path)
      return base64 === null ? null : ([address, { path, base64 }] as const)
    })
  )
  return new Map(found.filter((entry) => entry !== null))
}

const cssAddresses = (css: string) =>
  [...css.matchAll(CSS_ADDRESS)].map((match) => match[1] ?? match[2] ?? match[3] ?? '')

async function inlineCss(css: string, from: string, read: ReadBase64) {
  const files = await readAll(cssAddresses(css), from, read)
  return css.replace(CSS_ADDRESS, (whole, a?: string, b?: string, c?: string) => {
    const file = files.get(a ?? b ?? c ?? '')
    return file ? `url("${dataUrl(file.path, file.base64)}")` : whole
  })
}

const decodeText = (base64: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)))

const encodeText = (text: string) => {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

// The rule has to come before anything the page loads, and after the doctype, or the page falls into quirks mode.
export function withoutNetwork(html: string) {
  const doctype = /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(html)?.[0] ?? ''
  return `${doctype}<meta http-equiv="Content-Security-Policy" content="${BLOCKED}">${html.slice(doctype.length)}`
}

export async function inlinePage(html: string, path: string, read: ReadBase64) {
  const addresses = [...html.matchAll(TAG)].flatMap(([tag]) =>
    [...tag.matchAll(ADDRESS)].map((match) => match[2] ?? match[3] ?? match[4] ?? '')
  )
  const files = await readAll(addresses, path, read)
  const urls = new Map<string, string>()
  for (const [address, file] of files) {
    const isCss = extensionOf(file.path) === 'css'
    const base64 = isCss ? encodeText(await inlineCss(decodeText(file.base64), file.path, read)) : file.base64
    urls.set(address, dataUrl(file.path, base64))
  }
  return html.replace(TAG, (tag) =>
    tag.replace(ADDRESS, (whole, before: string, a?: string, b?: string, c?: string) => {
      const url = urls.get(a ?? b ?? c ?? '')
      return url === undefined ? whole : `${before}"${url}"`
    })
  )
}

type Gltf = { buffers?: { uri?: string }[]; images?: { uri?: string }[] }

export async function inlineModel(text: string, path: string, read: ReadBase64) {
  let model: Gltf
  try {
    model = JSON.parse(text) as Gltf
  } catch {
    return text
  }
  const parts = [...(model.buffers ?? []), ...(model.images ?? [])]
  const files = await readAll(
    parts.flatMap(({ uri }) => (uri === undefined ? [] : [uri])),
    path,
    read
  )
  for (const part of parts) {
    const file = part.uri === undefined ? undefined : files.get(part.uri)
    if (file) part.uri = dataUrl(file.path, file.base64)
  }
  return JSON.stringify(model)
}
