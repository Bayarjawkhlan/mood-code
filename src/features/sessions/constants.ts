import type { ComposerCommand } from '@/features/composer/types'
import type { SubSessionStatus } from '@/features/workspace/types'

// Streamed text is applied in batches so a fast reply does not re-render the transcript on every token.
export const DELTA_FLUSH_MS = 40

export const SIDE_QUESTION_COMMAND = 'btw'

export const SIDE_QUESTION_ENTRY: ComposerCommand = {
  name: SIDE_QUESTION_COMMAND,
  description: 'Ask a side question without interrupting the turn',
  argumentHint: '<question>'
}

export const STICK_TO_BOTTOM_PX = 80

// Below this width the composer's pickers show only their icons, so three splits beside the right sidebar still fit.
export const COMPACT_COMPOSER_PX = 360

export const SUB_SESSION_STATUS_LABELS: Record<SubSessionStatus, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}

export const PROMPT_RAIL_MIN_PROMPTS = 2
export const PROMPT_RAIL_SPACING_PX = 8
// Strips are 2px tall; centres closer than this merge into one bar once layout rounds them.
export const PROMPT_RAIL_MIN_MARK_SPACING_PX = 5
export const PROMPT_RAIL_TARGET_OFFSET_PX = 24
export const PROMPT_RAIL_WIDE_GUTTER_PX = 48
export const PROMPT_FLASH_MS = 1200
// Bounds the plain-text work for the preview of a long or streaming reply.
export const PROMPT_PREVIEW_CHARS = 1500

// Sent when a session resumes after its usage limit reset; the CLI still has the conversation.
export const LIMIT_RESUME_PROMPT = 'Continue where you left off.'
