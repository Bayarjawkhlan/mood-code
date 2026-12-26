import { t } from '@lingui/core/macro'
import { useEffect, useMemo, useState } from 'react'
import type { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import type { RingState } from '@/components/status-ring'
import { addToDraft } from '@/features/composer/utils'
import { useMemory } from '@/features/memory/store'
import { PREVIEW_REFRESH_MS } from '@/features/schedules/constants'
import { repeatLabel } from '@/features/schedules/labels'
import { openPage, showPage } from '@/features/shell/utils'
import { useTabs } from '@/features/tabs/store'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { deleteThread, isRunning, markdownPlainText } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { PromptRequest, Thread } from '@/features/workspace/types'
import { setThreadUnread } from '@/features/workspace/utils'
import { useNow } from '@/hooks/use-now'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type {
  AccessDraft,
  Bot,
  BotContents,
  BotSettings,
  GithubEvent,
  Repeat,
  StarterTrigger,
  Trigger,
  TriggerDraft
} from '@/lib/ipc'
import { chatsRunOther, ensureBotChat, newBotChat, renameHomeChat, syncChats } from './chat-threads'
import { isLook, isOnBotPage } from './chats'
import { BOTS_FOLDER, BOT_SOURCES, GITHUB_EVENTS } from './constants'
import { lastWords } from './rail'
import { dropTriggerRuns } from './requests'
import { useBots } from './store'
import { isNewKey } from './trigger-form'
import type { BoardItem, BotSection, BotSource, Suggestion } from './types'
import { botThreadIds, isTriggerLive, mentionText, needsYouCount } from './views'

type Navigate = ReturnType<typeof useNavigate>

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const loadBots = () =>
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

export const openBotChat = (botId: string, threadId: string, navigate: Navigate) => {
  useBots.getState().openChat(botId, threadId)
  openBot(botId, navigate, 'chat')
}

export const openNewBotChat = (bot: Bot, navigate: Navigate) => openBotChat(bot.id, newBotChat(bot), navigate)

export const openBotInMemory = (navigate: Navigate) => {
  useMemory.getState().selectFolder(BOTS_FOLDER)
  openPage('memory', navigate)
}

export const sourceTag = (source: BotSource) => BOT_SOURCES.find((item) => item.id === source)?.tag ?? 'CH'

export const askerLabel = ({ requester, reference: where, trigger }: PromptRequest) => {
  if (requester !== null) {
    // Without a reference it can be a trigger's name, passed on to a worker.
    const who = `@${requester}`
    return where === null ? requester : t`${who} on ${where}`
  }
  if (trigger === null) return t`Someone else`
  return where === null ? t`${trigger} · trigger` : t`${trigger} · ${where}`
}

// A link to a bot's chat thread opens the bot page's Chat instead; the chat never shows in a split.
export const showChatOfThread = (threadId: string) => {
  const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === threadId)
  if (!thread?.bot || !isOnBotPage(thread)) return null
  const { botId } = thread.bot
  if (isLook(thread)) {
    useBots.getState().setSection(botId, 'home')
    return botId
  }
  useBots.getState().openChat(botId, threadId)
  useBots.getState().setSection(botId, 'chat')
  return botId
}

const putBot = (bot: Bot) => {
  const { bots, setBots } = useBots.getState()
  setBots(bots.map((item) => (item.id === bot.id ? bot : item)))
}

export const createBot = async (settings: BotSettings, contents: BotContents) => {
  try {
    const bot = await ipc.botsCreate(settings, contents)
    useBots.getState().setBots([...useBots.getState().bots.filter((item) => item.id !== bot.id), bot])
    return bot
  } catch (error) {
    toast.error(t`Could not create the bot`, { description: errorText(error) })
    return null
  }
}

