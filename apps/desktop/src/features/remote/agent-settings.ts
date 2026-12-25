import type {
  AgentSettingsView,
  FallbackStep,
  HelperRole,
  HelperView,
  SettingChange,
  SnoozePresetView
} from '@mood-code/protocol'
import {
  AGENT_CREDITS_OPTIONS,
  AUTO_SETTLE_DAYS,
  MERGE_WITH_OPTIONS,
  SUB_THREADS_MAX,
  SUB_THREAD_DEPTH,
  WORKTREE_INACTIVE_DAYS,
  WORKTREE_SETTLED_DAYS,
  WORKTREE_SETTLED_OPTIONS
} from '@/features/settings/constants'
import { MAX_FALLBACK_ENTRIES } from '@/features/settings/fallback-chain'
import {
  addableFallbacks,
  commitWriterPatch,
  reviewerAccounts,
  reviewerPatch,
  titleWriterPatch,
  writerAccounts
} from '@/features/settings/helper-accounts'
import { sortPresets } from '@/features/settings/snooze-presets'
import type { Settings, SettingsField } from '@/features/settings/types'
import { commitInstanceOf, parseSnoozePreset } from '@/features/settings/utils'
import { MAX_SNOOZE_MINUTES, MAX_SNOOZE_PRESETS } from '@/features/workspace/constants'
import type { SnoozePreset } from '@/features/workspace/types'
import { snoozePresetId } from '@/features/workspace/utils'
import type { ProviderInstance } from '@/lib/ipc'

type NumberField = { [K in SettingsField]: Settings[K] extends number ? K : never }[SettingsField]

// With PHONE_TOGGLES the whole list of what a phone may read or change. A path, a command, a prompt text, a token or an
// environment variable never goes in here.
export const PHONE_NUMBERS = {
  autoSettleDays: AUTO_SETTLE_DAYS,
  worktreeInactiveDays: WORKTREE_INACTIVE_DAYS,
  worktreeSettledDays: WORKTREE_SETTLED_DAYS,
  subThreadsMax: SUB_THREADS_MAX,
  subThreadDepth: SUB_THREAD_DEPTH
} as const satisfies Partial<Record<NumberField, { min: number; max: number }>>

export const PHONE_PICKS = {
  mergeWith: MERGE_WITH_OPTIONS,
  worktreeWhenSettled: WORKTREE_SETTLED_OPTIONS,
  agentCredits: AGENT_CREDITS_OPTIONS
} as const satisfies Partial<Record<SettingsField, ReadonlyArray<{ id: string }>>>

const NUMBER_KEYS = Object.keys(PHONE_NUMBERS).filter((key): key is keyof typeof PHONE_NUMBERS => key in PHONE_NUMBERS)
const PICK_KEYS = Object.keys(PHONE_PICKS).filter((key): key is keyof typeof PHONE_PICKS => key in PHONE_PICKS)

export type AgentChange = Extract<
  SettingChange,
  { setting: 'number' | 'pick' | 'fallbackChain' | 'snoozePresets' | 'helper' }
>

export type AgentPatch = { ok: true; patch: Partial<Settings> } | { ok: false; message: string; code?: 'invalidState' }

export type SettingsContext = {
  settings: Settings
  instances: ReadonlyArray<ProviderInstance>
  // Every model id the account's own list has, hidden and custom ones included.
  modelIdsOf: (instance: ProviderInstance) => ReadonlyArray<string>
  now: Date
}

const refused = (message: string): AgentPatch => ({ ok: false, message })

