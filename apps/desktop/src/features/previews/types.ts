import type { PreviewKind } from '@mood-code/viewers/kinds'

// `version` counts the turn's finished writes to the file, so a later edit reloads its card.
export type PreviewRef = { path: string; kind: PreviewKind; version: number }
