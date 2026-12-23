import { create } from 'zustand'
import type { RunStatus } from '@/features/schedules/types'
import type { Bot, ChannelRequest, ChannelStatus } from '@/lib/ipc'
import { isRecord, numberOr, oneOf, parseList, stringOr } from '@/lib/parse'
import { parseItem, trimmed } from './board'
import { LOOKS_KEPT, TRIGGER_RUNS_LIMIT } from './constants'
import { parseLook } from './look'
import { parseSuggestion, remembered } from './suggestions'
import type { BoardItem, BotDialogState, BotSection, Look, Suggestion, TriggerRun, TriggerSelection } from './types'

type BotsStore = {
  bots: Array<Bot>
  isLoaded: boolean
  sections: Record<string, BotSection>
  dialog: BotDialogState | null
  // The template last shown in the gallery, so coming back from the form lands on it.
  templateId: string | null
  // Newest first, by trigger id. Persisted in state.json beside the threads the runs point at, like the four below.
  runs: Record<string, Array<TriggerRun>>
  // Requests without a trigger that wait for their turn, the oldest first.
  waiting: Array<ChannelRequest>
  // Every bot's items in one list, in the owner's order.
  items: Array<BoardItem>
  // Newest first, by bot id.
  suggestions: Record<string, Array<Suggestion>>
  looks: Record<string, Array<Look>>
  // When the owner last saw a bot's suggestions.
  suggestionsSeenAt: Record<string, number>
  // By bot id; not persisted.
  openTriggers: Record<string, TriggerSelection>
  // The chat open on a bot's page; the home chat when missing.
  openChats: Record<string, string>
  // The GitHub channel's state by bot id, from Rust's poller.
  github: Record<string, ChannelStatus>
  setBots: (bots: Array<Bot>) => void
  setSection: (botId: string, section: BotSection) => void
  setDialog: (dialog: BotDialogState | null) => void
  setTemplateId: (templateId: string | null) => void
  addRun: (run: TriggerRun) => void
  updateRun: (triggerId: string, runId: string, patch: Partial<Omit<TriggerRun, 'id'>>) => void
  dropRuns: (triggerId: string) => void
  addWaiting: (request: ChannelRequest) => void
  dropWaiting: (requestId: string) => void
  openTrigger: (botId: string, selection: TriggerSelection) => void
  openChat: (botId: string, threadId: string) => void
  setGithub: (github: Record<string, ChannelStatus>) => void
  setItems: (update: (items: Array<BoardItem>) => Array<BoardItem>, botId: string) => void
  setSuggestions: (botId: string, update: (suggestions: Array<Suggestion>) => Array<Suggestion>) => void
  markSuggestionsSeen: (botId: string) => void
  addLook: (botId: string, look: Look) => void
  updateLook: (botId: string, lookId: string, patch: Partial<Omit<Look, 'id'>>) => void
  forget: (botId: string) => void
}

const without = <T>(record: Record<string, T>, key: string) => {
  const { [key]: _gone, ...rest } = record
  return rest
}

export const useBots = create<BotsStore>()((set) => ({
  bots: [],
  isLoaded: false,
  sections: {},
  dialog: null,
  templateId: null,
  runs: {},
  waiting: [],
  items: [],
  suggestions: {},
  looks: {},
  suggestionsSeenAt: {},
  openTriggers: {},
  openChats: {},
  github: {},
  setBots: (bots) => set({ bots, isLoaded: true }),
  setSection: (botId, section) => set((state) => ({ sections: { ...state.sections, [botId]: section } })),
  setDialog: (dialog) => set({ dialog }),
  setTemplateId: (templateId) => set({ templateId }),
  addRun: (run) =>
    set((state) => ({
      runs: { ...state.runs, [run.triggerId]: limited([run, ...(state.runs[run.triggerId] ?? [])]) }
    })),
  updateRun: (triggerId, runId, patch) =>
    set((state) => ({
      runs: {
        ...state.runs,
        [triggerId]: (state.runs[triggerId] ?? []).map((run) => (run.id === runId ? { ...run, ...patch } : run))
      }
    })),
  dropRuns: (triggerId) => set((state) => ({ runs: without(state.runs, triggerId) })),
  addWaiting: (request) => set((state) => ({ waiting: [...state.waiting, request] })),
  dropWaiting: (requestId) =>
    set((state) => ({ waiting: state.waiting.filter((request) => request.id !== requestId) })),
  openTrigger: (botId, selection) => set((state) => ({ openTriggers: { ...state.openTriggers, [botId]: selection } })),
  openChat: (botId, threadId) => set((state) => ({ openChats: { ...state.openChats, [botId]: threadId } })),
  setGithub: (github) => set({ github }),
  setItems: (update, botId) => set((state) => ({ items: trimmed(update(state.items), botId) })),
  setSuggestions: (botId, update) =>
    set((state) => ({
      suggestions: { ...state.suggestions, [botId]: remembered(update(state.suggestions[botId] ?? [])) }
    })),
  markSuggestionsSeen: (botId) =>
    set((state) => ({ suggestionsSeenAt: { ...state.suggestionsSeenAt, [botId]: Date.now() } })),
  addLook: (botId, look) =>
    set((state) => ({
      looks: { ...state.looks, [botId]: [look, ...(state.looks[botId] ?? [])].slice(0, LOOKS_KEPT) }
    })),
  updateLook: (botId, lookId, patch) =>
    set((state) => ({
      looks: {
        ...state.looks,
        [botId]: (state.looks[botId] ?? []).map((look) => (look.id === lookId ? { ...look, ...patch } : look))
      }
    })),
  forget: (botId) =>
    set((state) => ({
      items: state.items.filter((item) => item.botId !== botId),
      suggestions: without(state.suggestions, botId),
      looks: without(state.looks, botId),
      suggestionsSeenAt: without(state.suggestionsSeenAt, botId),
      openTriggers: without(state.openTriggers, botId),
      openChats: without(state.openChats, botId),
      sections: without(state.sections, botId)
    }))
}))

