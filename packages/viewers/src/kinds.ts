export const PREVIEW_KINDS = [
  'html',
  'svg',
  'image',
  'pdf',
  'markdown',
  'video',
  'audio',
  'model',
  'table',
  'notebook',
  'database',
  'diagram',
  'font'
] as const

export type PreviewKind = (typeof PREVIEW_KINDS)[number]

export const FILE_VIEWS = ['rendered', 'code'] as const

export type FileView = (typeof FILE_VIEWS)[number]

const FIRST_VIEW: FileView = 'rendered'

export const PREVIEW_EXTENSIONS: Readonly<Record<string, PreviewKind>> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  avif: 'image',
  ico: 'image',
  bmp: 'image',
  heic: 'image',
  tif: 'image',
  tiff: 'image',
  pdf: 'pdf',
  md: 'markdown',
  markdown: 'markdown',
  mp4: 'video',
  webm: 'video',
  mov: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  glb: 'model',
  gltf: 'model',
  stl: 'model',
  obj: 'model',
  csv: 'table',
  tsv: 'table',
  ipynb: 'notebook',
  sqlite: 'database',
  sqlite3: 'database',
  db: 'database',
  mmd: 'diagram',
  mermaid: 'diagram',
  ttf: 'font',
  otf: 'font',
  woff: 'font',
  woff2: 'font'
}

// The other kinds are not text. A model can be either, so its formats say it.
const TEXT_KINDS: ReadonlyArray<PreviewKind> = ['html', 'svg', 'markdown', 'table', 'notebook', 'diagram']

const TEXT_MODELS = ['gltf', 'obj']

export const extensionOf = (path: string) => {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

export const previewKind = (path: string): PreviewKind | null => PREVIEW_EXTENSIONS[extensionOf(path)] ?? null

export const hasBothViews = (path: string) => {
  const kind = previewKind(path)
  return kind !== null && (TEXT_KINDS.includes(kind) || TEXT_MODELS.includes(extensionOf(path)))
}

export const fileViewOf = (
  path: string,
  picked: FileView | undefined,
  byKind: Partial<Record<PreviewKind, FileView>>
): FileView => {
  const kind = previewKind(path)
  if (kind === null) return 'code'
  if (!hasBothViews(path)) return 'rendered'
  return picked ?? byKind[kind] ?? FIRST_VIEW
}
