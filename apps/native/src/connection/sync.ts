import {
  type BotView,
  CAPABILITY_AUTOMATIONS,
  CAPABILITY_BOTS,
  CAPABILITY_COMPOSER,
  CAPABILITY_INBOX,
  CAPABILITY_JOBS,
  CAPABILITY_PROJECTS,
  CAPABILITY_SCHEDULES,
  CAPABILITY_THREAD_CHOICE,
  type Event,
  type JobCard,
  type ProjectView,
  type ThreadSummary
} from '@mood-code/protocol'
import { type ProtocolClient, RequestError } from '@mood-code/protocol/client'

import { noticeJobChange, noticeThreadChange, noticeTurnEnd } from '@/stores/alerts'
import { setBotHome, setBotHomeError, setBotPicture, setBots, useBots } from '@/stores/bots'
import { setChoice, setChoiceOptions, setQueue, setSuggestions } from '@/stores/composer'
import { useConnection } from '@/stores/connection'
import { setInbox } from '@/stores/inbox'
import {
  ALL_PROJECTS,
  addFinishedJobs,
  changeJobs,
  setJobBoard,
  setJobDetail,
  setJobDetailError,
  setJobGone,
  setJobsError,
  useJobs
} from '@/stores/jobs'
import { keepPicturesOf, setProjectPicture, useProjectPictures } from '@/stores/project-pictures'
import { setSchedules, useSchedules } from '@/stores/schedules'
import { setServerSettings } from '@/stores/server-settings'
import { patchThread, removeThread, setBotThreads, setThreads, upsertThread, useThreads } from '@/stores/threads'
import {
  appendItem,
  markFailed,
  markLoading,
  patchDetail,
  prependOlder,
  setDetail,
  setLoadingOlder,
  setTail,
  streamText,
  transcriptKey,
  updateItem,
  useTranscripts
} from '@/stores/transcripts'

export type SimulatorEvent = Extract<Event, { type: 'simulatorPicture' | 'simulatorUnchanged' | 'simulatorWatchEnded' }>
type TerminalListener = { output: (data: string) => void; exited: (code: number | null) => void }

const PAGE = 50
const FINISHED_PAGE = 50
// The desktop itself takes up to 60 s for what has to ask git first.
const GIT_TIMEOUT_MS = 65_000
const watched = new Map<string, number>()
const shownHomes = new Map<string, number>()
const homeAsks = new Map<string, number>()
const shownJobs = new Map<string, number>()
const jobAsks = new Map<string, number>()
let boardAsk = 0
const pictureAsks = new Set<string>()
const projectPictureAsks = new Set<string>()
const detailRefreshes = new Map<string, ReturnType<typeof setTimeout>>()
const simulatorListeners = new Set<(event: SimulatorEvent) => void>()
const terminalListeners = new Map<string, Set<TerminalListener>>()
let active: ProtocolClient | null = null
let unsubscribe: (() => void) | null = null
let onRevoked: ((reason: string | null) => void) | null = null

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function assertShape(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Error(`malformed ${what}`)
}

// A bot's page shows what its threads ask and finish, as the thread's own screen does.
function isOnScreen(thread: ThreadSummary) {
  return watched.has(thread.id) || (thread.bot !== undefined && shownHomes.has(thread.bot.botId))
}

