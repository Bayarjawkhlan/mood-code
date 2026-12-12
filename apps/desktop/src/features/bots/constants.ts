import { msg } from '@lingui/core/macro'
import type { Access } from '@/lib/ipc'
import { ClockIcon, HouseIcon, MessageSquareIcon, NotebookPenIcon } from 'lucide-react'

// The tag is the short source chip on a worker or request; only Chat exists until the outside channels land.
export const BOT_SOURCES = [
  { id: 'chat', tag: 'CH', label: msg`Chat` },
  { id: 'github', tag: 'GH', label: msg`GitHub` },
  { id: 'slack', tag: 'SL', label: msg`Slack` },
  { id: 'linear', tag: 'LN', label: msg`Linear` },
  { id: 'trigger', tag: 'TR', label: msg`Trigger` }
] as const

export const BOT_SOURCE_IDS = BOT_SOURCES.map((source) => source.id)

export const BOT_TEMPLATES = [
  { id: 'maintainer', label: msg`Maintainer`, description: msg`Triage, CI, small fixes` },
  { id: 'reviewer', label: msg`Reviewer`, description: msg`Reviews pull requests` },
  { id: 'blank', label: msg`Blank`, description: msg`Write SOUL.md yourself` }
] as const

export const BOT_SECTIONS = [
  { id: 'home', label: msg`Home`, icon: HouseIcon },
  { id: 'chat', label: msg`Chat`, icon: MessageSquareIcon },
  { id: 'triggers', label: msg`Triggers`, icon: ClockIcon },
  { id: 'soul', label: msg`Soul & memory`, icon: NotebookPenIcon }
] as const

// Only Schedule can be saved until the outside channels land (spec 0076 phases 3 and 4).
export const TRIGGER_KINDS = [
  { id: 'schedule', label: msg`Schedule` },
  { id: 'github', label: msg`GitHub` },
  { id: 'slack', label: msg`Slack` },
  { id: 'linear', label: msg`Linear` },
  { id: 'webhook', label: msg`Webhook` }
] as const

export const WORK_IN_KINDS = [
  {
    id: 'chat',
    description: msg`The instructions arrive as a message; the bot starts workers when it needs them.`
  },
  {
    id: 'worktree',
    description: msg`A worker in its own git worktree of the project, on a new branch.`
  },
  {
    id: 'checkout',
    description: msg`A worker in the project folder, which you may be editing too.`
  }
] as const

// A trigger never fires by hand alone, so Manual is not offered.
export const TRIGGER_REPEAT_KINDS = ['hourly', 'daily', 'weekdays', 'weekly', 'custom'] as const

export const TRIGGER_RUNS_LIMIT = 50

export const HOME_TRIGGERS_SHOWN = 4

export const TRIGGER_SYNC_DELAY_MS = 50

export const DEFAULT_OWNER_ACCESS: Access = 'auto'

// Spec 0076: others start at Supervised and are never raised by default.
export const DEFAULT_OTHERS_ACCESS: Access = 'supervised'

// The Memory vault folder that holds every bot's SOUL.md and MEMORY.md, as in Rust's `BOTS_FOLDER`.
export const BOTS_FOLDER = 'bots'

export const HANDLE_MAX_CHARS = 32

export const NAME_MAX_CHARS = 40