const helperViews = (settings: Settings, instances: ReadonlyArray<ProviderInstance>): Array<HelperView> => {
  const writers = writerAccounts(instances).map((instance) => instance.id)
  const helper = (role: HelperRole, providerId: string | null, model: string, choices: Array<string>): HelperView => ({
    role,
    providerId,
    model: providerId === null || model === '' ? null : model,
    choices
  })
  const { titleAgent, titleInstance, titleModel, commitAgent, commitInstance, commitModel } = settings
  const writerOf = (agent: typeof titleAgent, instanceId: string) =>
    agent === 'default' ? null : (commitInstanceOf(agent, instanceId, instances)?.id ?? null)
  const reviewers = reviewerAccounts(instances).map((instance) => instance.id)
  return [
    helper('threadTitles', writerOf(titleAgent, titleInstance), titleModel, writers),
    helper('commitMessages', writerOf(commitAgent, commitInstance), commitModel, writers),
    helper('jobReviews', settings.jobReviewer || null, settings.jobReviewerModel, reviewers)
  ]
}

const presetView = (preset: SnoozePreset): SnoozePresetView =>
  preset.kind === 'after'
    ? { type: 'after', minutes: preset.minutes }
    : { type: 'at', day: preset.day, time: preset.time }

const presetViews = ({ snoozePresets }: Settings) => snoozePresets.map(presetView)

const stepViews = ({ fallbackChain }: Settings): Array<FallbackStep> =>
  fallbackChain.map((entry) => ({ providerId: entry.instanceId, model: entry.model }))

export const agentSettingsView = (
  settings: Settings,
  instances: ReadonlyArray<ProviderInstance>
): AgentSettingsView => ({
  numbers: NUMBER_KEYS.map((key) => ({ key, value: settings[key], ...PHONE_NUMBERS[key] })),
  picks: PICK_KEYS.map((key) => ({ key, value: settings[key], options: PHONE_PICKS[key].map((option) => option.id) })),
  fallback: {
    steps: stepViews(settings),
    addable: addableFallbacks(settings.fallbackChain, instances).map((instance) => instance.id),
    max: MAX_FALLBACK_ENTRIES
  },
  snooze: {
    presets: presetViews(settings),
    max: MAX_SNOOZE_PRESETS,
    maxMinutes: MAX_SNOOZE_MINUTES
  },
  helpers: helperViews(settings, instances)
})

const numberPatch = (key: string, value: unknown): AgentPatch => {
  const field = NUMBER_KEYS.find((candidate) => candidate === key)
  if (!field) return refused('That number cannot be changed from a phone.')
  const { min, max } = PHONE_NUMBERS[field]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    return refused(`Pick a whole number from ${min} to ${max}.`)
  }
  return { ok: true, patch: { [field]: value } }
}

const pickPatch = (key: string, value: unknown): AgentPatch => {
  const field = PICK_KEYS.find((candidate) => candidate === key)
  if (!field) return refused('That choice cannot be changed from a phone.')
  if (!PHONE_PICKS[field].some((option) => option.id === value)) return refused('That is not one of the choices.')
  return { ok: true, patch: { [field]: value } }
}

const CHANGED: AgentPatch = {
  ok: false,
  code: 'invalidState',
  message: 'This list was changed in the meantime. Look at it again, then repeat your change.'
}

// A client from before `seen` leaves it out, and its list wins as before.
const isStale = <T>(seen: ReadonlyArray<T> | undefined, stored: ReadonlyArray<T>, idOf: (item: T) => string) =>
  seen !== undefined && JSON.stringify(seen.map(idOf)) !== JSON.stringify(stored.map(idOf))

const stepId = ({ providerId, model }: FallbackStep) => JSON.stringify([providerId, model])
const presetId = (preset: SnoozePresetView) =>
  preset.type === 'after' ? `after:${preset.minutes}` : `at:${preset.day}:${preset.time}`

const NO_MODEL = 'That model is not in the account’s list.'