function handleEvent(event: Event) {
  assertShape(isRecord(event) && typeof event.type === 'string', 'event')
  switch (event.type) {
    case 'threadCreated':
    case 'threadUpdated':
      assertShape(isRecord(event.thread) && typeof event.thread.id === 'string', event.type)
      noticeThreadChange(useThreads.getState().threads[event.thread.id], event.thread, isOnScreen(event.thread))
      upsertThread(event.thread)
      return
    case 'threadRemoved':
      removeThread(event.threadId)
      return
    case 'chatItemAppended':
      assertShape(isRecord(event.item) && typeof event.item.id === 'string', event.type)
      appendItem(transcriptKey(event.threadId, event.subThreadId), event.item)
      if (!event.subThreadId && event.item.kind === 'subThread') refreshDetailSoon(event.threadId)
      return
    case 'chatItemUpdated':
      assertShape(isRecord(event.item) && typeof event.item.id === 'string', event.type)
      updateItem(transcriptKey(event.threadId, event.subThreadId), event.item)
      if (!event.subThreadId && event.item.kind === 'subThread') refreshDetailSoon(event.threadId)
      return
    case 'chatItemStreaming':
      assertShape(typeof event.append === 'string' && typeof event.itemId === 'string', event.type)
      streamText(transcriptKey(event.threadId, event.subThreadId), event.itemId, event.append)
      return
    case 'transcriptReset':
      void loadTail(event.threadId, event.subThreadId ?? null)
      return
    case 'permissionRequested':
      assertShape(isRecord(event.approval) && typeof event.approval.requestId === 'string', event.type)
      patchDetail(event.threadId, (detail) => ({
        ...detail,
        approvals: [...detail.approvals.filter((a) => a.requestId !== event.approval.requestId), event.approval]
      }))
      return
    case 'permissionResolved':
      patchDetail(event.threadId, (detail) => ({
        ...detail,
        approvals: detail.approvals.filter((approval) => approval.requestId !== event.requestId)
      }))
      return
    case 'questionRequested':
      assertShape(isRecord(event.question) && typeof event.question.requestId === 'string', event.type)
      patchDetail(event.threadId, (detail) => ({
        ...detail,
        questions: [...detail.questions.filter((q) => q.requestId !== event.question.requestId), event.question]
      }))
      return
    case 'questionResolved':
      patchDetail(event.threadId, (detail) => ({
        ...detail,
        questions: detail.questions.filter((question) => question.requestId !== event.requestId)
      }))
      return
    case 'turnEnded': {
      const thread = useThreads.getState().threads[event.threadId]
      noticeTurnEnd(thread, event.status, thread !== undefined && isOnScreen(thread))
      patchThread(event.threadId, { turnStartedAt: null })
      return
    }
    case 'desktopStatus':
      useConnection.setState((state) =>
        state.hello ? { hello: { ...state.hello, desktopReady: event.ready } } : state
      )
      // The page that was asked may have reloaded, and then it no longer knows which homes this phone shows.
      if (event.ready) {
        void refreshBots()
        void refreshJobs()
        void refreshSchedules().catch(() => undefined)
      }
      return
    case 'error':
      return
    case 'terminalOutput':
      assertShape(typeof event.data === 'string', event.type)
      for (const listener of terminalListeners.get(event.terminalId) ?? []) listener.output(event.data)
      return
    case 'terminalExited':
      for (const listener of terminalListeners.get(event.terminalId) ?? []) listener.exited(event.code)
      return
    case 'deviceRevoked':
      onRevoked?.(event.reason ?? null)
      return
    case 'inboxChanged':
      assertShape(isRecord(event.inbox) && Array.isArray(event.inbox.needsYou), event.type)
      setInbox(event.inbox)
      return
    case 'schedulesChanged':
      assertShape(Array.isArray(event.schedules), event.type)
      setSchedules(event.schedules, event.allPaused ?? false)
      return
    case 'projectsChanged':
      assertShape(Array.isArray(event.projects), event.type)
      takeProjects(event.projects)
      return
    case 'botsChanged':
      assertShape(Array.isArray(event.bots), event.type)
      takeBots(event.bots)
      return
    case 'botHomeChanged':
      if (shownHomes.has(event.botId)) void loadBotHome(event.botId)
      return
    case 'jobsChanged':
      assertShape(Array.isArray(event.cards) && Array.isArray(event.removed), event.type)
      takeJobs(event.cards)
      changeJobs(event.cards, event.removed, event.state)
      return
    case 'jobChanged':
      if (shownJobs.has(event.jobId)) void loadJob(event.jobId)
      return
    case 'serverSettingsChanged':
      assertShape(
        isRecord(event.settings) && Array.isArray(event.settings.accounts) && Array.isArray(event.settings.toggles),
        event.type
      )
      setServerSettings(event.settings)
      return
    case 'simulatorPicture':
      assertShape(typeof event.picture === 'string' && event.width > 0 && event.height > 0, event.type)
      for (const listener of simulatorListeners) listener(event)
      return
    case 'simulatorUnchanged':
    case 'simulatorWatchEnded':
      for (const listener of simulatorListeners) listener(event)
      return
    case 'queueChanged':
      assertShape(Array.isArray(event.queue), event.type)
      setQueue(event.threadId, event.queue)
      return
    case 'threadChoiceChanged':
      assertShape(isRecord(event.choice), event.type)
      setChoice(event.threadId, event.choice)
      return
    case 'suggestedPromptsChanged':
      assertShape(Array.isArray(event.prompts), event.type)
      setSuggestions(event.threadId, event.prompts)
      return
    default:
      // Unknown events from a newer desktop are ignored, as the protocol requires.
      return
  }
}

