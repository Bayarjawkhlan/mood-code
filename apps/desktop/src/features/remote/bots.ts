import type { BotHomeView, CommandOf, Event, Outcome } from '@mood-code/protocol'
import { emptyBotChat, ensureBotChat } from '@/features/bots/chat-threads'
import { faceOf } from '@/features/bots/faces'
import { findItem, handToBot, itemColumn, patchItem } from '@/features/bots/items'
import { startLook } from '@/features/bots/look-runner'
import { orderedBots, rowState } from '@/features/bots/rail'
import { applyBotChange, pictureFrom } from '@/features/bots/setup'
import { useBots } from '@/features/bots/store'
import { newCount } from '@/features/bots/suggestions'
import {
  applyTriggerApproval,
  applyTriggerEnabled,
  nextRunsOf,
  removeTrigger,
  setBotUnread,
  settleSuggestion
} from '@/features/bots/utils'
import { useProviders } from '@/features/models/store'
import { useRail } from '@/features/sidebar/store'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import type { Bot, Face } from '@/lib/ipc'
import {
  mayHandOver,
  pictureId,
  proposalFingerprint,
  proposalText,
  toBotHome,
  toBotView,
  withFingerprints,
  withNextRuns
} from './bot-views'
import type { BotFacts } from './bot-views'
import { BOT_HOME_CHECK_MS } from './constants'
import { errorText, failure, ok } from './lookup'

type BotCommand = CommandOf<
  | 'listBots'
  | 'getBotHome'
  | 'getBotPicture'
  | 'openBotChat'
  | 'setBotPaused'
  | 'setBotMuted'
  | 'markBotUnread'
  | 'startBotSuggestion'
  | 'dismissBotSuggestion'
  | 'lookAroundNow'
  | 'answerBotTrigger'
  | 'setBotTriggerEnabled'
  | 'setBotItemDone'
  | 'handOverBotItem'
>

const facts = (): BotFacts => {
  const { items, suggestions, suggestionsSeenAt, looks, runs, github } = useBots.getState()
  return {
    threads: useWorkspace.getState().threads,
    approvals: useApprovals.getState().byThread,
    questions: useQuestions.getState().byThread,
    instances: useProviders.getState().instances,
    items,
    suggestions,
    suggestionsSeenAt,
    looks,
    runs,
    github
  }
}

const botViews = () => {
  const { botsBy, botsByHand } = useRail.getState()
  const known = facts()
  return orderedBots(useBots.getState().bots, botsBy, botsByHand, (bot) => rowState(bot, known.threads).at).map((bot) =>
    toBotView(bot, known)
  )
}

const findBot = (botId: string) => useBots.getState().bots.find((bot) => bot.id === botId)

const noBot = (botId: string) => failure('notFound', `No bot ${botId}`)

// Every version of a home that phones were given, by bot id: two phones can hold different ones. A bot goes out of the
// list when its phones are told to ask again.
const shownHomes = new Map<string, Set<string>>()

const homeVersion = (home: BotHomeView, bot: Bot) =>
  JSON.stringify([
    home,
    bot.triggers.flatMap((trigger) => (trigger.proposal === null ? [] : [proposalText(bot, trigger)]))
  ])

const getHome = async (bot: Bot): Promise<Outcome> => {
  const next = await nextRunsOf(bot)
  const current = findBot(bot.id)
  if (!current) return noBot(bot.id)
  const { suggestions, suggestionsSeenAt, markSuggestionsSeen } = useBots.getState()
  if (newCount(suggestions[bot.id] ?? [], suggestionsSeenAt[bot.id] ?? 0) > 0) markSuggestionsSeen(bot.id)
  const home = toBotHome(current, facts(), Date.now())
  shownHomes.set(bot.id, new Set([...(shownHomes.get(bot.id) ?? []), homeVersion(home, current)]))
  return ok({ type: 'getBotHome', home: await withFingerprints(withNextRuns(home, next), current) })
}

type Thumbnail = { id: string; mediaType: string; dataBase64: string }

const thumbnails = new Map<string, Thumbnail>()

const partsOf = (dataUrl: string) => {
  const match = /^data:([\w/+.-]+);base64,(.+)$/s.exec(dataUrl)
  return match?.[1] && match[2] ? { mediaType: match[1], dataBase64: match[2] } : null
}

