import { msg } from '@lingui/core/macro'

export const CURATOR_KINDS = ['claude', 'codex'] as const

export const CURATOR_IDLE_MS = 10 * 60 * 1000

export const CURATOR_POLL_MS = 60 * 1000

// Threads idle longer than this when the app starts are left alone, so the first launch does not curate every old
// thread.
export const CURATOR_MAX_AGE_MS = 24 * 60 * 60 * 1000

export const TRANSCRIPT_LIMIT = 16_000

export const SCOPE_LABELS = { me: msg`Me`, notes: msg`Notes` } as const
