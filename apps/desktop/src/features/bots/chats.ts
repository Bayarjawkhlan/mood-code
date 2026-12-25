import { withoutHidden } from '@mood-code/protocol/hidden'
import type { Thread } from '@/features/workspace/types'
import type { ChannelRequest } from '@/lib/ipc'
import { TITLE_MAX_CHARS } from './constants'

type BotLink = Pick<Thread, 'bot'>

// Chats and look arounds live on the bot's page only; its workers show like other threads.
export const isOnBotPage = (thread: BotLink) => thread.bot?.role === 'chat' || thread.bot?.role === 'look'

export const isLook = (thread: BotLink) => thread.bot?.role === 'look'

// Not shown outside the bot's page: a look around, and a new chat nobody has written in.
export const isUnlisted = (thread: Pick<Thread, 'bot' | 'title' | 'items'>) =>
  isLook(thread) || (thread.bot?.role === 'chat' && thread.title === '' && thread.items.length === 0)

const isLiveChat = (thread: Thread, botId: string) =>
  thread.bot?.role === 'chat' && thread.bot.botId === botId && thread.archivedAt === null

// A chat archived when the bot moved to another provider is history; the live one has no `archivedAt`.
export const homeChatOf = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads.find((thread) => isLiveChat(thread, botId) && thread.bot?.role === 'chat' && !thread.bot.side) ?? null

export const activityAt = (thread: Thread) => thread.turnStartedAt ?? thread.lastTurnEndedAt ?? thread.updatedAt

export const liveChatsOf = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads.filter((thread) => isLiveChat(thread, botId))

// The home chat first, then the others with the latest on top. Settled ones are listed apart.
export const chatsOf = (threads: ReadonlyArray<Thread>, botId: string) => {
  const home = homeChatOf(threads, botId)
  const others = liveChatsOf(threads, botId)
    .filter((thread) => thread.id !== home?.id)
    .sort((a, b) => activityAt(b) - activityAt(a))
  return {
    home,
    open: others.filter((thread) => thread.settledAt === null),
    settled: others.filter((thread) => thread.settledAt !== null)
  }
}

export const workersOf = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads
    .filter((thread) => thread.bot?.role === 'worker' && thread.bot.botId === botId && thread.archivedAt === null)
    .sort((a, b) => activityAt(b) - activityAt(a))

// The chat a GitHub request goes on in: one per issue or pull request, and one per repository for what has no number.
export const aboutOf = ({ repo, number }: Pick<ChannelRequest, 'repo' | 'number'>) =>
  number === null ? repo : `${repo}#${number}`

export const newestChatAbout = (threads: ReadonlyArray<Thread>, botId: string, about: string) =>
  liveChatsOf(threads, botId)
    .filter((thread) => thread.bot?.role === 'chat' && thread.bot.about?.toLowerCase() === about.toLowerCase())
    .reduce<Thread | null>((newest, thread) => (newest && newest.createdAt >= thread.createdAt ? newest : thread), null)

// The title comes from GitHub, so it is one plain line with nothing hidden in it.
export const aboutTitle = ({ repo, number, title }: Pick<ChannelRequest, 'repo' | 'number' | 'title'>) => {
  const short = repo.split('/')[1] ?? repo
  if (number === null) return short
  const clean = withoutHidden(title ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  const line = clean === '' ? `${short}#${number}` : `${short}#${number} ${clean}`
  return line.length > TITLE_MAX_CHARS ? `${line.slice(0, TITLE_MAX_CHARS - 1)}…` : line
}

const ABOUT = /^([\w.-]+\/[\w.-]+)(?:#(\d+))?$/

// GitHub sends an issue address of a pull request on to it.
export const githubLink = (about: string | null) => {
  const match = ABOUT.exec(about ?? '')
  if (!match?.[1]) return null
  return `https://github.com/${match[1]}${match[2] === undefined ? '' : `/issues/${match[2]}`}`
}
