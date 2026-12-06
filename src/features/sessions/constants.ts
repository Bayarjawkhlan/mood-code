import type { ComposerCommand } from '@/features/composer/types'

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
