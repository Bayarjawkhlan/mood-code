import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { ToolAction } from '@mood-code/protocol/tools'
import type { ComposerCommand } from '@/features/composer/types'
import type { SubThreadStatus } from '@/features/workspace/types'
import type { FindScope } from './types'

// Streamed text is applied in batches so a fast reply does not re-render the transcript on every token.
export const DELTA_FLUSH_MS = 40

export const SIDE_QUESTION_COMMAND = 'btw'

export const SIDE_QUESTION_ENTRY: ComposerCommand = {
  name: SIDE_QUESTION_COMMAND,
  description: msg`Ask a side question without interrupting the turn`,
  argumentHint: '<question>'
}

export const AUTOMATE_COMMAND = 'automate'

export const AUTOMATE_ENTRY: ComposerCommand = {
  name: AUTOMATE_COMMAND,
  description: msg`Make an automation from a sentence`,
  argumentHint: '<what and when>'
}

export const JOB_ENTRY: ComposerCommand = {
  name: 'job',
  description: msg`Make a job on the board`,
  argumentHint: '<what to build>'
}

export const STICK_TO_BOTTOM_PX = 80

// The ledger's text keeps the Chat width setting; the 52px turn gutter sits outside it.
export const LEDGER_COLUMN = 'mx-auto w-full max-w-[calc(var(--chat-width)+52px)] px-6'

// Below this width the composer's pickers show only their icons, so three splits beside the right sidebar still fit.
export const COMPACT_COMPOSER_PX = 640

export const SUB_THREAD_STATUS_LABELS: Record<SubThreadStatus, MessageDescriptor> = {
  running: msg`Running`,
  done: msg`Done`,
  failed: msg`Failed`,
  stopped: msg`Stopped`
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

// Sent when a thread resumes after its usage limit reset; the CLI still has the conversation.
export const LIMIT_RESUME_PROMPT = 'Continue where you left off.'

// Long enough to read the line and press Edit, short enough that an unattended thread barely pauses.
export const HANDOFF_COUNTDOWN_MS = 30_000

export const TOOL_TAGS: Record<ToolAction, MessageDescriptor> = {
  run: msg`CMD`,
  read: msg`READ`,
  list: msg`LIST`,
  edit: msg`EDIT`,
  write: msg`WRITE`,
  delete: msg`DELETE`,
  move: msg`MOVE`,
  search: msg`SEARCH`,
  fetch: msg`WEB`,
  webSearch: msg`WEB`,
  todo: msg`TODO`,
  agent: msg`TASK`,
  mcp: msg`MCP`,
  other: msg`TOOL`
}

export const THINK_TAG = msg`THINK`

// More matches than this are cut from the list; the counter then says "10000+".
export const FIND_MATCH_LIMIT = 10_000
export const FIND_MESSAGE_ROW_PX = 28
export const FIND_MATCH_ROW_PX = 44
export const FIND_TARGET_GAP_PX = 12
export const FIND_PANEL_MAX_PX = 416
export const FIND_PANEL_SHARE = 0.55
// How long the next prompt waits for what the last turn changed; a folder of 50,000 files takes about 0.3 s.
export const RECORDING_WAIT_MS = 10_000
// How long a jump follows its target while folds open, diffs load and code is coloured.
export const FIND_SETTLE_MS = 900
export const RAIL_NEIGHBOURS = 2
export const RAIL_CARD_LEAVE_MS = 180
export const FIND_MARKS_AFTER_CLOSE_MS = 10_000

export const FIND_SCOPES: ReadonlyArray<{ id: FindScope; label: MessageDescriptor }> = [
  { id: 'messages', label: msg`My messages` },
  { id: 'everything', label: msg`Everything` }
]

export const APPROVAL_KEYS_WAIT_MS = 1_000
