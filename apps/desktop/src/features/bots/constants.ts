import { msg } from '@lingui/core/macro'
import type {
  Access,
  BotNotify,
  ConnectionService,
  FaceCharacter,
  FaceColor,
  GithubEvent,
  LinearEvent,
  LookAround,
  StarterEvent
} from '@/lib/ipc'
import { ClockIcon, HouseIcon, MessageSquareIcon, NotebookPenIcon, SettingsIcon, ShieldIcon } from 'lucide-react'

// The tag is the short source chip on a worker or request.
export const BOT_SOURCES = [
  { id: 'chat', tag: 'CH', label: msg`Chat` },
  { id: 'github', tag: 'GH', label: msg`GitHub` },
  { id: 'slack', tag: 'SL', label: msg`Slack` },
  { id: 'linear', tag: 'LN', label: msg`Linear` },
  { id: 'trigger', tag: 'TR', label: msg`Trigger` }
] as const

export const BOT_SOURCE_IDS = BOT_SOURCES.map((source) => source.id)

export const BOT_SECTIONS = [
  { id: 'home', label: msg`Home`, icon: HouseIcon },
  { id: 'chat', label: msg`Chat`, icon: MessageSquareIcon },
  { id: 'triggers', label: msg`Triggers`, icon: ClockIcon },
  { id: 'access', label: msg`Access`, icon: ShieldIcon },
  { id: 'soul', label: msg`Soul, memory and skills`, icon: NotebookPenIcon },
  { id: 'settings', label: msg`Settings`, icon: SettingsIcon }
] as const

// Webhooks wait for a relay.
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

export const ENABLED_TRIGGER_KINDS: ReadonlyArray<string> = ['schedule', 'github', 'slack', 'linear']

// The variables Rust fills in a GitHub trigger's instructions, by event.
export const TRIGGER_VARIABLES = {
  ciFailed: ['{run.url}', '{run.log}', '{commit.sha}', '{branch}'],
  ciPassed: ['{run.url}', '{commit.sha}', '{branch}'],
  pullRequestOpened: ['{pr.url}', '{pr.number}', '{branch}', '{author}'],
  pullRequestReady: ['{pr.url}', '{pr.number}', '{branch}', '{author}'],
  pullRequestMerged: ['{pr.url}', '{pr.number}', '{branch}', '{author}'],
  pullRequestClosed: ['{pr.url}', '{pr.number}', '{branch}', '{author}'],
  reviewRequested: ['{pr.url}', '{pr.number}', '{author}'],
  issueOpened: ['{issue.url}', '{issue.number}', '{author}'],
  issueLabeled: ['{issue.url}', '{issue.number}', '{label}', '{author}'],
  releasePublished: ['{url}', '{author}'],
  mentioned: ['{url}', '{number}', '{author}']
} as const satisfies Record<GithubEvent, ReadonlyArray<string>>

export const SERVICE_VARIABLES = {
  linear: ['{issue.key}', '{issue.url}', '{url}', '{author}', '{label}'],
  slack: ['{url}', '{author}', '{channel}']
} as const satisfies Record<ConnectionService, ReadonlyArray<string>>

export const CHAT_FILTERS = [
  { id: 'all', label: msg`All` },
  { id: 'you', label: msg`You` },
  { id: 'triggers', label: msg`Triggers` }
] as const

// The Rust poller's interval (`POLL_MS`), shown on the GitHub channel.
export const GITHUB_POLL_SECONDS = 60

export const ACTIVITY_SHOWN = 20

// A trigger never fires by hand alone, so Manual is not offered.
export const TRIGGER_REPEAT_KINDS = ['minutes', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'custom'] as const

export const TRIGGER_RUNS_LIMIT = 50

// A run that waits this long for an answer moves to Needs you, and later runs of its trigger stop waiting for it.
export const STUCK_MS = 10 * 60 * 1000

// Requests without a trigger, per bot. How many run at the same time is the bot's `atOnce`.
export const DIRECT_PER_HOUR = 20

export const AT_ONCE_OPTIONS = [1, 2, 3, 5, 10] as const

export const BOARD_COLUMNS = [
  { id: 'needsYou', label: msg`Needs you` },
  { id: 'working', label: msg`Working` },
  { id: 'waiting', label: msg`Waiting` },
  { id: 'planned', label: msg`Planned` },
  { id: 'done', label: msg`Done` }
] as const

export const STALE_MS = 5 * 24 * 60 * 60 * 1000

export const TITLE_MAX_CHARS = 80

export const ITEM_TITLE_MAX_CHARS = 200

export const ITEM_NOTE_MAX_CHARS = 4000

export const COMMENT_MAX_CHARS = 1000

export const LINK_MAX_CHARS = 2000

export const ITEMS_OPEN_MAX = 100

export const DONE_ITEMS_KEPT = 50

export const COMMENTS_KEPT = 30

export const DONE_ITEMS_SHOWN = 5