async function loadInitial(client: ProtocolClient) {
  const [projects, threads, snooze, botThreads] = await Promise.allSettled([
    client.request({ type: 'listProjects' }),
    client.request({ type: 'listThreads' }),
    client.request({ type: 'getSnoozeOptions' }),
    supports(CAPABILITY_BOTS) ? client.request({ type: 'listBotThreads' }) : null
  ])
  if (client !== active) return
  if (botThreads.status === 'fulfilled' && botThreads.value) setBotThreads(botThreads.value.threads)
  if (projects.status === 'fulfilled' && Array.isArray(projects.value.projects)) takeProjects(projects.value.projects)
  if (threads.status === 'fulfilled' && Array.isArray(threads.value.threads)) setThreads(threads.value.threads)
  else if (threads.status === 'rejected') useThreads.setState({ error: String(threads.reason), loaded: true })
  if (snooze.status === 'fulfilled' && Array.isArray(snooze.value.options))
    useThreads.setState({ snoozeOptions: snooze.value.options })
}

export async function refreshThreads() {
  if (active) await loadInitial(active)
}

function supports(capability: string) {
  return useConnection.getState().hello?.capabilities.includes(capability) ?? false
}

async function loadInbox(client: ProtocolClient) {
  if (!supports(CAPABILITY_INBOX)) return
  const { inbox } = await client.request({ type: 'getInbox' })
  if (client === active) setInbox(inbox)
}

async function loadSchedules(client: ProtocolClient) {
  if (!supports(CAPABILITY_SCHEDULES)) return
  const { schedules, allPaused } = await client.request({ type: 'listSchedules' })
  if (client === active) setSchedules(schedules, allPaused ?? false)
}

async function loadBotTriggers(client: ProtocolClient) {
  if (!supports(CAPABILITY_AUTOMATIONS)) return
  const { triggers } = await client.request({ type: 'listBotTriggers' })
  if (client === active) useSchedules.setState({ botTriggers: triggers })
}

export async function refreshSchedules() {
  if (active) await Promise.all([loadSchedules(active), loadBotTriggers(active)])
}

function takeProjects(projects: ProjectView[]) {
  useThreads.setState({ projects })
  keepPicturesOf(projects)
  if (!supports(CAPABILITY_PROJECTS)) return
  for (const { id, pictureId } of projects) {
    if (pictureId !== undefined && !useProjectPictures.getState()[pictureId]) void loadProjectPicture(id, pictureId)
  }
}

async function loadProjectPicture(projectId: string, wanted: string) {
  const client = active
  if (!client || projectPictureAsks.has(wanted)) return
  projectPictureAsks.add(wanted)
  try {
    const { pictureId, picture } = await client.request({ type: 'getProjectPicture', projectId })
    if (client === active && picture.mediaType.startsWith('image/'))
      setProjectPicture(pictureId, `data:${picture.mediaType};base64,${picture.dataBase64}`)
  } catch {
    // The project keeps its letters until the list comes again.
  } finally {
    projectPictureAsks.delete(wanted)
  }
}

// The list names each bot's picture; the picture itself is asked for once per id.
function takeBots(bots: BotView[]) {
  setBots(bots)
  for (const { id, face } of bots) {
    if (face.type !== 'picture' || useBots.getState().pictures[face.pictureId]) continue
    void loadPicture(id, face.pictureId)
  }
}

async function loadPicture(botId: string, wanted: string) {
  if (!active || pictureAsks.has(wanted)) return
  pictureAsks.add(wanted)
  try {
    const { pictureId, mediaType, dataBase64 } = await active.request({ type: 'getBotPicture', botId })
    if (mediaType.startsWith('image/')) setBotPicture(pictureId, `data:${mediaType};base64,${dataBase64}`)
  } catch {
    // The face keeps its placeholder until the list comes again.
  } finally {
    pictureAsks.delete(wanted)
  }
}

async function loadBots(client: ProtocolClient) {
  if (!supports(CAPABILITY_BOTS)) return
  const { bots } = await client.request({ type: 'listBots' })
  if (client === active) takeBots(bots)
}

async function refreshBots() {
  if (!active || !supports(CAPABILITY_BOTS)) return
  for (const botId of shownHomes.keys()) void loadBotHome(botId)
  await Promise.all([loadBots(active), loadInitial(active)]).catch(() => undefined)
}