export const applyBotSettings = async (botId: string, settings: BotSettings) => {
  // Read before the call: Rust's change event can put the new bot in the store first.
  const before = useBots.getState().bots.find((item) => item.id === botId)
  const bot = await ipc.botsUpdate(botId, settings)
  putBot(bot)
  if (!before || chatsRunOther(before, bot)) syncChats(bot)
  else if (before.name !== bot.name) renameHomeChat(bot)
  return bot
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
  for (const trigger of bot.triggers) dropTriggerRuns(trigger.id)
  const { threads, changeThread } = useWorkspace.getState()
  const mine = threads.filter((thread) => thread.bot?.botId === bot.id)
  const chats = new Set(mine.flatMap((thread) => (isOnBotPage(thread) ? [thread.id] : [])))
  // Workers first: deleting a chat stops the sub-threads it still has.
  for (const thread of mine) {
    if (chats.has(thread.id)) continue
    changeThread(thread.id, ({ bot: _gone, parent, ...rest }) =>
      parent && !chats.has(parent.threadId) ? { ...rest, parent } : rest
    )
  }
  for (const id of chats) deleteThread(id)
  useBots.getState().setBots(useBots.getState().bots.filter((item) => item.id !== bot.id))
  useBots.getState().forget(bot.id)
  useTabs.getState().closeBot(bot.id)
  if (botPath(window.location.pathname) === bot.id) showPage('workspace')
  const name = bot.name
  toast.success(t`Deleted ${name}`, { description: t`Its soul and memory are in the Trash; its home folder stays.` })
  return true
}

type Pending = Parameters<typeof needsYouCount>[1]

const proposalsOf = (bot: Bot | undefined) => bot?.triggers.filter((trigger) => trigger.proposal).length ?? 0

const waitingItems = (items: ReadonlyArray<BoardItem>, botId: string, approvals: Pending, questions: Pending) =>
  items.filter(
    (item) =>
      item.botId === botId &&
      item.state === 'needsYou' &&
      (item.threadId === null || needsYouCount([item.threadId], approvals, questions) === 0)
  ).length

export const isBotWorking = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads.some((thread) => thread.bot?.botId === botId && !isLook(thread) && isRunning(thread))

// Requests, triggers someone else asked for, and board items only the owner can move on. An item whose worker asks
// counts through its request.
export const botNeedsYou = (
  bot: Bot,
  threads: ReadonlyArray<Thread>,
  items: ReadonlyArray<BoardItem>,
  approvals: Pending,
  questions: Pending
) =>
  needsYouCount(botThreadIds(threads, bot.id), approvals, questions) +
  proposalsOf(bot) +
  waitingItems(items, bot.id, approvals, questions)

export const useBotNeedsYou = (botId: string) => {
  const ids = useWorkspace((state) => botThreadIds(state.threads, botId).join('\n'))
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)
  const proposed = useBots((state) => proposalsOf(state.bots.find((bot) => bot.id === botId)))
  const waiting = useBots((state) => waitingItems(state.items, botId, approvals, questions))
  return needsYouCount(ids === '' ? [] : ids.split('\n'), approvals, questions) + proposed + waiting
}

// Only a bot's helpers are called workers; other threads have sub-threads.
export const useIsWorker = (threadId: string) =>
  useWorkspace((state) => state.threads.find((thread) => thread.id === threadId)?.bot?.role === 'worker')

// An edit of a trigger that is gone cannot be opened any more, so it does not count.
export const useUnsavedSections = (bot: Bot): Array<BotSection> => {
  const files = useBots((state) => state.fileDrafts[bot.id])
  const triggers = useBots((state) => state.triggerDrafts[bot.id])
  const hasTrigger = Object.keys(triggers ?? {}).some(
    (key) => isNewKey(key) || bot.triggers.some((trigger) => trigger.id === key)
  )
  return [...(files ? (['soul'] as const) : []), ...(hasTrigger ? (['triggers'] as const) : [])]
}

export const useBotWorking = (botId: string) => useWorkspace((state) => isBotWorking(state.threads, botId))

export const botRing = (needsYou: number, working: boolean, paused: boolean) => {
  if (needsYou > 0) return 'needsYou'
  if (working) return 'working'
  return paused ? 'snoozed' : 'idle'
}

// Every bot at once, for a list that also speaks for the rows it leaves out.
export const useBotRings = (): ReadonlyMap<string, RingState> => {
  const bots = useBots((state) => state.bots)
  const items = useBots((state) => state.items)
  const threads = useWorkspace((state) => state.threads)
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)

  return useMemo(
    () =>
      new Map(
        bots.map((bot) => {
          const needsYou = botNeedsYou(bot, threads, items, approvals, questions)
          return [bot.id, botRing(needsYou, isBotWorking(threads, bot.id), bot.paused)]
        })
      ),
    [bots, items, threads, approvals, questions]
  )
}

export const isBotMuted = (bot: Bot) => bot.notify === 'none'