const thumbnailOf = async (bot: Bot, face: Extract<Face, { type: 'picture' }>) => {
  const id = pictureId(face)
  const known = thumbnails.get(bot.id)
  if (known?.id === id) return known
  const saved = partsOf(face.dataUrl)
  if (!saved) return null
  const bytes = Uint8Array.from(atob(saved.dataBase64), (char) => char.charCodeAt(0))
  const small = partsOf(await pictureFrom(new Blob([bytes], { type: saved.mediaType })))
  if (!small) return null
  const made = { id, ...small }
  thumbnails.set(bot.id, made)
  return made
}

const getPicture = async (bot: Bot): Promise<Outcome> => {
  const face = faceOf(bot)
  if (face.type === 'drawn') return failure('invalidState', 'This bot has a drawn face.')
  const picture = await thumbnailOf(bot, face)
  if (!picture) return failure('internal', 'The picture could not be read.')
  const { id, mediaType, dataBase64 } = picture
  return ok({ type: 'getBotPicture', pictureId: id, mediaType, dataBase64 })
}

const openSuggestion = (botId: string, suggestionId: string) => {
  const found = useBots.getState().suggestions[botId]?.find((suggestion) => suggestion.id === suggestionId)
  return found?.state === 'open' ? found : undefined
}

// A phone whose answer was lost asks again. It gets the same chat until somebody writes in it.
const startedBefore = (botId: string, suggestionId: string) => {
  const found = useBots.getState().suggestions[botId]?.find((suggestion) => suggestion.id === suggestionId)
  if (found?.state !== 'started' || found.chatId === undefined) return null
  const chat = useWorkspace.getState().threads.find((thread) => thread.id === found.chatId)
  const isUnused = chat?.archivedAt === null && chat.items.length + chat.queue.length === 0
  return isUnused ? { threadId: chat.id, text: found.ask } : null
}

const answerTrigger = async (
  bot: Bot,
  { triggerId, approve, fingerprint }: CommandOf<'answerBotTrigger'>
): Promise<Outcome> => {
  const trigger = bot.triggers.find((candidate) => candidate.id === triggerId)
  if (!trigger) return failure('notFound', 'That trigger no longer exists.')
  if (!trigger.proposal) return failure('invalidState', 'That trigger does not wait for an answer.')
  if (approve) {
    if (fingerprint !== (await proposalFingerprint(bot, trigger))) {
      return failure('invalidState', 'That trigger changed since you read it. Read it again, then answer.')
    }
    await applyTriggerApproval(bot.id, triggerId, trigger)
  } else await removeTrigger(bot.id, triggerId)
  return ok({ type: 'answerBotTrigger' })
}

const enableTrigger = async (bot: Bot, command: CommandOf<'setBotTriggerEnabled'>): Promise<Outcome> => {
  const trigger = bot.triggers.find((candidate) => candidate.id === command.triggerId)
  if (!trigger) return failure('notFound', 'That trigger no longer exists.')
  if (trigger.proposal) return failure('invalidState', 'Someone else asked for that trigger. Approve it first.')
  if (trigger.enabled !== command.enabled) await applyTriggerEnabled(bot.id, trigger.id, command.enabled)
  return ok({ type: 'setBotTriggerEnabled' })
}

const handOver = (bot: Bot, itemId: string): Outcome => {
  const item = findItem(bot.id, itemId)
  if (!item) return failure('notFound', 'That item is no longer on the board.')
  if (!mayHandOver(item, itemColumn(useWorkspace.getState().threads, item))) {
    return failure('invalidState', item.state === 'done' ? 'That item is closed.' : 'That item is being worked on.')
  }
  return ok({ type: 'handOverBotItem', threadId: handToBot(bot, item) })
}

