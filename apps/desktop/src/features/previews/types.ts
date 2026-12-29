import type { FILE_VIEWS, PREVIEW_KINDS } from './constants'

export type PreviewKind = (typeof PREVIEW_KINDS)[number]

export type FileView = (typeof FILE_VIEWS)[number]

// `version` counts the turn's finished writes to the file, so a later edit reloads its card.
export type PreviewRef = { path: string; kind: PreviewKind; version: number }