// Reading clears every thread of the bot; marking as unread needs one to carry the mark, which is its home chat.
export const setBotUnread = (bot: Bot, isUnread: boolean) => {
  if (isUnread) {
    setThreadUnread(ensureBotChat(bot), true)
    return
  }
  for (const thread of useWorkspace.getState().threads)
    if (thread.bot?.botId === bot.id && thread.unread) setThreadUnread(thread.id, false)
}

// The line under a bot's name in the sidebar.
export const activityLabel = (bot: Bot, latest: Thread | null) => {
  if (!latest) return bot.purpose ?? t`No messages yet`
  const title = latest.title
  if (isRunning(latest)) return latest.bot?.role === 'worker' ? t`Working on “${title}”` : t`Answering`
  if (latest.lastTurnStatus === 'failed') return latest.bot?.role === 'worker' ? t`“${title}” failed` : t`Failed`
  const words = lastWords(latest)
  return words === null ? title : (markdownPlainText(words).trim().split('\n')[0] ?? title)
}

export const botStatusLabel = (working: boolean, paused: boolean) => {
  if (paused) return t`Paused · This Mac`
  return working ? t`Working · This Mac` : t`Idle · This Mac`
}

export const githubEventLabel = (event: GithubEvent, handle: string) => {
  if (event === 'mentioned') {
    const mention = mentionText(handle)
    return t`${mention} mentioned`
  }
  const found = GITHUB_EVENTS.find((item) => item.id === event)
  return found ? translate(found.label) : event
}

export const triggerWhenLabel = (trigger: Trigger, handle: string) => {
  switch (trigger.when.type) {
    case 'schedule':
      return repeatLabel(trigger.when.repeat)
    case 'github': {
      const event = githubEventLabel(trigger.when.event, handle)
      const repos = trigger.when.repos.join(', ')
      return t`GitHub · ${event} · ${repos}`
    }
    case 'linear': {
      const { event, teams } = trigger.when
      const label = trigger.when.label ?? ''
      const names = teams.map(({ name }) => name).join(', ')
      if (event === 'mentioned') {
        const mention = mentionText(handle)
        return t`Linear · ${mention} mentioned · ${names}`
      }
      return t`Linear · Label ${label} added · ${names}`
    }
    case 'slack': {
      const names = trigger.when.channels.map(({ name }) => `#${name}`).join(', ')
      return t`Slack · Mentioned · ${names}`
    }
  }
}

const putTrigger = (botId: string, trigger: Trigger) => {
  const { bots, setBots } = useBots.getState()
  setBots(
    bots.map((bot) => {
      if (bot.id !== botId) return bot
      const isKnown = bot.triggers.some((item) => item.id === trigger.id)
      return {
        ...bot,
        triggers: isKnown
          ? bot.triggers.map((item) => (item.id === trigger.id ? trigger : item))
          : [...bot.triggers, trigger]
      }
    })
  )
}

export const createTrigger = async (botId: string, draft: TriggerDraft, starter: StarterTrigger | null) => {
  try {
    const trigger = await ipc.botsTriggerCreate(botId, draft, starter, null)
    putTrigger(botId, trigger)
    return trigger
  } catch (error) {
    toast.error(t`Could not save the trigger`, { description: errorText(error) })
    return null
  }
}

export const updateTrigger = async (botId: string, triggerId: string, draft: TriggerDraft) => {
  try {
    const trigger = await ipc.botsTriggerUpdate(botId, triggerId, draft)
    putTrigger(botId, trigger)
    return trigger
  } catch (error) {
    toast.error(t`Could not save the trigger`, { description: errorText(error) })
    return null
  }
}

// The owner's yes to a trigger someone else asked for.
export const applyTriggerApproval = async (botId: string, triggerId: string, read: Trigger | null = null) =>
  putTrigger(botId, await ipc.botsTriggerApprove(botId, triggerId, read))

export const approveTrigger = async (botId: string, triggerId: string) => {
  try {
    await applyTriggerApproval(botId, triggerId)
  } catch (error) {
    toast.error(t`Could not approve the trigger`, { description: errorText(error) })
  }
}

export const dropStarter = async (botId: string, starter: StarterTrigger) => {
  try {
    putBot(await ipc.botsStarterDrop(botId, starter))
  } catch (error) {
    toast.error(t`Could not remove the starter trigger`, { description: errorText(error) })
  }
}

export const applyTriggerEnabled = async (botId: string, triggerId: string, enabled: boolean) =>
  putTrigger(botId, await ipc.botsTriggerSetEnabled(botId, triggerId, enabled))

