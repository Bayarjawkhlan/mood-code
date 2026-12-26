import type { ModelChoice } from '@/features/models/types'
import { withoutFileSnapshots } from '@/features/threads/snapshots'
import { choiceProvider, isRunning, usableChoice } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Thread, ThreadBot } from '@/features/workspace/types'
import type { Access, Bot, ChannelRequest } from '@/lib/ipc'
import { aboutOf, aboutTitle, homeChatOf, liveChatsOf, newestChatAbout } from './chats'
import { useBots } from './store'

const threadsNow = () => useWorkspace.getState().threads

const chatChoice = (bot: Bot, base: ModelChoice | null, access: Access): ModelChoice =>
  usableChoice({
    instanceId: bot.instanceId,
    model: bot.model,
    effort: base?.instanceId === bot.instanceId ? base.effort : null,
    fast: false,
    ultracode: false,
    access
  })

export const addBotThread = (bot: Bot, title: string, link: ThreadBot, access: Access = bot.accessOwner) => {
  const choice = chatChoice(bot, null, access)
  const now = Date.now()
  const thread: Thread = {
    id: newId(),
    projectId: null,
    scratchPath: null,
    title,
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
    bot: link
  }
  useWorkspace.getState().addThread(thread)
  return thread.id
}

export const ensureBotChat = (bot: Bot) =>
  homeChatOf(threadsNow(), bot.id)?.id ?? addBotThread(bot, bot.name, { botId: bot.id, role: 'chat' })

// An empty title: the first prompt names it.
export const emptyBotChat = (bot: Bot) => {
  const unused = liveChatsOf(threadsNow(), bot.id).find((chat) => chat.title === '' && chat.items.length === 0)
  return unused?.id ?? addBotThread(bot, '', { botId: bot.id, role: 'chat', side: true })
}

export const newBotChat = (bot: Bot) => {
  const id = emptyBotChat(bot)
  useBots.getState().openChat(bot.id, id)
  return id
}

const isHeldUp = (chatId: string) =>
  Object.values(useBots.getState().runs).some((runs) =>
    runs.some((run) => run.threadId === chatId && run.status === 'running' && run.isStuck)
  )

export const chatAbout = (bot: Bot, about: string, title: string) => {
  const known = newestChatAbout(threadsNow(), bot.id, about)
  if (known && !isHeldUp(known.id)) return known.id
  return addBotThread(bot, title, { botId: bot.id, role: 'chat', side: true, about })
}

export const chatForRequest = (bot: Bot, request: ChannelRequest) =>
  // Made-up values name no real issue, so a test with them gets a chat of its own.
  request.source === undefined && request.test === 'sample'
    ? chatAbout(bot, `test:${request.triggerId ?? ''}`, aboutTitle(request))
    : chatAbout(bot, aboutOf(request), aboutTitle(request))

// The home chat, or one of the trigger's own while the home chat waits for an answer nobody gave.
export const chatForTrigger = (bot: Bot, trigger: { id: string; name: string }) => {
  const home = ensureBotChat(bot)
  return isHeldUp(home) ? chatAbout(bot, `trigger:${trigger.id}`, trigger.name) : home
}

// A sync sets every chat back to the bot's own model and access, so a change of anything else must not cause one.
export const chatsRunOther = (before: Bot, after: Bot) =>
  before.instanceId !== after.instanceId ||
  before.model !== after.model ||
  before.accessOwner !== after.accessOwner ||
  before.homeFolder !== after.homeFolder

export const renameHomeChat = (bot: Bot) => {
  const home = homeChatOf(threadsNow(), bot.id)
  if (home) useWorkspace.getState().updateThread(home.id, { title: bot.name })
}

// A chat on another provider cannot resume there. The home chat starts again, the others stay on the agent they
// began with.
export const syncChats = (bot: Bot) => {
  const { placeThread, updateThread } = useWorkspace.getState()
  for (const chat of liveChatsOf(threadsNow(), bot.id)) {
    const isSide = chat.bot?.role === 'chat' && chat.bot.side === true
    const choice = chatChoice(bot, chat.choice, bot.accessOwner)
    const agent = choiceProvider(choice)
    const isStuckOnAgent = agent !== chat.agent && chat.items.length > 0
    if (isStuckOnAgent && isSide) {
      if (chat.choice) updateThread(chat.id, { choice: { ...chat.choice, access: bot.accessOwner } })
    } else if (isStuckOnAgent) {
      if (!isRunning(chat)) placeThread(chat.id, { archivedAt: Date.now() })
    } else {
      const items = chat.cwd === bot.homeFolder ? chat.items : withoutFileSnapshots(chat.items)
      updateThread(chat.id, { choice, agent, cwd: bot.homeFolder, items, ...(!isSide && { title: bot.name }) })
    }
  }
}

export const setChatSettled = (chatId: string, isSettled: boolean) =>
  useWorkspace.getState().updateThread(chatId, { settledAt: isSettled ? Date.now() : null })
