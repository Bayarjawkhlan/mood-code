import { msg } from '@lingui/core/macro'
import type { Access } from '@/lib/ipc'
import { ClockIcon, HouseIcon, MessageSquareIcon, NotebookPenIcon, ShieldIcon } from 'lucide-react'

// The tag is the short source chip on a worker or request.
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
  { id: 'access', label: msg`Access`, icon: ShieldIcon },
  { id: 'soul', label: msg`Soul & memory`, icon: NotebookPenIcon }
] as const

// Slack, Linear and webhooks wait for spec 0076 phase 4 and a relay.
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

export const ENABLED_TRIGGER_KINDS: ReadonlyArray<string> = ['schedule', 'github']

// `mentioned` is labelled with the bot's handle where it shows.
export const GITHUB_EVENTS = [
  { id: 'ciFailed', label: msg`CI failed` },
  { id: 'pullRequestOpened', label: msg`Pull request opened` },
  { id: 'reviewRequested', label: msg`Review requested` },
  { id: 'issueOpened', label: msg`Issue opened` },
  { id: 'issueLabeled', label: msg`Issue labeled` },
  { id: 'mentioned', label: msg`Mentioned` }
] as const

// The variables Rust fills in a GitHub trigger's instructions, by event.
export const TRIGGER_VARIABLES = {
  ciFailed: ['{run.url}', '{run.log}', '{commit.sha}', '{branch}'],
  pullRequestOpened: ['{pr.url}', '{pr.number}', '{branch}', '{author}'],
  reviewRequested: ['{pr.url}', '{pr.number}', '{author}'],
  issueOpened: ['{issue.url}', '{issue.number}', '{author}'],
  issueLabeled: ['{issue.url}', '{issue.number}', '{label}', '{author}'],
  mentioned: ['{url}', '{number}', '{author}']
} as const

export const CHAT_FILTERS = [
  { id: 'all', label: msg`All` },
  { id: 'you', label: msg`You` },
  { id: 'github', label: msg`GitHub` },
  { id: 'triggers', label: msg`Triggers` }
] as const

// The Rust poller's interval (`POLL_MS`), shown on the GitHub channel.
export const GITHUB_POLL_SECONDS = 60

export const ACTIVITY_SHOWN = 20

// A trigger never fires by hand alone, so Manual is not offered.
export const TRIGGER_REPEAT_KINDS = ['minutes', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'custom'] as const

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