export const setTriggerEnabled = async (botId: string, triggerId: string, enabled: boolean) => {
  try {
    await applyTriggerEnabled(botId, triggerId, enabled)
  } catch (error) {
    toast.error(enabled ? t`Could not turn the trigger on` : t`Could not turn the trigger off`, {
      description: errorText(error)
    })
  }
}

export const removeTrigger = async (botId: string, triggerId: string) => {
  await ipc.botsTriggerDelete(botId, triggerId)
  useBots
    .getState()
    .setBots(
      useBots
        .getState()
        .bots.map((bot) =>
          bot.id === botId ? { ...bot, triggers: bot.triggers.filter((trigger) => trigger.id !== triggerId) } : bot
        )
    )
  dropTriggerRuns(triggerId)
  useBots.getState().setTriggerDraft(botId, triggerId, null)
}

export const deleteTrigger = async (botId: string, triggerId: string) => {
  try {
    await removeTrigger(botId, triggerId)
    return true
  } catch (error) {
    toast.error(t`Could not delete the trigger`, { description: errorText(error) })
    return false
  }
}

const loadGithub = () =>
  ipc
    .botsGithubStatus()
    .then((github) => useBots.getState().setGithub(github))
    .catch((error: unknown) => console.error('Could not read the GitHub channel', error))

const loadServices = () =>
  ipc
    .botsServiceStatus()
    .then((services) => useBots.getState().setServices(services))
    .catch((error: unknown) => console.error('Could not read the state of Linear and Slack', error))

export const watchChannels = () => {
  void loadGithub()
  void loadServices()
  const stop = ipc.onBotsGithubChanged(() => {
    void loadGithub()
    void loadServices()
  })
  return () => void stop.then((unlisten) => unlisten())
}

export const settleSuggestion = (botId: string, id: string, state: 'started' | 'dismissed', chatId?: string) =>
  useBots
    .getState()
    .setSuggestions(botId, (known) =>
      known.map((suggestion) =>
        suggestion.id === id ? { ...suggestion, state, ...(chatId && { chatId }) } : suggestion
      )
    )

export const dismissSuggestion = (botId: string, id: string) => settleSuggestion(botId, id, 'dismissed')

// Nothing is sent: the owner reads the request in the composer first.
export const startSuggestion = (bot: Bot, suggestion: Suggestion) => {
  addToDraft(newBotChat(bot), suggestion.ask)
  settleSuggestion(bot.id, suggestion.id, 'started')
  useBots.getState().setSection(bot.id, 'chat')
}

export const saveAccess = async (botId: string, draft: AccessDraft) => {
  try {
    const bot = await ipc.botsAccessSave(botId, draft)
    putBot(bot)
    return bot
  } catch (error) {
    toast.error(t`Could not save who can ask`, { description: errorText(error) })
    return null
  }
}

export const checkGithubNow = () =>
  ipc.botsGithubCheckNow().catch((error: unknown) => console.error('Could not check GitHub', error))

const liveRepeats = (bot: Bot) =>
  bot.triggers.flatMap((trigger): Array<[string, Repeat]> =>
    trigger.when.type === 'schedule' && isTriggerLive(bot, trigger) ? [[trigger.id, trigger.when.repeat]] : []
  )

const nextTimesOf = async (repeats: ReadonlyArray<[string, Repeat]>) => {
  const pairs = await Promise.all(
    repeats.map(async ([id, repeat]) => {
      const [at] = await ipc.schedulePreview(repeat, 1).catch(() => [])
      return [id, at] as const
    })
  )
  const found: Record<string, number> = {}
  for (const [id, at] of pairs) if (at !== undefined) found[id] = at
  return found
}

// When each of the bot's schedule triggers fires next, by trigger id; a trigger that is off or paused has none.
export const nextRunsOf = (bot: Bot) => nextTimesOf(liveRepeats(bot))

export const useNextRuns = (bot: Bot) => {
  const key = JSON.stringify(liveRepeats(bot))
  const now = useNow(PREVIEW_REFRESH_MS)

  const [next, setNext] = useState<Record<string, number>>({})

  useEffect(() => {
    let cancelled = false
    void nextTimesOf(JSON.parse(key) as Array<[string, Repeat]>).then((found) => {
      if (!cancelled) setNext(found)
    })
    return () => {
      cancelled = true
    }
  }, [key, now])

  return next
}