export const botsSnapshot = () => {
  const { runs, waiting, items, suggestions, looks, suggestionsSeenAt } = useBots.getState()
  return { runs, waiting, items, suggestions, looks, suggestionsSeenAt }
}

const RUN_STATUSES: ReadonlyArray<RunStatus> = ['queued', 'running', 'done', 'failed', 'timedOut', 'stopped', 'skipped']

const isOver = ({ status }: Pick<TriggerRun, 'status'>) => status !== 'running' && status !== 'queued'

// A run that waits or works is never cut off, however long the history is.
const limited = (runs: Array<TriggerRun>) =>
  runs.length <= TRIGGER_RUNS_LIMIT ? runs : runs.filter((run, index) => index < TRIGGER_RUNS_LIMIT || !isOver(run))

const isRequest = (raw: unknown): raw is ChannelRequest =>
  isRecord(raw) &&
  typeof raw.id === 'string' &&
  typeof raw.botId === 'string' &&
  typeof raw.repo === 'string' &&
  typeof raw.url === 'string' &&
  typeof raw.prompt === 'string' &&
  typeof raw.access === 'string' &&
  typeof raw.reply === 'boolean'

const parseRun = (raw: unknown, triggerId: string): TriggerRun | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.botId !== 'string') return null
  const startedAt = numberOr(raw.startedAt, Date.now())
  const saved = RUN_STATUSES.find((status) => status === raw.status) ?? 'failed'
  const request = isRequest(raw.request) ? raw.request : null
  const kind = oneOf(raw.kind, ['schedule', 'github', 'test'], 'schedule')
  // The event of a run that never ended is gone, so nothing can send it again.
  const isLost = kind === 'github' && request === null && (saved === 'queued' || saved === 'running')
  const status = isLost ? 'stopped' : saved
  return {
    id: raw.id,
    botId: raw.botId,
    triggerId,
    threadId: stringOr(raw.threadId, null),
    kind,
    dueAt: numberOr(raw.dueAt, startedAt),
    startedAt,
    endedAt: numberOr(raw.endedAt, isLost ? startedAt : null),
    status,
    late: raw.late === true,
    reason: stringOr(raw.reason, null),
    request,
    requestId: stringOr(raw.requestId, null),
    detail: stringOr(raw.detail, null),
    url: stringOr(raw.url, null),
    failedTries: numberOr(raw.failedTries, 0),
    retryAt: numberOr(raw.retryAt, null),
    isStuck: false,
    costUsd: numberOr(raw.costUsd, null),
    tokens: numberOr(raw.tokens, null)
  }
}

const parseByKey = <T>(raw: unknown, parse: (item: unknown, key: string) => T | null) =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).map(([key, list]) => [key, parseList(list, (item) => parse(item, key))])
  )

export const hydrateBots = (data: unknown) => {
  if (!isRecord(data)) return
  const seen = isRecord(data.suggestionsSeenAt) ? data.suggestionsSeenAt : {}
  useBots.setState({
    runs: parseByKey(data.runs, parseRun),
    waiting: parseList(data.waiting, (raw) => (isRequest(raw) ? raw : null)),
    items: parseList(data.items, parseItem),
    suggestions: parseByKey(data.suggestions, parseSuggestion),
    looks: parseByKey(data.looks, parseLook),
    suggestionsSeenAt: Object.fromEntries(
      Object.entries(seen).flatMap(([botId, at]) => (typeof at === 'number' ? [[botId, at]] : []))
    )
  })
}
