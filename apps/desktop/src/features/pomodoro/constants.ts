import { msg } from '@lingui/core/macro'

export const TICK_MS = 500

export const LAST_MINUTE_MS = 60_000

export const TYPING_STOPPED_MS = 2_000

export const TYPING_WAIT_MAX_MS = 30_000

// The main window repeats its state this often while the layer is up, so an IDE window can tell that it is gone.
export const HEARTBEAT_MS = 10_000

export const LOST_AFTER_MS = 60_000

export const BREAK_TIPS = [
  msg`Look at something far away.`,
  msg`Stand up and stretch.`,
  msg`Drink some water.`,
  msg`Let your shoulders drop.`,
  msg`Take a few slow breaths.`,
  msg`Walk around for a moment.`,
  msg`Rest your hands and wrists.`,
  msg`Close your eyes for a while.`
] as const
