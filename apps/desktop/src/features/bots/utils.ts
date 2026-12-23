import { t } from '@lingui/core/macro'
import { useEffect, useState } from 'react'
import type { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import type { RingState } from '@/components/status-ring'
import { useMemory } from '@/features/memory/store'
import type { ModelChoice } from '@/features/models/types'
import { startBotWorker } from '@/features/orchestration/utils'
import { PREVIEW_REFRESH_MS } from '@/features/schedules/constants'
import { decideStart } from '@/features/schedules/engine'
import { repeatLabel } from '@/features/schedules/labels'
import { openPage, showPage } from '@/features/shell/utils'
import { useTabs } from '@/features/tabs/store'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { choiceProvider, deleteThread, isRunning, sendPrompt, usableChoice } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { useNow } from '@/hooks/use-now'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type {
  AccessDraft,
  Bot,
  BotContents,
  BotSettings,
  ChannelRequest,
  Repeat,
  ScheduleFire,
  Trigger,
  TriggerDraft
} from '@/lib/ipc'
import { BOTS_FOLDER, BOT_SOURCES, GITHUB_EVENTS, TRIGGER_SYNC_DELAY_MS } from './constants'
import { useBots } from './store'
import type { BotSection, BotSource, TriggerRun } from './types'
import {
  botThreadIds,
  chatOf,
  isTriggerLive,
  mentionText,
  needsYouCount,
  promptRequestOf,
  repliesDue,
  runEnd,
  triggerEntries,
  triggerPrompt
} from './views'
import type { TriggerOccasion } from './views'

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
  for (const trigger of bot.triggers) useBots.getState().dropRuns(trigger.id)
  const { threads, changeThread } = useWorkspace.getState()
  const mine = threads.filter((thread) => thread.bot?.botId === bot.id)
  const chats = new Set(mine.flatMap((thread) => (thread.bot?.role === 'chat' ? [thread.id] : [])))
  // Workers first: deleting a chat stops the sub-threads it still has.
  for (const thread of mine) {
    if (chats.has(thread.id)) continue
    changeThread(thread.id, ({ bot: _gone, parent, ...rest }) =>
      parent && !chats.has(parent.threadId) ? { ...rest, parent } : rest
    )
  }
  for (const id of chats) deleteThread(id)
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

// Triggers: Rust's scheduler, the Automations engine, says when one is due; this side posts it into the bot.

const findBot = (botId: string) => useBots.getState().bots.find((bot) => bot.id === botId)

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

export const githubEventLabel = (event: Trigger['when'] & { type: 'github' }, handle: string) => {
  if (event.event === 'mentioned') {
    const mention = mentionText(handle)
    return t`${mention} mentioned`
  }
  const found = GITHUB_EVENTS.find((item) => item.id === event.event)
  return found ? translate(found.label) : event.event
}

export const triggerWhenLabel = (trigger: Trigger, handle: string) => {
  switch (trigger.when.type) {
    case 'schedule':
      return repeatLabel(trigger.when.repeat)
    case 'github': {
      const event = githubEventLabel(trigger.when, handle)
      const repos = trigger.when.repos.map((repo) => repo.split('/')[1] ?? repo).join(', ')
      return t`GitHub · ${event} · ${repos}`
    }
  }
}

const isTriggerRunGoing = (triggerId: string) =>
  starting.has(triggerId) || (useBots.getState().runs[triggerId] ?? []).some((run) => run.status === 'running')

// Bot triggers use the Automations rules with their one overlap choice: skip while the last run is still going.
const mayStart = (triggerId: string, isEvent: boolean) =>
  decideStart({
    overlap: 'skip',
    isGoing: isTriggerRunGoing(triggerId),
    isEvent,
    hasOwnWorktree: false,
    waiting: { times: 0, events: 0 },
    startedLastHour: 0
  }).type === 'start'

const replaceTrigger = (botId: string, trigger: Trigger) =>
  useBots
    .getState()
    .setBots(
      useBots
        .getState()
        .bots.map((bot) =>
          bot.id === botId
            ? { ...bot, triggers: bot.triggers.map((item) => (item.id === trigger.id ? trigger : item)) }
            : bot
        )
    )

export const saveTrigger = async (botId: string, triggerId: string | null, draft: TriggerDraft) => {
  try {
    const trigger = await ipc.botsTriggerSave(botId, triggerId, draft)
    const bot = findBot(botId)
    if (bot && triggerId === null) {
      useBots
        .getState()
        .setBots(
          useBots
            .getState()
            .bots.map((item) => (item.id === botId ? { ...item, triggers: [...item.triggers, trigger] } : item))
        )
    } else replaceTrigger(botId, trigger)
    return trigger
  } catch (error) {
    toast.error(t`Could not save the trigger`, { description: errorText(error) })
    return null
  }
}

export const setTriggerEnabled = async (botId: string, triggerId: string, enabled: boolean) => {
  try {
    replaceTrigger(botId, await ipc.botsTriggerSetEnabled(botId, triggerId, enabled))
  } catch (error) {
    toast.error(enabled ? t`Could not turn the trigger on` : t`Could not turn the trigger off`, {
      description: errorText(error)
    })
  }
}

export const deleteTrigger = async (botId: string, triggerId: string) => {
  try {
    await ipc.botsTriggerDelete(botId, triggerId)
  } catch (error) {
    toast.error(t`Could not delete the trigger`, { description: errorText(error) })
    return false
  }
  useBots
    .getState()
    .setBots(
      useBots
        .getState()
        .bots.map((bot) =>
          bot.id === botId ? { ...bot, triggers: bot.triggers.filter((trigger) => trigger.id !== triggerId) } : bot
        )
    )
  useBots.getState().dropRuns(triggerId)
  return true
}

type TriggerRequest = { dueAt: number; at: number; occasion: TriggerOccasion }

const starting = new Set<string>()

const endRun = (bot: Bot, trigger: Trigger, request: TriggerRequest, status: 'failed' | 'skipped', reason: string) =>
  useBots.getState().addRun({
    id: newId(),
    botId: bot.id,
    triggerId: trigger.id,
    threadId: null,
    dueAt: request.dueAt,
    startedAt: request.at,
    endedAt: request.at,
    status,
    late: request.occasion.kind === 'scheduled' && request.occasion.late,
    reason
  })

// Resolves to the thread the instructions went to: the bot's chat, or a new worker of it.
const deliver = async (bot: Bot, trigger: Trigger, request: TriggerRequest) => {
  const chatId = ensureBotChat(bot)
  const { occasion } = request
  const text = triggerPrompt(trigger.name, occasion, trigger.prompt)
  const tag =
    occasion.kind === 'event'
      ? promptRequestOf(occasion.request, trigger)
      : {
          source: 'trigger' as const,
          requestId: null,
          requester: null,
          asker: null,
          access: null,
          reference: null,
          url: null,
          text: null,
          trigger: trigger.name,
          reply: false
        }
  const { workIn } = trigger
  if (workIn.type === 'chat') {
    sendPrompt(chatId, { text, images: [], request: tag })
    return chatId
  }
  const chat = findThread(chatId)
  const project = bot.projects.find((candidate) => candidate.id === workIn.projectId)
  if (!chat) throw new Error(t`The bot’s chat could not be opened`)
  if (!project) throw new Error(t`Its project is no longer one of the bot’s projects`)
  return startBotWorker(
    chat,
    {
      prompt: text,
      title: trigger.name,
      project: project.name,
      workspace: workIn.type === 'worktree' ? 'own' : 'shared'
    },
    {
      source: 'trigger',
      requester: trigger.name,
      access: occasion.kind === 'event' ? occasion.request.access : trigger.access,
      ...(tag.reply && { request: tag })
    }
  )
}

const startTriggerRun = async (botId: string, triggerId: string, request: TriggerRequest) => {
  const bot = findBot(botId)
  const trigger = bot?.triggers.find((item) => item.id === triggerId)
  if (!bot || !trigger || starting.has(triggerId)) return
  starting.add(triggerId)
  try {
    const threadId = await deliver(bot, trigger, request)
    useBots.getState().addRun({
      id: newId(),
      botId,
      triggerId,
      threadId,
      dueAt: request.dueAt,
      startedAt: request.at,
      endedAt: null,
      status: 'running',
      late: request.occasion.kind === 'scheduled' && request.occasion.late,
      reason: null
    })
  } catch (error) {
    const reason = errorText(error)
    if (request.occasion.kind === 'event') dropRequest(request.occasion.request)
    endRun(bot, trigger, request, 'failed', reason)
    const name = trigger.name
    toast.error(t`Trigger ${name} failed`, { description: reason })
  } finally {
    starting.delete(triggerId)
  }
}

export const runTriggerNow = (botId: string, triggerId: string) => {
  if (isTriggerRunGoing(triggerId)) {
    toast.error(t`The last run of this trigger is still going`)
    return
  }
  const now = Date.now()
  void startTriggerRun(botId, triggerId, { dueAt: now, at: now, occasion: { kind: 'test' } })
}

// The agent reads the due time, so it is in the system locale whatever language the app shows.
const dueText = (dueAt: number) =>
  new Date(dueAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const handleTriggerFire = (fire: ScheduleFire) => {
  const bot = findBot(fire.ownerId)
  const trigger = bot?.triggers.find((item) => item.id === fire.triggerId)
  if (!bot || !trigger || !isTriggerLive(bot, trigger)) return
  const request: TriggerRequest = {
    dueAt: fire.dueAt,
    at: fire.firedAt,
    occasion: { kind: 'scheduled', due: dueText(fire.dueAt), late: fire.kind === 'runLate' }
  }
  if (mayStart(trigger.id, false)) void startTriggerRun(bot.id, trigger.id, request)
  else endRun(bot, trigger, request, 'skipped', t`the last run was still going`)
}

const runningRuns = () =>
  Object.values(useBots.getState().runs).flatMap((runs) => runs.filter((run) => run.status === 'running'))

const checkRuns = (runs: ReadonlyArray<TriggerRun>) => {
  const now = Date.now()
  for (const run of runs) {
    const end = run.threadId === null ? null : runEnd(run, findThread(run.threadId), now)
    if (!end) continue
    const reason = end.reason === null ? null : t`its thread was deleted`
    useBots.getState().updateRun(run.triggerId, run.id, { status: end.status, endedAt: end.endedAt, reason })
  }
}

let syncTimer: ReturnType<typeof setTimeout> | undefined
// Rust fires runs missed while the app was closed as soon as it has the list, so it waits for the listener and bots.
let listening = false

const syncSoon = () => {
  if (!listening || !useBots.getState().isLoaded) return
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    const { bots, runs } = useBots.getState()
    ipc
      .schedulerSyncTriggers(triggerEntries(bots, runs))
      .catch((error: unknown) => console.error('Could not sync the bot triggers', error))
  }, TRIGGER_SYNC_DELAY_MS)
}

