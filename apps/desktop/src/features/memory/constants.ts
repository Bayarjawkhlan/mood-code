import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { GraphSettings } from './types'

export const CURATOR_KINDS = ['claude', 'codex'] as const

export const CURATOR_IDLE_MS = 10 * 60 * 1000

export const CURATOR_POLL_MS = 60 * 1000

// Threads idle longer than this when the app starts are left alone, so the first launch does not curate every old
// thread.
export const CURATOR_MAX_AGE_MS = 24 * 60 * 60 * 1000

export const TRANSCRIPT_LIMIT = 16_000

export const FOLDER_LABELS = { me: msg`About me`, notes: msg`Notes` } as const

export const PROPERTY_LABELS: Partial<Record<string, MessageDescriptor>> = {
  type: msg`Type`,
  scope: msg`Scope`,
  date: msg`Date`,
  project: msg`Project`
}

export const RECENT_SHOWN = 5

export const GRAPH_RANGES = {
  textSize: { min: 0.6, max: 2, step: 0.1 },
  dotSize: { min: 0.4, max: 3, step: 0.1 },
  lineSize: { min: 0.4, max: 4, step: 0.1 },
  centre: { min: 0, max: 1, step: 0.05 },
  push: { min: 0, max: 20, step: 0.5 },
  pull: { min: 0, max: 1, step: 0.05 },
  length: { min: 20, max: 300, step: 5 }
} as const

export const GRAPH_DEFAULTS: GraphSettings = {
  search: '',
  hiddenFolders: [],
  tags: false,
  related: true,
  indexes: false,
  orphans: true,
  missing: false,
  textSize: 1,
  dotSize: 1,
  lineSize: 1,
  centre: 0.4,
  push: 8,
  pull: 0.6,
  length: 70
}

export const NOTE_GRAPH_STEPS = [1, 2, 3] as const

export const NOTE_SECTIONS = ['graph', 'linkedFrom', 'related'] as const

export const GRAPH_CANVAS_ID = 'memory-graph'
