import type { Thread } from '@/features/workspace/types'
import type { Bot } from '@/lib/ipc'
import { HANDLE_MAX_CHARS } from './constants'
import type { BotProjectPick } from './types'

// The same rule as Rust's `slugify`, so the dialog shows the handle the bot will get (before a `-2` for a clash).
export const botHandle = (name: string) => {
  let slug = ''
  for (const char of name.toLowerCase()) {
    if (/^[a-z0-9]$/.test(char)) slug += char
    else if (slug !== '' && !slug.endsWith('-')) slug += '-'
    if (slug.length >= HANDLE_MAX_CHARS) break
  }
  const trimmed = slug.replace(/^-+|-+$/g, '')
  return trimmed === '' ? 'bot' : trimmed
}

export const defaultHomeFolder = (handle: string) => `~/bots/${handle}`

const isBotChat = (thread: Thread, botId: string) => thread.bot?.role === 'chat' && thread.bot.botId === botId

// A chat archived when the bot moved to another provider is history; the live one has no `archivedAt`.
export const chatOf = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads.find((thread) => isBotChat(thread, botId) && thread.archivedAt === null) ?? null

const activityAt = (thread: Thread) => thread.turnStartedAt ?? thread.lastTurnEndedAt ?? thread.updatedAt

export const workersOf = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads
    .filter((thread) => thread.bot?.role === 'worker' && thread.bot.botId === botId && thread.archivedAt === null)
    .sort((a, b) => activityAt(b) - activityAt(a))

export const botThreadIds = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads.filter((thread) => thread.bot?.botId === botId).map((thread) => thread.id)

type Pending = Readonly<Record<string, ReadonlyArray<unknown> | undefined>>

export const needsYouCount = (threadIds: ReadonlyArray<string>, approvals: Pending, questions: Pending) =>
  threadIds.reduce((sum, id) => sum + (approvals[id]?.length ?? 0) + (questions[id]?.length ?? 0), 0)

// `known` are the workspace's projects: a project removed from Mood Code no longer counts as one of the bot's.
export const pickBotProject = (
  bot: Pick<Bot, 'name' | 'projects'>,
  known: ReadonlyArray<{ id: string; path: string }>,
  asked: string | null
): BotProjectPick => {
  const usable = bot.projects.filter((project) => known.some((candidate) => candidate.id === project.id))
  const names = usable.map((project) => project.name).join(', ')
  if (usable.length === 0)
    return { refusal: `${bot.name} has no projects, so it cannot start workers. The owner adds them in its settings.` }
  if (asked === null) {
    const [only] = usable
    if (only && usable.length === 1) return { project: only }
    return { refusal: `Pass "project" with one of ${bot.name}'s projects: ${names}.` }
  }
  const wanted = asked.trim().toLowerCase()
  const found = usable.find((project) => project.id === asked || project.name.toLowerCase() === wanted)
  return found ? { project: found } : { refusal: `"${asked}" is not one of ${bot.name}'s projects: ${names}.` }
}
