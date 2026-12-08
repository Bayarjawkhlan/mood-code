import type { InboxReason, InboxSection } from './types'

export const INBOX_SECTIONS = ['needsYou', 'working', 'unread'] as const

export const SECTION_OF: Record<InboxReason, InboxSection> = {
  approval: 'needsYou',
  question: 'needsYou',
  failed: 'needsYou',
  running: 'working',
  done: 'unread'
}

// A macOS menu longer than this runs off a small screen; the Inbox holds the rest.
export const TRAY_MAX_THREADS = 10

export const REPLY_LINE_MAX_CHARS = 200

export const TRAY_TITLE_MAX_CHARS = 60
