import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useProviders } from '@/features/models/store'
import { childrenOf, isBusy } from '@/features/orchestration/views'
import { startedLastHour } from '@/features/schedules/engine'
import { isRunAsking } from '@/features/threads/asking'
import { isRunning, sendPrompt } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Prompt, PromptRequest, Thread, UserItem } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { Access, AgentKind, Bot, ChannelRequest, ConnectionService, GithubRequest } from '@/lib/ipc'
import { isFromOutside, isLimited, lowerAccess, readsRefusal } from './caps'
import { chatForRequest } from './chat-threads'
import { aboutOf, newestChatAbout } from './chats'
import { DIRECT_PER_HOUR, STUCK_MS } from './constants'
import { useBots } from './store'
import { promptRequestOf } from './views'
import { tellSent } from './work-notices'

// What people ask a bot for without a trigger waits here, so that many mentions do not start as many agents at once.

const store = () => useBots.getState()

const threadsNow = () => useWorkspace.getState().threads

const findBot = (botId: string) => store().bots.find((bot) => bot.id === botId)

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Open = { id: string; botId: string; reply: boolean; source?: ConnectionService }

const PLACES = { github: 'GitHub', linear: 'Linear', slack: 'Slack' }

type Answered = { threadId?: string | null; note?: string | null }

// `text` null says that nothing comes. `threadId` is where the owner reads what became of it.
export const closeRequest = (
  request: Open | null,
  text: string | null,
  { threadId = null, note = null }: Answered = {}
) => {
  if (!request?.reply) return
  const { id, source } = request
  const place = PLACES[source ?? 'github']
  const posting =
    source === undefined
      ? ipc.botsGithubReply(id, text, note)
      : ipc.botsServiceReply(id, text, note).then((sent) => {
          if (threadId !== null && text !== null) tellSent(threadId, PLACES[source], sent)
        })
  posting.catch((error: unknown) => {
    if (text === null) {
      console.error(`Could not close the request from ${place}`, error)
      return
    }
    const name = findBot(request.botId)?.name ?? ''
    toast.error(t`Could not post ${name}’s reply on ${place}`, { description: errorText(error) })
  })
}

// A prompt keeps where it came from as one of all bot sources.
const serviceOf = ({ source }: PromptRequest) => (source === 'linear' || source === 'slack' ? source : undefined)

const kindInfo = (kind: AgentKind | undefined) => useProviders.getState().kinds.find((info) => info.kind === kind)

const kindOf = (bot: Bot) =>
  kindInfo(useProviders.getState().instances.find((instance) => instance.id === bot.instanceId)?.kind)

// The agent that keeps the bot from working for other people, or null.
export const refusingAgent = (bot: Bot) => readsRefusal(bot, kindOf(bot))

// Posted on GitHub, so in English like the bot's other notes there.
const CANNOT_ANSWER =
  'I cannot answer you yet: the agent I run on can read any file on my owner’s Mac. My owner has to allow that first.'

export const refuseReads = (request: ChannelRequest) => closeRequest(request, CANNOT_ANSWER)

type Caller = Pick<PromptRequest, 'asker' | 'requester' | 'access' | 'source' | 'personId'>

// What a request may use now: it may have waited since it was let in. Null when only people on Who can ask may ask for
// it and this one no longer is. A comment from the owner's account may be an agent's, so it stays Supervised.
const accessNow = (
  bot: Pick<Bot, 'askers' | 'people' | 'accessOthersMax'>,
  { asker, requester, access, source, personId }: Caller,
  isAsking: boolean
): Access | null => {
  if (personId !== undefined) {
    if (asker === 'owner') return lowerAccess(access, bot.accessOthersMax)
    const person = bot.people.find((known) => known.service === source && known.id === personId)
    return person ? lowerAccess(access, lowerAccess(person.maxAccess, bot.accessOthersMax)) : null
  }
  if (asker === 'ownEvent') return access
  if (asker === 'owner') return lowerAccess(access, isAsking ? 'supervised' : bot.accessOthersMax)
  const listed = bot.askers.find(
    ({ login, channels }) => login.toLowerCase() === requester?.toLowerCase() && channels.includes('github')
  )
  if (listed) return lowerAccess(access, lowerAccess(listed.maxAccess, bot.accessOthersMax))
  return isAsking ? null : lowerAccess(access, bot.accessOthersMax)
}

export const requestAccessNow = (bot: Bot, request: ChannelRequest) =>
  accessNow(
    bot,
    { ...request, source: request.source ?? 'github' },
    request.source === undefined && request.event === 'mentioned' && request.test !== 'sample'
  )

