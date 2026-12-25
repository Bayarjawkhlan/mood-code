import {
  CAPABILITY_COMPOSER,
  CAPABILITY_INBOX,
  CAPABILITY_SCHEDULES,
  CAPABILITY_THREAD_CHOICE,
  type Event
} from '@mood-code/protocol'
import type { ProtocolClient } from '@mood-code/protocol/client'

import { noticeThreadChange } from '@/stores/alerts'
import { setChoice, setChoiceOptions, setQueue, setSuggestions } from '@/stores/composer'
import { useConnection } from '@/stores/connection'
import { setInbox } from '@/stores/inbox'
import { setSchedules } from '@/stores/schedules'
import { setServerSettings } from '@/stores/server-settings'
import { patchThread, removeThread, setThreads, upsertThread, useThreads } from '@/stores/threads'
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

type TerminalListener = { output: (data: string) => void; exited: (code: number | null) => void }

const PAGE = 50
const watched = new Map<string, number>()
const detailRefreshes = new Map<string, ReturnType<typeof setTimeout>>()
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

function handleEvent(event: Event) {
  assertShape(isRecord(event) && typeof event.type === 'string', 'event')
  switch (event.type) {
    case 'threadCreated':
    case 'threadUpdated':
      assertShape(isRecord(event.thread) && typeof event.thread.id === 'string', event.type)
      noticeThreadChange(useThreads.getState().threads[event.thread.id], event.thread, watched.has(event.thread.id))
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
    case 'turnEnded':
      patchThread(event.threadId, { turnStartedAt: null })
      return
    case 'desktopStatus':
      useConnection.setState((state) =>
        state.hello ? { hello: { ...state.hello, desktopReady: event.ready } } : state
      )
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
      setSchedules(event.schedules)
      return
    case 'serverSettingsChanged':
      assertShape(
        isRecord(event.settings) && Array.isArray(event.settings.accounts) && Array.isArray(event.settings.toggles),
        event.type
      )
      setServerSettings(event.settings)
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
  const [projects, threads, snooze] = await Promise.allSettled([
    client.request({ type: 'listProjects' }),
    client.request({ type: 'listThreads' }),
    client.request({ type: 'getSnoozeOptions' })
  ])
  if (client !== active) return
  if (projects.status === 'fulfilled' && Array.isArray(projects.value.projects))
    useThreads.setState({ projects: projects.value.projects })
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
  const { schedules } = await client.request({ type: 'listSchedules' })
  if (client === active) setSchedules(schedules)
}

export async function refreshSchedules() {
  if (active) await loadSchedules(active)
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

async function loadDetail(threadId: string) {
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

export function listenTerminal(terminalId: string, listener: TerminalListener) {
  const set = terminalListeners.get(terminalId) ?? new Set()
  set.add(listener)
  terminalListeners.set(terminalId, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) terminalListeners.delete(terminalId)
  }
}