const fallbackPatch = (steps: ReadonlyArray<FallbackStep>, context: SettingsContext): AgentPatch => {
  const { settings, instances, modelIdsOf } = context
  if (steps.length > MAX_FALLBACK_ENTRIES) return refused(`A chain has at most ${MAX_FALLBACK_ENTRIES} accounts.`)
  if (new Set(steps.map((step) => step.providerId)).size < steps.length) {
    return refused('An account can be in the chain once.')
  }
  for (const { providerId, model } of steps) {
    const before = settings.fallbackChain.find((entry) => entry.instanceId === providerId)
    const instance = instances.find((candidate) => candidate.id === providerId)
    // One that was turned off or removed stays where it is until the user takes it out.
    if (!before && !instance?.enabled) return refused('That account is not on this computer.')
    if (model === null || model === before?.model) continue
    if (!instance || !modelIdsOf(instance).includes(model)) return refused(NO_MODEL)
  }
  const fallbackChain = steps.map((step) => ({ instanceId: step.providerId, model: step.model }))
  return { ok: true, patch: { fallbackChain } }
}

const snoozePatch = (views: ReadonlyArray<SnoozePresetView>, now: Date): AgentPatch => {
  if (views.length === 0) return refused('Keep at least one snooze option.')
  if (views.length > MAX_SNOOZE_PRESETS) return refused(`There can be at most ${MAX_SNOOZE_PRESETS} snooze options.`)
  const presets = views.flatMap(({ type, ...view }) => parseSnoozePreset({ ...view, kind: type }) ?? [])
  if (presets.length < views.length) return refused('A snooze option has a time that is not valid.')
  if (new Set(presets.map(snoozePresetId)).size < presets.length) return refused('Two snooze options are the same.')
  return { ok: true, patch: { snoozePresets: sortPresets(presets, now) } }
}

const HELPERS = {
  threadTitles: {
    accounts: writerAccounts,
    patch: titleWriterPatch,
    withModel: (titleModel: string): Partial<Settings> => ({ titleModel })
  },
  commitMessages: {
    accounts: writerAccounts,
    patch: commitWriterPatch,
    withModel: (commitModel: string): Partial<Settings> => ({ commitModel })
  },
  jobReviews: {
    accounts: reviewerAccounts,
    patch: reviewerPatch,
    withModel: (jobReviewerModel: string): Partial<Settings> => ({ jobReviewerModel })
  }
}

const helperPatch = (change: Extract<AgentChange, { setting: 'helper' }>, context: SettingsContext): AgentPatch => {
  const { role, providerId, model } = change
  if (!Object.hasOwn(HELPERS, role)) return refused('Unknown helper.')
  const { accounts, patch, withModel } = HELPERS[role]
  if (providerId === null) {
    return model === null ? { ok: true, patch: patch(undefined) } : refused('Pick an account for that model.')
  }
  const instance = accounts(context.instances).find((candidate) => candidate.id === providerId)
  if (!instance) return refused('That account cannot do this.')
  const before = helperViews(context.settings, context.instances).find((helper) => helper.role === role)
  const isKept = before?.providerId === providerId && before.model === model
  if (model !== null && !isKept && !context.modelIdsOf(instance).includes(model)) return refused(NO_MODEL)
  return { ok: true, patch: { ...patch(instance), ...(model !== null && withModel(model)) } }
}

export const agentPatch = (change: AgentChange, context: SettingsContext): AgentPatch => {
  switch (change.setting) {
    case 'number':
      return numberPatch(change.key, change.value)
    case 'pick':
      return pickPatch(change.key, change.value)
    case 'fallbackChain':
      if (isStale(change.seen, stepViews(context.settings), stepId)) return CHANGED
      return fallbackPatch(change.steps, context)
    case 'snoozePresets':
      if (isStale(change.seen, presetViews(context.settings), presetId)) return CHANGED
      return snoozePatch(change.presets, context.now)
    case 'helper':
      return helperPatch(change, context)
  }
}

export const accountsOf = (change: SettingChange): Array<string> => {
  if (change.setting === 'fallbackChain') return change.steps.map((step) => step.providerId)
  return change.setting === 'helper' && change.providerId !== null ? [change.providerId] : []
}