const runBotCommand = async (command: Exclude<BotCommand, { type: 'listBots' }>, bot: Bot): Promise<Outcome> => {
  switch (command.type) {
    case 'getBotHome':
      return getHome(bot)
    case 'getBotPicture':
      return getPicture(bot)
    case 'openBotChat':
      return ok({ type: 'openBotChat', threadId: command.kind === 'home' ? ensureBotChat(bot) : emptyBotChat(bot) })
    case 'setBotPaused':
      if (bot.paused !== command.paused) await ipc.botsSetPaused(bot.id, command.paused)
      return ok({ type: 'setBotPaused' })
    case 'setBotMuted':
      if ((bot.notify === 'none') !== command.muted) {
        await applyBotChange(bot.id, { notify: command.muted ? 'none' : 'all' })
      }
      return ok({ type: 'setBotMuted' })
    case 'markBotUnread':
      setBotUnread(bot, command.unread)
      return ok({ type: 'markBotUnread' })
    case 'startBotSuggestion': {
      const before = startedBefore(bot.id, command.suggestionId)
      if (before) return ok({ type: 'startBotSuggestion', ...before })
      const suggestion = openSuggestion(bot.id, command.suggestionId)
      if (!suggestion) return failure('notFound', 'That suggestion is no longer open.')
      const threadId = emptyBotChat(bot)
      settleSuggestion(bot.id, suggestion.id, 'started', threadId)
      return ok({ type: 'startBotSuggestion', threadId, text: suggestion.ask })
    }
    case 'dismissBotSuggestion':
      if (!openSuggestion(bot.id, command.suggestionId)) {
        return failure('notFound', 'That suggestion is no longer open.')
      }
      settleSuggestion(bot.id, command.suggestionId, 'dismissed')
      return ok({ type: 'dismissBotSuggestion' })
    case 'lookAroundNow': {
      const problem = startLook(bot)
      return problem === null ? ok({ type: 'lookAroundNow' }) : failure('invalidState', problem)
    }
    case 'answerBotTrigger':
      return answerTrigger(bot, command)
    case 'setBotTriggerEnabled':
      return enableTrigger(bot, command)
    case 'setBotItemDone': {
      const item = findItem(bot.id, command.itemId)
      if (!item) return failure('notFound', 'That item is no longer on the board.')
      if ((item.state === 'done') !== command.done) {
        patchItem(bot.id, item.id, { state: command.done ? 'done' : 'planned' })
      }
      return ok({ type: 'setBotItemDone' })
    }
    case 'handOverBotItem':
      return handOver(bot, command.itemId)
  }
}

export const handleBotCommand = async (command: BotCommand): Promise<Outcome> => {
  if (command.type === 'listBots') return ok({ type: 'listBots', bots: botViews() })
  const bot = findBot(command.botId)
  if (!bot) return noBot(command.botId)
  try {
    return await runBotCommand(command, bot)
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
}

let publishedBots: string | null = null
let listInput: ReadonlyArray<unknown> = []
let homesCheckedAt = 0
let isHomeCheckLate = false

// What the list is made of. Streaming in a thread that is no bot's leaves all of it alone.
const listInputNow = () => {
  const { bots, items, suggestions, suggestionsSeenAt } = useBots.getState()
  const { botsBy, botsByHand } = useRail.getState()
  return [
    bots,
    items,
    suggestions,
    suggestionsSeenAt,
    botsBy,
    botsByHand,
    useApprovals.getState().byThread,
    useQuestions.getState().byThread,
    useProviders.getState().instances,
    ...useWorkspace.getState().threads.filter((thread) => thread.bot !== undefined)
  ]
}

const listEvents = (): Array<Event> => {
  const input = listInputNow()
  if (input.length === listInput.length && input.every((part, index) => part === listInput[index])) return []
  listInput = input
  const bots = botViews()
  const json = JSON.stringify(bots)
  if (json === publishedBots) return []
  publishedBots = json
  return [{ type: 'botsChanged', bots }]
}

const homeEvents = (now: number): Array<Event> => {
  isHomeCheckLate = shownHomes.size > 0 && now - homesCheckedAt < BOT_HOME_CHECK_MS
  if (shownHomes.size === 0 || isHomeCheckLate) return []
  homesCheckedAt = now
  const known = facts()
  return [...shownHomes].flatMap(([botId, shown]): Array<Event> => {
    const bot = findBot(botId)
    if (bot) {
      const current = homeVersion(toBotHome(bot, known, now), bot)
      if ([...shown].every((version) => version === current)) return []
    }
    shownHomes.delete(botId)
    return [{ type: 'botHomeChanged', botId }]
  })
}

export const botEvents = (now: number) => [...listEvents(), ...homeEvents(now)]

// The stores may not change again after a check that was put off, so the publisher has to come back for it.
export const owesHomeCheck = () => isHomeCheckLate

export const startBotEvents = () => {
  listInput = listInputNow()
  publishedBots = JSON.stringify(botViews())
}

export const stopBotEvents = () => {
  publishedBots = null
  listInput = []
  shownHomes.clear()
  homesCheckedAt = 0
  isHomeCheckLate = false
}

export const onBotStores = (markDirty: () => void) => [useBots.subscribe(markDirty), useRail.subscribe(markDirty)]