export const watchTriggers = () => {
  let cancelled = false
  let running = runningRuns()
  const stops: Array<() => void> = [
    useBots.subscribe((state, previous) => {
      if (state.runs !== previous.runs) running = runningRuns()
      if (state.bots !== previous.bots || state.runs !== previous.runs || state.isLoaded !== previous.isLoaded)
        syncSoon()
    }),
    useWorkspace.subscribe((state, previous) => {
      if (state.threads === previous.threads || running.length === 0) return
      // Ending a run changes the bots store, so the check runs outside this notification.
      const current = running
      queueMicrotask(() => checkRuns(current))
    })
  ]
  ipc
    .onBotTriggerFired(handleTriggerFire)
    .then((unlisten) => {
      if (cancelled) {
        unlisten()
        return
      }
      stops.push(unlisten)
      listening = true
      syncSoon()
    })
    .catch((error: unknown) => console.error('Could not listen for bot triggers', error))
  return () => {
    cancelled = true
    listening = false
    clearTimeout(syncTimer)
    for (const stop of stops) stop()
  }
}

// Channels: Rust's GitHub poller queues requests that passed Who can ask; this side posts them into the bot and
// hands the bot's answer back for Rust to post.

const dropRequest = (request: ChannelRequest) => {
  if (!request.reply) return
  ipc
    .botsGithubReply(request.id, null)
    .catch((error: unknown) => console.error('Could not close the GitHub request', error))
}

