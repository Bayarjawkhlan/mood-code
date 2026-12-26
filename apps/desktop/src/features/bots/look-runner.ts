import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useProviders } from '@/features/models/store'
import { lastError } from '@/features/schedules/runs'
import { deleteThread, isRunning, sendPrompt, stopTurn } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { UserItem } from '@/features/workspace/types'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { Bot } from '@/lib/ipc'
import { addBotThread } from './chat-threads'
import { LOOK_LIMIT_MS, LOOK_PULSE_MS } from './constants'
import { isLookDue, isUnchanged, isUsageHigh, lookPrompt, stateKey } from './look'
import { useBots } from './store'
import type { Look } from './types'

const store = () => useBots.getState()

const findBot = (botId: string) => store().bots.find((bot) => bot.id === botId)

const findThread = (id: string | null) => useWorkspace.getState().threads.find((thread) => thread.id === id)

const looksOf = (botId: string) => store().looks[botId] ?? []

const isUsageHighFor = (bot: Bot) =>
  isUsageHigh(useProviders.getState().usage[bot.instanceId]?.windows ?? [], Date.now())

const addLook = (bot: Bot, patch: Partial<Look>) => {
  const now = Date.now()
  const look: Look = {
    id: newId(),
    at: now,
    endedAt: null,
    status: 'running',
    why: null,
    key: '',
    threadId: null,
    costUsd: null,
    tokens: null,
    ...patch
  }
  store().addLook(bot.id, look)
  return look
}

const skip = (bot: Bot, why: Look['why'], key = '') =>
  addLook(bot, { status: 'skipped', why, key, endedAt: Date.now() })

// Ollama runs in Claude Code too. No other agent can leave the owner's own allow rules and MCP servers out, so a look
// there could change something without anyone being asked. Rust refuses it as well.
const mayOnlyRead = (bot: Bot) => {
  const kind = useProviders.getState().instances.find((instance) => instance.id === bot.instanceId)?.kind
  return kind === 'claude' || kind === 'ollama'
}

const languageName = () => new Intl.DisplayNames(['en'], { type: 'language' }).of(i18n.locale) ?? 'English'

// Only the last look keeps its thread; the others are a line on Home.
const dropOldThreads = (bot: Bot, keepId: string) => {
  const old = useWorkspace
    .getState()
    .threads.filter((thread) => thread.bot?.role === 'look' && thread.bot.botId === bot.id && thread.id !== keepId)
  for (const thread of old) deleteThread(thread.id)
}

const starting = new Set<string>()

const look = async (bot: Bot, isByHand: boolean) => {
  if (starting.has(bot.id) || looksOf(bot.id)[0]?.status === 'running') return
  starting.add(bot.id)
  try {
    if (!mayOnlyRead(bot)) {
      skip(bot, 'agent')
      return
    }
    if (isUsageHighFor(bot)) {
      skip(bot, 'usage')
      return
    }
    const state = await ipc.botsLookState(bot.id)
    const key = stateKey(state, bot.lookAround.focus, Date.now())
    if (!isByHand && isUnchanged(looksOf(bot.id), key)) {
      skip(bot, 'unchanged', key)
      return
    }
    const last = looksOf(bot.id).find((item) => item.status === 'done')
    const prompt = lookPrompt(bot, store().suggestions[bot.id] ?? [], last?.at ?? null, languageName())
    const threadId = addBotThread(bot, bot.name, { botId: bot.id, role: 'look' }, 'supervised')
    addLook(bot, { key, threadId })
    dropOldThreads(bot, threadId)
    sendPrompt(threadId, {
      text: prompt,
      images: [],
      request: {
        source: 'trigger',
        requestId: null,
        requester: null,
        asker: null,
        access: 'supervised',
        reference: null,
        url: null,
        text: null,
        trigger: 'Look around',
        reply: false
      }
    })
  } catch (error) {
    console.error('Could not look around', error)
    addLook(bot, { status: 'failed', endedAt: Date.now() })
  } finally {
    starting.delete(bot.id)
  }
}

// Gives why the bot cannot look now; null when it does.
export const startLook = (bot: Bot) => {
  const other = findBot(running[0]?.botId ?? [...starting][0] ?? '')
  if (other) {
    const name = other.name
    return t`${name} is looking around now. One bot looks at a time.`
  }
  if (isUsageHighFor(bot)) return t`Not now: over 85% of the usage window is used`
  void look(bot, true)
  return null
}

export const lookNow = (botId: string) => {
  const bot = findBot(botId)
  const problem = bot ? startLook(bot) : null
  if (problem !== null) toast.info(problem)
}

type Running = { botId: string; look: Look }

const runningLooks = (): Array<Running> =>
  Object.entries(store().looks).flatMap(([botId, looks]) =>
    looks.flatMap((item) => (item.status === 'running' ? [{ botId, look: item }] : []))
  )

let running: Array<Running> = []

const checkEnds = () => {
  for (const { botId, look: item } of running) {
    const thread = findThread(item.threadId)
    if (!thread) {
      store().updateLook(botId, item.id, { status: 'stopped', endedAt: Date.now() })
      continue
    }
    const prompts = thread.items.filter((candidate): candidate is UserItem => candidate.kind === 'user')
    if (isRunning(thread) || prompts.length === 0) continue
    const turns = prompts.flatMap((prompt) => prompt.turn ?? [])
    const costs = turns.flatMap((turn) => turn.costUsd ?? [])
    const status = thread.lastTurnStatus ?? 'failed'
    store().updateLook(botId, item.id, {
      status,
      endedAt: Date.now(),
      costUsd: costs.length === 0 ? null : costs.reduce((sum, cost) => sum + cost, 0),
      tokens: turns.reduce((sum, turn) => sum + (turn.tokens ?? 0), 0) || null
    })
    if (status === 'failed') console.error('A look around failed', lastError(thread))
  }
}

const stopLook = ({ botId, look: item }: Running, why: Look['why']) => {
  store().updateLook(botId, item.id, { why })
  if (item.threadId !== null) stopTurn(item.threadId)
}

export const stopLooking = (botId: string) => {
  const found = running.find((entry) => entry.botId === botId)
  if (found) stopLook(found, null)
}

const pulse = () => {
  const now = Date.now()
  for (const entry of running) {
    const bot = findBot(entry.botId)
    if (bot && isUsageHighFor(bot)) stopLook(entry, 'usage')
    else if (now - entry.look.at > LOOK_LIMIT_MS) stopLook(entry, 'time')
  }
  // One at a time, so several bots do not all spend at once.
  if (running.length > 0 || starting.size > 0) return
  const due = store().bots.find((bot) => isLookDue(bot, looksOf(bot.id)[0] ?? null, now))
  if (due) void look(due, false)
}

export const startLooking = () => {
  running = runningLooks()
  const stops = [
    useBots.subscribe((state, previous) => {
      if (state.looks !== previous.looks) running = runningLooks()
    }),
    useWorkspace.subscribe((state, previous) => {
      if (state.threads !== previous.threads && running.length > 0) queueMicrotask(checkEnds)
    }),
    useProviders.subscribe((state, previous) => {
      if (state.usage !== previous.usage && running.length > 0) queueMicrotask(pulse)
    })
  ]
  const timer = setInterval(pulse, LOOK_PULSE_MS)
  return () => {
    clearInterval(timer)
    for (const stop of stops) stop()
  }
}
