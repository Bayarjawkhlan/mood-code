import { create } from 'zustand'
import type { RunStatus } from '@/features/schedules/types'
import type { Bot, ChannelStatus } from '@/lib/ipc'
import { TRIGGER_RUNS_LIMIT } from './constants'
import type { BotDialogState, BotSection, TriggerRun, TriggerSelection } from './types'

type BotsStore = {
  bots: Array<Bot>
  isLoaded: boolean
  sections: Record<string, BotSection>
  dialog: BotDialogState | null
  // The template last shown in the gallery, so coming back from the form lands on it.
  templateId: string | null
  // Newest first, by trigger id. Persisted in state.json beside the threads the runs point at.
  runs: Record<string, Array<TriggerRun>>
  // By bot id; not persisted.
  openTriggers: Record<string, TriggerSelection>
  // The GitHub channel's state by bot id, from Rust's poller.
  github: Record<string, ChannelStatus>
  setBots: (bots: Array<Bot>) => void
  setSection: (botId: string, section: BotSection) => void
  setDialog: (dialog: BotDialogState | null) => void
  setTemplateId: (templateId: string | null) => void
  addRun: (run: TriggerRun) => void
  updateRun: (triggerId: string, runId: string, patch: Partial<Omit<TriggerRun, 'id'>>) => void
  dropRuns: (triggerId: string) => void
  openTrigger: (botId: string, selection: TriggerSelection) => void
  setGithub: (github: Record<string, ChannelStatus>) => void
}

export const useBots = create<BotsStore>()((set) => ({
  bots: [],
  isLoaded: false,
  sections: {},
  dialog: null,
  templateId: null,
  runs: {},
  openTriggers: {},
  github: {},
  setBots: (bots) => set({ bots, isLoaded: true }),
  setSection: (botId, section) => set((state) => ({ sections: { ...state.sections, [botId]: section } })),
  setDialog: (dialog) => set({ dialog }),
  setTemplateId: (templateId) => set({ templateId }),
  addRun: (run) =>
    set((state) => ({
      runs: { ...state.runs, [run.triggerId]: [run, ...(state.runs[run.triggerId] ?? [])].slice(0, TRIGGER_RUNS_LIMIT) }
    })),
  updateRun: (triggerId, runId, patch) =>
    set((state) => ({
      runs: {
        ...state.runs,
        [triggerId]: (state.runs[triggerId] ?? []).map((run) => (run.id === runId ? { ...run, ...patch } : run))
      }
    })),
  dropRuns: (triggerId) =>
    set((state) => {
      const { [triggerId]: _gone, ...rest } = state.runs
      return { runs: rest }
    }),
  openTrigger: (botId, selection) => set((state) => ({ openTriggers: { ...state.openTriggers, [botId]: selection } })),
  setGithub: (github) => set({ github })
}))

export const botsSnapshot = () => ({ runs: useBots.getState().runs })

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const RUN_STATUSES: ReadonlyArray<RunStatus> = ['running', 'done', 'failed', 'stopped', 'skipped']

const numberOr = <T>(value: unknown, fallback: T) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

// A run cannot outlive the app, so one saved as running ends as stopped.
const parseRun = (raw: unknown, triggerId: string): TriggerRun | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.botId !== 'string') return null
  const startedAt = numberOr(raw.startedAt, Date.now())
  const saved = RUN_STATUSES.find((status) => status === raw.status) ?? 'failed'
  return {
    id: raw.id,
    botId: raw.botId,
    triggerId,
    threadId: typeof raw.threadId === 'string' ? raw.threadId : null,
    dueAt: numberOr(raw.dueAt, startedAt),
    startedAt,
    endedAt: numberOr(raw.endedAt, saved === 'running' ? startedAt : null),
    status: saved === 'running' ? 'stopped' : saved,
    late: raw.late === true,
    reason: typeof raw.reason === 'string' ? raw.reason : null
  }
}

export const hydrateBots = (data: unknown) => {
  if (!isRecord(data) || !isRecord(data.runs)) return
  const runs: Record<string, Array<TriggerRun>> = {}
  for (const [triggerId, list] of Object.entries(data.runs)) {
    if (!Array.isArray(list)) continue
    runs[triggerId] = list
      .map((raw) => parseRun(raw, triggerId))
      .filter((run): run is TriggerRun => run !== null)
      .slice(0, TRIGGER_RUNS_LIMIT)
  }
  useBots.setState({ runs })
}
