import type { FileView, PreviewKind } from './types'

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

export const FILE_VIEWS = ['rendered', 'code'] as const

// Matches URI_ROOT in `src-tauri/src/environments/copies.rs`.
export const REMOTE_PREVIEW_ROOT = '/@environments'

export const FIRST_VIEW: FileView = 'rendered'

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
export const TEXT_KINDS: ReadonlyArray<PreviewKind> = ['html', 'svg', 'markdown', 'table', 'notebook', 'diagram']

export const TEXT_MODELS = ['gltf', 'obj']

// Matches SCHEME in `src-tauri/src/workspace/preview.rs` and `frame-src` in `tauri.conf.json`.
export const PREVIEW_SCHEME = 'mood-preview'

// Scripts run, but without `allow-same-origin` the page has an opaque origin and cannot reach the app or Tauri.
export const HTML_SANDBOX = 'allow-scripts'

export const MAX_PREVIEW_CARDS = 6

export const PREVIEW_HEIGHT = 260

// HTML previews lay out at this width, then scale down to the card.
export const PAGE_WIDTH = 1200

// Matches `is_in_thread` in `src-tauri/src/workspace/preview.rs`, which adds the script that reports the height.
export const THREAD_PAGE_QUERY = 'thread=1'
