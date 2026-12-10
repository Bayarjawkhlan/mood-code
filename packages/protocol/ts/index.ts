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

export const MAX_HANDSHAKE_FRAME_BYTES = 4 * 1024
export const MAX_FRAME_BYTES = 4 * 1024 * 1024
export const DEFAULT_TRANSCRIPT_LIMIT = 50
export const MAX_TRANSCRIPT_LIMIT = 200
export const MAX_FILE_READ_BYTES = 1024 * 1024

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