const handleRequest = (request: ChannelRequest) => {
  const bot = findBot(request.botId)
  if (!bot || bot.paused) {
    dropRequest(request)
    return
  }
  if (request.triggerId === null) {
    sendPrompt(ensureBotChat(bot), { text: request.prompt, images: [], request: promptRequestOf(request, null) })
    return
  }
  const trigger = bot.triggers.find((item) => item.id === request.triggerId)
  if (!trigger || !isTriggerLive(bot, trigger)) {
    dropRequest(request)
    return
  }
  const now = Date.now()
  const fired: TriggerRequest = { dueAt: request.receivedAt, at: now, occasion: { kind: 'event', request } }
  if (!mayStart(trigger.id, true)) {
    dropRequest(request)
    endRun(bot, trigger, fired, 'skipped', t`the last run was still going`)
    return
  }
  void startTriggerRun(bot.id, trigger.id, fired)
}

let taking = false

const takeRequests = async () => {
  if (taking || !useBots.getState().isLoaded) return
  taking = true
  try {
    for (const request of await ipc.botsRequestsTake()) handleRequest(request)
  } catch (error) {
    console.error('Could not read the GitHub requests', error)
  } finally {
    taking = false
  }
}

const posted = new Set<string>()

const postReplies = (thread: Thread) => {
  for (const due of repliesDue(thread.items, posted)) {
    posted.add(due.requestId)
    ipc.botsGithubReply(due.requestId, due.text).catch((error: unknown) => {
      const name = findBot(thread.bot?.botId ?? '')?.name ?? ''
      toast.error(t`Could not post ${name}’s reply on GitHub`, { description: errorText(error) })
    })
  }
}

