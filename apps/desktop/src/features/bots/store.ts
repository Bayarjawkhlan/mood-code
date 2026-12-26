import { create } from 'zustand'
import type { Bot, ChannelStatus, ConnectionService, GithubRequest, ServiceStatus } from '@/lib/ipc'
import { trimmed } from './board'
import { LOOKS_KEPT, TRIGGER_RUNS_LIMIT } from './constants'
import { remembered } from './suggestions'
import type {
  BoardItem,
  BotDialogState,
  BotSection,
  FileDraft,
  Look,
  Suggestion,
  TriggerForm,
  TriggerRun,
  TriggerSelection
} from './types'

export const PERSISTED_BOTS_KEYS = [
  'runs',
  'waiting',
  'items',
  'suggestions',
  'looks',
  'suggestionsSeenAt',
  'fileDrafts',
  'triggerDrafts'
] as const

export type ByBot<T> = Record<string, Record<string, T>>

type BotsStore = {
  bots: Array<Bot>
  isLoaded: boolean
  sections: Record<string, BotSection>
  dialog: BotDialogState | null
  // The template last shown in the gallery, so coming back from the form lands on it.
  templateId: string | null
  // Newest first, by trigger id. Persisted in state.json beside the threads the runs point at, like the seven below.
  runs: Record<string, Array<TriggerRun>>
  // Requests without a trigger that wait for their turn, the oldest first.
  waiting: Array<GithubRequest>
  // Every bot's items in one list, in the owner's order.
  items: Array<BoardItem>
  // Newest first, by bot id.
  suggestions: Record<string, Array<Suggestion>>
  looks: Record<string, Array<Look>>
  // When the owner last saw a bot's suggestions.
  suggestionsSeenAt: Record<string, number>
  // Unsaved edits, by bot id and then by file name or by `triggerKey`.
  fileDrafts: ByBot<FileDraft>
  triggerDrafts: ByBot<Partial<TriggerForm>>
  // By bot id; not persisted.
  openTriggers: Record<string, TriggerSelection>
  // The chat open on a bot's page; the home chat when missing.
  openChats: Record<string, string>
  // The file open in Soul, memory and skills; SOUL.md when missing.
  openFiles: Record<string, string>
  // The GitHub channel's state by bot id, from Rust's poller.
  github: Record<string, ChannelStatus>
  // Linear's and Slack's, which all bots share.
  services: Partial<Record<ConnectionService, ServiceStatus>>
  setBots: (bots: Array<Bot>) => void
  setSection: (botId: string, section: BotSection) => void
  setDialog: (dialog: BotDialogState | null) => void
  setTemplateId: (templateId: string | null) => void
  addRun: (run: TriggerRun) => void
  updateRun: (triggerId: string, runId: string, patch: Partial<Omit<TriggerRun, 'id'>>) => void
  dropRuns: (triggerId: string) => void
  addWaiting: (request: GithubRequest) => void
  dropWaiting: (requestId: string) => void
  openTrigger: (botId: string, selection: TriggerSelection) => void
  openChat: (botId: string, threadId: string) => void
  openFile: (botId: string, name: string) => void
  setFileDraft: (botId: string, name: string, draft: FileDraft | null) => void
  setTriggerDraft: (botId: string, key: string, draft: Partial<TriggerForm> | null) => void
  setGithub: (github: Record<string, ChannelStatus>) => void
  setServices: (services: Partial<Record<ConnectionService, ServiceStatus>>) => void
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

const withDraft = <T>(all: ByBot<T>, botId: string, key: string, draft: T | null): ByBot<T> => {
  const { [key]: _gone, ...rest } = all[botId] ?? {}
  const mine = draft === null ? rest : { ...rest, [key]: draft }
  return Object.keys(mine).length === 0 ? without(all, botId) : { ...all, [botId]: mine }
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
  fileDrafts: {},
  triggerDrafts: {},
  openTriggers: {},
  openChats: {},
  openFiles: {},
  github: {},
  services: {},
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
  openFile: (botId, name) => set((state) => ({ openFiles: { ...state.openFiles, [botId]: name } })),
  setFileDraft: (botId, name, draft) =>
    set((state) => ({ fileDrafts: withDraft(state.fileDrafts, botId, name, draft) })),
  setTriggerDraft: (botId, key, draft) =>
    set((state) => ({ triggerDrafts: withDraft(state.triggerDrafts, botId, key, draft) })),
  setGithub: (github) => set({ github }),
  setServices: (services) => set({ services }),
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
      fileDrafts: without(state.fileDrafts, botId),
      triggerDrafts: without(state.triggerDrafts, botId),
      openFiles: without(state.openFiles, botId),
      openTriggers: without(state.openTriggers, botId),
      openChats: without(state.openChats, botId),
      sections: without(state.sections, botId)
    }))
}))

export const botsSnapshot = () => {
  const { runs, waiting, items, suggestions, looks, suggestionsSeenAt, fileDrafts, triggerDrafts } = useBots.getState()
  return { runs, waiting, items, suggestions, looks, suggestionsSeenAt, fileDrafts, triggerDrafts }
}

const isOver = ({ status }: Pick<TriggerRun, 'status'>) => status !== 'running' && status !== 'queued'

// A run that waits or works is never cut off, however long the history is.
const limited = (runs: Array<TriggerRun>) =>
  runs.length <= TRIGGER_RUNS_LIMIT ? runs : runs.filter((run, index) => index < TRIGGER_RUNS_LIMIT || !isOver(run))
