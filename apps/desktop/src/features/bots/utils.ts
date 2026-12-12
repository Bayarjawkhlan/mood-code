import { t } from '@lingui/core/macro'
import type { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import type { RingState } from '@/components/status-ring'
import { useMemory } from '@/features/memory/store'
import type { ModelChoice } from '@/features/models/types'
import { openPage, showPage } from '@/features/shell/utils'
import { useTabs } from '@/features/tabs/store'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { choiceProvider, deleteThread, isRunning, usableChoice } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { Bot, BotSettings, BotTemplate } from '@/lib/ipc'
import { BOTS_FOLDER, BOT_SOURCES } from './constants'
import { useBots } from './store'
import type { BotSection, BotSource } from './types'
import { botThreadIds, chatOf, needsYouCount } from './views'

type Navigate = ReturnType<typeof useNavigate>

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const loadBots = () =>
  ipc
    .botsList()
    .then((bots) => {
      useBots.getState().setBots(bots)
      useTabs.getState().keepBots(new Set(bots.map((bot) => bot.id)))
    })
    .catch((error: unknown) => console.error('Could not read the bots', error))

export const watchBots = () => {
  void loadBots()
  const stop = ipc.onBotsChanged(() => void loadBots())
  return () => void stop.then((unlisten) => unlisten())
}

export const botPath = (pathname: string) => {
  const match = /^\/bots\/([^/]+)/.exec(pathname)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

export const openBot = (botId: string, navigate: Navigate, section?: BotSection) => {
  if (section) useBots.getState().setSection(botId, section)
  void navigate({ to: '/bots/$botId', params: { botId } })
}

export const openBotInMemory = (navigate: Navigate) => {
  useMemory.getState().selectFolder(BOTS_FOLDER)
  openPage('memory', navigate)
}

export const sourceTag = (source: BotSource) => BOT_SOURCES.find((item) => item.id === source)?.tag ?? 'CH'

// A link to a bot's chat thread opens the bot page's Chat instead; the chat never shows in a split.
export const showChatOfThread = (threadId: string) => {
  const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === threadId)
  if (thread?.bot?.role !== 'chat') return null
  useBots.getState().setSection(thread.bot.botId, 'chat')
  return thread.bot.botId
}

const chatChoice = (bot: Bot, base: ModelChoice | null): ModelChoice =>
  usableChoice({
    instanceId: bot.instanceId,
    model: bot.model,
    effort: base?.instanceId === bot.instanceId ? base.effort : null,
    fast: false,
    ultracode: false,
    access: bot.accessOwner
  })

export const ensureBotChat = (bot: Bot) => {
  const existing = chatOf(useWorkspace.getState().threads, bot.id)
  if (existing) return existing.id
  const choice = chatChoice(bot, null)
  const now = Date.now()
  const thread: Thread = {
    id: newId(),
    projectId: null,
    scratchPath: null,
    title: bot.name,
    agent: choiceProvider(choice),
    externalId: null,
    pendingStart: null,
    createdAt: now,
    updatedAt: now,
    settledAt: null,
    snoozedUntil: null,
    pinnedAt: null,
    archivedAt: null,
    turnStartedAt: null,
    lastTurnEndedAt: null,
    lastTurnDurationMs: null,
    lastTurnStatus: null,
    choice,
    cwd: bot.homeFolder,
    queue: [],
    unread: false,
    items: [],
    subThreads: [],
    bot: { botId: bot.id, role: 'chat' }
  }
  useWorkspace.getState().addThread(thread)
  return thread.id
}

// A chat on another provider cannot resume there, so changing the agent's kind starts a new chat.
const syncChat = (bot: Bot) => {
  const chat = chatOf(useWorkspace.getState().threads, bot.id)
  if (!chat) return
  const choice = chatChoice(bot, chat.choice)
  const agent = choiceProvider(choice)
  if (agent !== chat.agent && chat.items.length > 0) {
    if (isRunning(chat)) return
    useWorkspace.getState().placeThread(chat.id, { archivedAt: Date.now() })
    return
  }
  useWorkspace.getState().updateThread(chat.id, { choice, agent, cwd: bot.homeFolder, title: bot.name })
}

export const createBot = async (settings: BotSettings, template: BotTemplate) => {
  try {
    const bot = await ipc.botsCreate(settings, template)
    useBots.getState().setBots([...useBots.getState().bots.filter((item) => item.id !== bot.id), bot])
    return bot
  } catch (error) {
    toast.error(t`Could not create the bot`, { description: errorText(error) })
    return null
  }
}

export const saveBot = async (botId: string, settings: BotSettings) => {
  try {
    const bot = await ipc.botsUpdate(botId, settings)
    useBots.getState().setBots(useBots.getState().bots.map((item) => (item.id === bot.id ? bot : item)))
    syncChat(bot)
    return bot
  } catch (error) {
    toast.error(t`Could not save the bot`, { description: errorText(error) })
    return null
  }
}

export const setBotPaused = (bot: Bot, paused: boolean) =>
  ipc.botsSetPaused(bot.id, paused).catch((error: unknown) => {
    toast.error(paused ? t`Could not pause the bot` : t`Could not resume the bot`, { description: errorText(error) })
  })

// Workers are real threads with worktrees and pull requests, so they stay as plain threads in their projects.
export const deleteBot = async (bot: Bot) => {
  try {
    await ipc.botsDelete(bot.id)
  } catch (error) {
    toast.error(t`Could not delete the bot`, { description: errorText(error) })
    return false
  }
  const { threads, changeThread } = useWorkspace.getState()
  for (const thread of threads) {
    if (thread.bot?.botId !== bot.id) continue
    if (thread.bot.role === 'chat') deleteThread(thread.id)
    else changeThread(thread.id, ({ bot: _gone, ...rest }) => rest)
  }
  useBots.getState().setBots(useBots.getState().bots.filter((item) => item.id !== bot.id))
  useTabs.getState().closeBot(bot.id)
  if (botPath(window.location.pathname) === bot.id) showPage('workspace')
  const name = bot.name
  toast.success(t`Deleted ${name}`, { description: t`Its soul and memory are in the Trash; its home folder stays.` })
  return true
}

export const useBotNeedsYou = (botId: string) => {
  const ids = useWorkspace((state) => botThreadIds(state.threads, botId).join('\n'))
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)
  return needsYouCount(ids === '' ? [] : ids.split('\n'), approvals, questions)
}

export const useBotWorking = (botId: string) =>
  useWorkspace((state) => state.threads.some((thread) => thread.bot?.botId === botId && isRunning(thread)))

export const botRing = (needsYou: number, working: boolean, paused: boolean): RingState => {
  if (needsYou > 0) return 'needsYou'
  if (working) return 'working'
  return paused ? 'snoozed' : 'idle'
}

export const botStatusLabel = (working: boolean, paused: boolean) => {
  if (paused) return t`Paused · This Mac`
  return working ? t`Working · This Mac` : t`Idle · This Mac`
}