export const WHY_MAX_CHARS = 600

export const SUGGESTIONS_PER_LOOK = 5

export const SUGGESTIONS_OPEN_MAX = 20

// Started and dismissed ones, kept so that they are not suggested again.
export const SUGGESTIONS_REMEMBERED = 200

export const USAGE_STOP_FRACTION = 0.85

export const LOOKS_KEPT = 20

export const LOOK_PULSE_MS = 60_000

export const LOOK_LIMIT_MS = 20 * 60 * 1000

export const HOME_TRIGGERS_SHOWN = 4

export const TRIGGER_SYNC_DELAY_MS = 50

export const DEFAULT_OWNER_ACCESS: Access = 'auto'

// Spec 0076: others start at Supervised and are never raised by default.
export const DEFAULT_OTHERS_ACCESS: Access = 'supervised'

// The Memory vault folder that holds every bot's SOUL.md and MEMORY.md, as in Rust's `BOTS_FOLDER`.
export const BOTS_FOLDER = 'bots'

export const HANDLE_MAX_CHARS = 32

// Below the sum, Soul, memory and skills shows its files or one of them. The list is `w-72`.
export const FILE_LIST_WIDTH = 288

export const MIN_FILE_EDITOR_WIDTH = 400

export const MIN_TRIGGER_LIST_WIDTH = 280

// The editor is `min-w-88`.
export const MIN_TRIGGER_EDITOR_WIDTH = 352

export const NAME_MAX_CHARS = 40

// `mentioned` is labelled with the bot's handle where it shows.
export const GITHUB_EVENTS = [
  { id: 'ciFailed', label: msg`CI failed` },
  { id: 'ciPassed', label: msg`CI passed` },
  { id: 'pullRequestOpened', label: msg`Pull request opened` },
  { id: 'pullRequestReady', label: msg`Pull request ready for review` },
  { id: 'pullRequestMerged', label: msg`Pull request merged` },
  { id: 'pullRequestClosed', label: msg`Pull request closed` },
  { id: 'reviewRequested', label: msg`Review requested` },
  { id: 'issueOpened', label: msg`Issue opened` },
  { id: 'issueLabeled', label: msg`Issue labeled` },
  { id: 'releasePublished', label: msg`Release published` },
  { id: 'mentioned', label: msg`Mentioned` }
] as const satisfies ReadonlyArray<{ id: GithubEvent & StarterEvent; label: unknown }>

// `mentioned` is labelled with the bot's handle where it shows.
export const LINEAR_EVENTS = [
  { id: 'labelAdded', label: msg`Label added` },
  { id: 'mentioned', label: msg`Mentioned in a comment` }
] as const satisfies ReadonlyArray<{ id: LinearEvent; label: unknown }>

export const BOT_NOTIFY = [
  { id: 'all', label: msg`Everything` },
  { id: 'needsYou', label: msg`Only when it needs you` },
  { id: 'none', label: msg`Nothing` }
] as const satisfies ReadonlyArray<{ id: BotNotify; label: unknown }>

// The same as Rust's `LookAround::default`, but on: a new bot looks around unless its owner turns that off.
export const NEW_LOOK_AROUND: LookAround = {
  enabled: true,
  focus: '',
  everyHours: 4,
  weekdaysOnly: true,
  fromHour: 8,
  toHour: 20
}

export const LOOK_EVERY_HOURS = [1, 2, 4, 8, 12, 24] as const

// Four of these and the rules stay below Rust's 24,000 characters for a soul.
export const IDENTITY_MAX_CHARS = 2000

export const SKILL_DESCRIPTION_MAX_CHARS = 500

export const FOCUS_MAX_CHARS = 1000

// Pictures are cut to this many pixels a side, which stays far below Rust's 128 KB.
export const FACE_PICTURE_PX = 128

export const PACKAGE_EXTENSION = '.moodbot.json'

export const FACE_CHARACTER_LABELS = {
  calm: msg`Calm`,
  cheery: msg`Cheery`,
  sleepy: msg`Sleepy`,
  curious: msg`Curious`,
  grumpy: msg`Grumpy`,
  startled: msg`Startled`,
  focused: msg`Focused`,
  shy: msg`Shy`,
  sly: msg`Sly`,
  proud: msg`Proud`,
  frazzled: msg`Frazzled`,
  cool: msg`Cool`,
  dreamy: msg`Dreamy`,
  chatty: msg`Chatty`,
  picky: msg`Picky`,
  winky: msg`Winking`
} as const satisfies Record<FaceCharacter, unknown>

export const FACE_COLOR_LABELS = {
  red: msg`Red`,
  orange: msg`Orange`,
  yellow: msg`Yellow`,
  green: msg`Green`,
  cyan: msg`Turquoise`,
  blue: msg`Blue`,
  purple: msg`Purple`,
  gray: msg`Gray`
} as const satisfies Record<FaceColor, unknown>
