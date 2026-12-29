import type { Command, CommandResult, Event } from './generated/index.ts'

export type * from './generated/index.ts'

export const PROTOCOL_VERSION = 1
export const MIN_PROTOCOL_VERSION = 1

export const CAPABILITY_THREADS = 'threads.v1'
export const CAPABILITY_TERMINAL = 'terminal.v1'
export const CAPABILITY_FILES = 'files.v1'
export const CAPABILITY_QUESTIONS = 'questions.v1'
export const CAPABILITY_DESKTOP = 'desktop.v1'
export const CAPABILITY_NEW_THREAD = 'newThread.v1'
export const CAPABILITY_PROMPT_IMAGES = 'promptImages.v1'
export const CAPABILITY_ARCHIVE = 'archive.v1'
export const CAPABILITY_RUNS_ON = 'runsOn.v1'
export const CAPABILITY_UNREAD = 'unread.v1'
export const CAPABILITY_SERVER_SETTINGS = 'serverSettings.v1'
export const CAPABILITY_USAGE = 'usage.v1'
export const CAPABILITY_WORKTREE = 'worktree.v1'
export const CAPABILITY_PULL_REQUESTS = 'pullRequests.v1'
export const CAPABILITY_GIT = 'git.v1'
export const CAPABILITY_INBOX = 'inbox.v1'
export const CAPABILITY_SCHEDULES = 'schedules.v1'
export const CAPABILITY_COMPOSER = 'composer.v1'
export const CAPABILITY_THREAD_CHOICE = 'threadChoice.v1'
export const CAPABILITY_TURN_CHANGES = 'turnChanges.v1'
export const CAPABILITY_REVIEW_NOTES = 'reviewNotes.v1'
export const CAPABILITY_THREAD_ACTIONS = 'threadActions.v1'
export const CAPABILITY_BOTS = 'bots.v1'
export const CAPABILITY_JOBS = 'jobs.v1'
export const CAPABILITY_ISSUES = 'issues.v1'
export const CAPABILITY_AUTOMATIONS = 'automations.v1'
export const CAPABILITY_PROJECTS = 'projects.v1'
export const CAPABILITY_WORKTREES = 'worktrees.v1'
export const CAPABILITY_SEARCH = 'search.v1'
export const CAPABILITY_SESSIONS = 'sessions.v1'
export const CAPABILITY_SIMULATORS = 'simulators.v1'
export const CAPABILITY_AGENT_SETTINGS = 'agentSettings.v1'
export const CAPABILITY_PUSH = 'push.v1'
export const CAPABILITY_FILE_PIECES = 'filePieces.v1'

export const MAX_HANDSHAKE_FRAME_BYTES = 4 * 1024
export const MAX_FRAME_BYTES = 4 * 1024 * 1024
export const DEFAULT_TRANSCRIPT_LIMIT = 50
export const MAX_TRANSCRIPT_LIMIT = 200
export const MAX_FILE_READ_BYTES = 1024 * 1024
export const MAX_FILE_PIECE_BYTES = 256 * 1024
export const DEFAULT_FILE_SEARCH_LIMIT = 20
export const MAX_FILE_SEARCH_LIMIT = 100
export const MAX_FILE_SEARCH_QUERY_CHARS = 200
export const MAX_THREAD_TITLE_CHARS = 80
export const MAX_REVIEW_NOTES = 50
export const MAX_REVIEW_NOTE_LINES = 200
export const MAX_REVIEW_NOTE_QUOTE_BYTES = 16 * 1024
export const MAX_REVIEW_NOTE_TEXT_CHARS = 4000
export const MAX_REVIEW_NOTES_BYTES = 256 * 1024
export const DEFAULT_FINISHED_JOBS = 50
export const MAX_FINISHED_JOBS = 100
export const MAX_NEW_JOBS = 100
export const MAX_JOB_TITLE_CHARS = 160
export const MAX_JOB_TEXT_CHARS = 20_000
export const MAX_JOB_POINTS = 50
export const MAX_JOB_POINT_CHARS = 1000
export const MAX_JOB_IMAGES = 10
export const MAX_JOB_LIST_CHARS = 100_000
export const MAX_JOB_SEARCH_CHARS = 200
export const MAX_JOB_WAITS_FOR = 50
export const MAX_REQUEST_ID_CHARS = 64
export const MAX_SEARCH_CLIENT_CHARS = 128
export const MAX_ISSUE_SEARCH_CHARS = 200
export const MAX_ISSUE_LABELS = 10
export const MAX_ISSUES_AT_ONCE = 50
export const MAX_AUTOMATION_NAME_CHARS = 200
export const MAX_AUTOMATION_DESCRIPTION_CHARS = 1000
export const MAX_AUTOMATION_INSTRUCTIONS_CHARS = 200_000
export const MAX_AUTOMATION_TRIGGERS = 10
export const MAX_AUTOMATION_REPOS = 20
export const MAX_AUTOMATION_FILTERS = 10
export const MAX_AUTOMATION_FILTER_CHARS = 200
export const MAX_PROJECT_NAME_CHARS = 100
export const MAX_FOLDER_PATH_CHARS = 1024
export const MAX_THREAD_SEARCH_CHARS = 200
export const DEFAULT_THREAD_HITS = 20
export const MAX_THREAD_HITS = 50
export const MAX_MATCHES_PER_THREAD = 3
export const MAX_FILE_PATTERN_CHARS = 1000
export const MAX_FILE_GLOBS = 20
export const MAX_FILE_GLOB_CHARS = 200
export const MAX_SESSION_SEARCH_CHARS = 200
export const DEFAULT_SESSIONS = 50
export const MAX_SESSIONS = 100
export const MIN_SIMULATOR_SIDE = 320
export const DEFAULT_SIMULATOR_SIDE = 1100
export const MAX_SIMULATOR_SIDE = 1600
export const MAX_SIMULATOR_TEXT_CHARS = 1000
export const MAX_SIMULATOR_URL_CHARS = 2000

export const PROJECT_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'sky',
  'blue',
  'indigo',
  'violet',
  'fuchsia',
  'pink',
  'slate'
] as const
export const PROJECT_ICONS = [
  'folder',
  'code',
  'globe',
  'phone',
  'server',
  'database',
  'terminal',
  'bot',
  'package',
  'rocket',
  'palette',
  'book',
  'game',
  'shop',
  'lab',
  'tool'
] as const

export const CLOSE_CODES = {
  goingAway: 1001,
  badFrame: 4400,
  revoked: 4403,
  tooSlow: 4408,
  replaced: 4409,
  unsupportedVersion: 4426
} as const

export type CommandType = Command['type']
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>
export type ResultFor<T extends CommandType> = Extract<CommandResult, { type: T }>
export type EventType = Event['type']
export type EventOf<T extends EventType> = Extract<Event, { type: T }>

type CommandsWithoutResult = { [T in CommandType]: [ResultFor<T>] extends [never] ? T : never }[CommandType]
export const everyCommandHasAResult: [CommandsWithoutResult] extends [never] ? true : CommandsWithoutResult = true