// Runs before every turn. Turns that go on with something keep going when the asker was removed, at the lowest access.
export const promptNow = (thread: Thread, prompt: Prompt): Prompt | null => {
  const { request } = prompt
  if (!thread.bot || !request || !isFromOutside(prompt)) return prompt
  const bot = findBot(thread.bot.botId)
  const isMention = request.source === 'github' && request.requester !== null
  const access = bot ? accessNow(bot, request, isMention) : 'supervised'
  if (access === null && request.requestId !== null && thread.bot.role === 'chat') {
    const { requestId: id, reply } = request
    closeRequest({ id, botId: thread.bot.botId, reply, source: serviceOf(request) }, null)
    return null
  }
  // The chat may be from before the bot changed its agent. Any other turn is refused by Rust, where its thread shows it.
  const isAnswer = request.requestId !== null && request.runId === undefined && thread.bot.role === 'chat'
  if (isAnswer && isLimited(prompt) && readsRefusal(bot, kindInfo(thread.agent)) !== null) {
    closeRequest({ id: request.requestId ?? '', botId: thread.bot.botId, reply: request.reply }, CANNOT_ANSWER)
    return null
  }
  return { ...prompt, by: undefined, request: { ...request, access: access ?? 'supervised' } }
}

const isDirect = (prompt: Pick<UserItem, 'request'> | undefined) => prompt?.request?.source === 'github'

const promptsOf = (thread: Thread) => thread.items.filter((item): item is UserItem => item.kind === 'user')

const directChats = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads.filter(
    (thread) =>
      thread.bot?.role === 'chat' &&
      thread.bot.botId === botId &&
      (thread.queue.some(isDirect) || isDirect(promptsOf(thread).at(-1)))
  )

// One that waits long for an answer costs nothing, and must not hold everyone else up until the owner is back.
const isAtWork = (threads: ReadonlyArray<Thread>, thread: Thread, now: number) =>
  (isRunning(thread) || childrenOf(threads, thread.id).some(isBusy)) &&
  !(isRunAsking(threads, thread.id) && now - (thread.turnStartedAt ?? thread.lastTurnEndedAt ?? now) > STUCK_MS)

const startsOf = (threads: ReadonlyArray<Thread>, botId: string) =>
  threads
    .filter((thread) => thread.bot?.role === 'chat' && thread.bot.botId === botId)
    .flatMap(promptsOf)
    .flatMap((prompt) => (isDirect(prompt) && prompt.request?.requestId != null ? [prompt.sentAt ?? 0] : []))

const start = (bot: Bot, request: GithubRequest) => {
  const access = requestAccessNow(bot, request)
  if (access === null || !bot.github.enabled) {
    closeRequest(request, null)
    return
  }
  if (refusingAgent(bot) !== null) {
    refuseReads(request)
    return
  }
  sendPrompt(chatForRequest(bot, request), {
    text: request.prompt,
    images: [],
    request: { ...promptRequestOf(request, null), access }
  })
}

const isChatBusy = (bot: Bot, request: GithubRequest) => {
  const chat = newestChatAbout(threadsNow(), bot.id, aboutOf(request))
  return chat !== null && isRunning(chat)
}

export const startWaiting = (now = Date.now()) => {
  for (const request of store().waiting) {
    const bot = findBot(request.botId)
    if (!bot) {
      store().dropWaiting(request.id)
      closeRequest(request, null)
      continue
    }
    if (bot.paused || isChatBusy(bot, request)) continue
    const threads = threadsNow()
    if (directChats(threads, bot.id).filter((thread) => isAtWork(threads, thread, now)).length >= bot.github.atOnce)
      continue
    if (startedLastHour(startsOf(threads, bot.id), now) >= DIRECT_PER_HOUR) continue
    store().dropWaiting(request.id)
    start(bot, request)
  }
}

// One note per person and place, however often they ask while they wait.
const tellWaiting = (request: GithubRequest) => {
  const { waiting } = store()
  const isTold = waiting.some(
    (other) =>
      other.id !== request.id &&
      other.botId === request.botId &&
      other.requester === request.requester &&
      aboutOf(other) === aboutOf(request)
  )
  if (isTold || !request.reply || !waiting.some((other) => other.id === request.id)) return
  ipc
    .botsGithubQueued(request.id)
    .catch((error: unknown) => console.error('Could not say that the request waits', error))
}

export const addWaiting = (request: GithubRequest) => {
  store().addWaiting(request)
  startWaiting()
  tellWaiting(request)
}

// The runs of a trigger that is gone. What they still had to answer ends without one.
export const dropTriggerRuns = (triggerId: string) => {
  for (const run of store().runs[triggerId] ?? []) closeRequest(run.request, null)
  store().dropRuns(triggerId)
}
