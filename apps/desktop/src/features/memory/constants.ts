import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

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