// Two answers can be on their way at once, and only the one asked for last is sure to be current.
export async function loadBotHome(botId: string) {
  const client = active
  if (!client || !supports(CAPABILITY_BOTS)) return
  const ask = (homeAsks.get(botId) ?? 0) + 1
  homeAsks.set(botId, ask)
  const isLatest = () => client === active && homeAsks.get(botId) === ask
  try {
    const { home } = await client.request({ type: 'getBotHome', botId })
    if (isLatest()) setBotHome(home)
  } catch (error) {
    if (isLatest()) setBotHomeError(botId, error instanceof Error ? error.message : String(error))
  }
}

export function watchBotHome(botId: string) {
  shownHomes.set(botId, (shownHomes.get(botId) ?? 0) + 1)
  void loadBotHome(botId)
}

export function unwatchBotHome(botId: string) {
  const count = shownHomes.get(botId) ?? 0
  if (count > 1) shownHomes.set(botId, count - 1)
  else shownHomes.delete(botId)
}

function takeJobs(cards: readonly JobCard[]) {
  const known = useJobs.getState().cards
  for (const card of cards) noticeJobChange(known[card.id], card, shownJobs.has(card.id))
}

export async function loadJobBoard() {
  const client = active
  if (!client || !supports(CAPABILITY_JOBS)) return
  const ask = ++boardAsk
  try {
    const { state, cards, omitted } = await client.request({ type: 'getJobBoard' })
    if (client === active && ask === boardAsk) setJobBoard(state, cards, omitted)
  } catch (error) {
    if (client === active && ask === boardAsk) setJobsError(error instanceof Error ? error.message : String(error))
  }
}

export async function refreshJobs() {
  if (!active || !supports(CAPABILITY_JOBS)) return
  await Promise.all([loadJobBoard(), ...[...shownJobs.keys()].map(loadJob)])
}

let pagingFinished = false

export async function loadFinishedJobs(projectId: string | null) {
  const client = active
  const key = projectId ?? ALL_PROJECTS
  const { finished } = useJobs.getState()
  const pages = finished[key] ?? { read: 0, hasMore: finished[ALL_PROJECTS]?.hasMore ?? false }
  if (!client || pagingFinished || !pages.hasMore) return
  pagingFinished = true
  try {
    const { cards, hasMore } = await client.request({
      type: 'listFinishedJobs',
      offset: pages.read,
      limit: FINISHED_PAGE,
      ...(projectId !== null && { projectId })
    })
    if (client === active) addFinishedJobs(key, pages.read, cards, hasMore)
  } catch {
    // Scrolling to the end asks again.
  } finally {
    pagingFinished = false
  }
}

// As for a bot's page, only the answer asked for last is sure to be current.
export async function loadJob(jobId: string) {
  const client = active
  if (!client || !supports(CAPABILITY_JOBS)) return
  const ask = (jobAsks.get(jobId) ?? 0) + 1
  jobAsks.set(jobId, ask)
  const isLatest = () => client === active && jobAsks.get(jobId) === ask
  try {
    const { job } = await client.request({ type: 'getJob', jobId }, { timeoutMs: GIT_TIMEOUT_MS })
    if (isLatest()) setJobDetail(job)
  } catch (error) {
    if (!isLatest()) return
    if (error instanceof RequestError && error.code === 'notFound') setJobGone(jobId)
    else setJobDetailError(jobId, error instanceof Error ? error.message : String(error))
  }
}

export function watchJob(jobId: string) {
  shownJobs.set(jobId, (shownJobs.get(jobId) ?? 0) + 1)
  void loadJob(jobId)
}

export function unwatchJob(jobId: string) {
  const count = shownJobs.get(jobId) ?? 0
  if (count > 1) shownJobs.set(jobId, count - 1)
  else shownJobs.delete(jobId)
}

export async function refreshInbox() {
  if (active) await Promise.all([loadInitial(active), loadInbox(active)])
}

export function attachClient(
  client: ProtocolClient,
  handlers: { fault: () => void; revoked: (reason: string | null) => void }
) {
  const onFault = handlers.fault
  unsubscribe?.()
  active = client
  onRevoked = handlers.revoked
  setServerSettings(null)
  unsubscribe = client.onEvent((event) => {
    try {
      handleEvent(event)
    } catch {
      onFault()
    }
  })
  void loadInitial(client).catch(onFault)
  void loadInbox(client).catch(() => undefined)
  void loadSchedules(client).catch(() => undefined)
  void loadBots(client).catch(() => undefined)
  void refreshJobs()
  for (const botId of shownHomes.keys()) void loadBotHome(botId)
  for (const threadId of watched.keys()) void rewatch(client, threadId)
}