const loadGithub = () =>
  ipc
    .botsGithubStatus()
    .then((github) => useBots.getState().setGithub(github))
    .catch((error: unknown) => console.error('Could not read the GitHub channel', error))

export const watchChannels = () => {
  void loadGithub()
  const stops: Array<() => void> = [
    useBots.subscribe((state, previous) => {
      if (state.isLoaded && !previous.isLoaded) void takeRequests()
    }),
    useWorkspace.subscribe((state, previous) => {
      if (state.threads === previous.threads) return
      for (const thread of state.threads) {
        if (!thread.bot) continue
        const before = previous.threads.find((candidate) => candidate.id === thread.id)
        if (before?.lastTurnEndedAt !== thread.lastTurnEndedAt) postReplies(thread)
      }
    })
  ]
  const listeners = [ipc.onBotRequests(() => void takeRequests()), ipc.onBotsGithubChanged(() => void loadGithub())]
  void takeRequests()
  return () => {
    for (const stop of stops) stop()
    for (const listener of listeners) void listener.then((unlisten) => unlisten())
  }
}

export const saveAccess = async (botId: string, draft: AccessDraft) => {
  try {
    const bot = await ipc.botsAccessSave(botId, draft)
    useBots.getState().setBots(useBots.getState().bots.map((item) => (item.id === bot.id ? bot : item)))
    return bot
  } catch (error) {
    toast.error(t`Could not save who can ask`, { description: errorText(error) })
    return null
  }
}

export const checkGithubNow = () =>
  ipc.botsGithubCheckNow().catch((error: unknown) => console.error('Could not check GitHub', error))

// When each of the bot's schedule triggers fires next, by trigger id; a trigger that is off or paused has none.
export const useNextRuns = (bot: Bot) => {
  const key = JSON.stringify(
    bot.triggers.flatMap((trigger) =>
      trigger.when.type === 'schedule' && isTriggerLive(bot, trigger) ? [[trigger.id, trigger.when.repeat]] : []
    )
  )
  const now = useNow(PREVIEW_REFRESH_MS)

  const [next, setNext] = useState<Record<string, number>>({})

  useEffect(() => {
    let cancelled = false
    const live = JSON.parse(key) as Array<[string, Repeat]>
    void Promise.all(
      live.map(async ([id, repeat]) => {
        const [at] = await ipc.schedulePreview(repeat, 1).catch(() => [])
        return [id, at] as const
      })
    ).then((pairs) => {
      if (cancelled) return
      const found: Record<string, number> = {}
      for (const [id, at] of pairs) if (at !== undefined) found[id] = at
      setNext(found)
    })
    return () => {
      cancelled = true
    }
  }, [key, now])

  return next
}