export function detachClient() {
  unsubscribe?.()
  unsubscribe = null
  active = null
}

async function rewatch(client: ProtocolClient, threadId: string) {
  try {
    await client.request({ type: 'watchThread', threadId })
  } catch {
    return
  }
  await Promise.all([loadDetail(threadId), loadTail(threadId, null), loadQueue(threadId), loadChoice(threadId)])
}

// A thread the desktop relays from another computer answers neither, so its parts of the composer stay hidden.
async function loadQueue(threadId: string) {
  if (!active || !supports(CAPABILITY_COMPOSER)) return
  try {
    setQueue(threadId, (await active.request({ type: 'listQueued', threadId })).queue)
  } catch {
    return
  }
}

async function loadChoice(threadId: string) {
  if (!active || !supports(CAPABILITY_THREAD_CHOICE)) return
  try {
    const { choice, providers, canChangeAccess } = await active.request({ type: 'getThreadChoice', threadId })
    setChoice(threadId, choice)
    setChoiceOptions(threadId, { providers, canChangeAccess })
  } catch {
    return
  }
}

export async function loadSuggestions(threadId: string) {
  if (!active || !supports(CAPABILITY_COMPOSER)) return
  try {
    setSuggestions(threadId, (await active.request({ type: 'getSuggestedPrompts', threadId })).prompts)
  } catch {
    return
  }
}

// Sub-thread start and end times live only in the detail; a batch of subagents shares one refresh.
function refreshDetailSoon(threadId: string) {
  if (!watched.has(threadId) || detailRefreshes.has(threadId)) return
  const timer = setTimeout(() => {
    detailRefreshes.delete(threadId)
    void loadDetail(threadId)
  }, 500)
  detailRefreshes.set(threadId, timer)
}

export async function loadDetail(threadId: string) {
  if (!active) return
  try {
    const result = await active.request({ type: 'getThread', threadId })
    upsertThread(result.thread)
    setDetail(threadId, {
      approvals: result.approvals,
      questions: result.questions ?? [],
      queued: result.queued,
      subThreads: result.subThreads
    })
  } catch {
    // The thread list and transcript still render; the detail fills in on the next reconnect.
  }
}

export async function loadTail(threadId: string, subThreadId: string | null) {
  const key = transcriptKey(threadId, subThreadId)
  if (!active) return
  markLoading(key)
  try {
    const result = await active.request({
      type: 'getTranscript',
      threadId,
      ...(subThreadId ? { subThreadId } : {}),
      limit: PAGE
    })
    setTail(key, result.items, result.hasMore, result.epoch)
  } catch (error) {
    markFailed(key, error instanceof Error ? error.message : String(error))
  }
}

export async function loadOlder(threadId: string, subThreadId: string | null) {
  const key = transcriptKey(threadId, subThreadId)
  const transcript = useTranscripts.getState().transcripts[key]
  const oldest = transcript?.items[0]
  if (!active || !transcript || !oldest || !transcript.hasMore || transcript.loadingOlder) return
  setLoadingOlder(key, true)
  try {
    const result = await active.request({
      type: 'getTranscript',
      threadId,
      ...(subThreadId ? { subThreadId } : {}),
      before: oldest.id,
      limit: PAGE
    })
    prependOlder(key, result.items, result.hasMore)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'staleCursor') void loadTail(threadId, subThreadId)
    else setLoadingOlder(key, false)
  }
}

export function watchThread(threadId: string) {
  const count = watched.get(threadId) ?? 0
  watched.set(threadId, count + 1)
  if (count > 0 || !active) return
  void rewatch(active, threadId)
}

export function unwatchThread(threadId: string) {
  const count = watched.get(threadId) ?? 0
  if (count > 1) {
    watched.set(threadId, count - 1)
    return
  }
  watched.delete(threadId)
  void active?.request({ type: 'unwatchThread', threadId }).catch(() => undefined)
}

export function listenSimulator(listener: (event: SimulatorEvent) => void) {
  simulatorListeners.add(listener)
  return () => {
    simulatorListeners.delete(listener)
  }
}

export function listenTerminal(terminalId: string, listener: TerminalListener) {
  const set = terminalListeners.get(terminalId) ?? new Set()
  set.add(listener)
  terminalListeners.set(terminalId, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) terminalListeners.delete(terminalId)
  }
}
