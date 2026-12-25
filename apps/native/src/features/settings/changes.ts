import type { FallbackStep, ServerSettingsView, SettingChange, SnoozePresetView } from '@mood-code/protocol'

const put = <T extends { key: string; value: unknown }>(list: readonly T[], key: string, value: T['value']): T[] =>
  list.map((item) => (item.key === key ? { ...item, value } : item))

// How the settings look once the desktop has taken the change. It sorts snooze options itself, so those are awaited.
export function withChange(settings: ServerSettingsView, change: SettingChange): ServerSettingsView {
  const { agents } = settings
  switch (change.setting) {
    case 'access':
      return { ...settings, access: change.access }
    case 'defaultModel':
      return { ...settings, defaultModel: change.pick }
    case 'toggle':
      return { ...settings, toggles: put(settings.toggles, change.key, change.value) }
    case 'number':
      return agents
        ? { ...settings, agents: { ...agents, numbers: put(agents.numbers, change.key, change.value) } }
        : settings
    case 'pick':
      return agents
        ? { ...settings, agents: { ...agents, picks: put(agents.picks, change.key, change.value) } }
        : settings
    case 'fallbackChain':
      return agents
        ? { ...settings, agents: { ...agents, fallback: { ...agents.fallback, steps: change.steps } } }
        : settings
    case 'helper': {
      if (!agents) return settings
      const { role, providerId, model } = change
      const helpers = agents.helpers.map((helper) => (helper.role === role ? { ...helper, providerId, model } : helper))
      return { ...settings, agents: { ...agents, helpers } }
    }
    case 'snoozePresets':
      return settings
  }
}

export type Risk = 'removesWorktrees' | 'removesSooner' | 'removesInactive' | 'removesMerged' | 'agentsApprove'

const TOGGLE_RISKS: Record<string, Risk> = {
  coordinatorsApprove: 'agentsApprove',
  worktreeDeleteInactive: 'removesInactive',
  worktreeDeleteMerged: 'removesMerged'
}

const numberOf = ({ agents }: ServerSettingsView, key: string) =>
  agents?.numbers.find((number) => number.key === key)?.value
const isOn = ({ toggles }: ServerSettingsView, key: string) =>
  toggles.some((toggle) => toggle.key === key && toggle.value)
const removesSettled = ({ agents }: ServerSettingsView) =>
  agents?.picks.some(({ key, value }) => key === 'worktreeWhenSettled' && value === 'remove') === true

// What deletes folders or gives an answer in the user's place is said and asked before it is sent.
export function riskOf(settings: ServerSettingsView, change: SettingChange): Risk | null {
  switch (change.setting) {
    case 'toggle':
      return change.value ? (TOGGLE_RISKS[change.key] ?? null) : null
    case 'pick':
      return change.key === 'worktreeWhenSettled' && change.value === 'remove' ? 'removesWorktrees' : null
    case 'number': {
      const isSooner = change.value < (numberOf(settings, change.key) ?? 0)
      const deletes =
        change.key === 'worktreeSettledDays'
          ? removesSettled(settings)
          : change.key === 'worktreeInactiveDays' && isOn(settings, 'worktreeDeleteInactive')
      return isSooner && deletes ? 'removesSooner' : null
    }
    default:
      return null
  }
}

export function moveStep(steps: readonly FallbackStep[], index: number, by: -1 | 1): FallbackStep[] {
  const next = steps.slice()
  const [moved] = next.splice(index, 1)
  if (!moved || index + by < 0 || index + by > next.length) return steps.slice()
  next.splice(index + by, 0, moved)
  return next
}

export const SNOOZE_UNITS = { minutes: 1, hours: 60, days: 24 * 60 } as const

export type SnoozeUnit = keyof typeof SNOOZE_UNITS

export function splitMinutes(minutes: number): { amount: number; unit: SnoozeUnit } {
  const unit = minutes % SNOOZE_UNITS.days === 0 ? 'days' : minutes % SNOOZE_UNITS.hours === 0 ? 'hours' : 'minutes'
  return { amount: minutes / SNOOZE_UNITS[unit], unit }
}

const presetId = (preset: SnoozePresetView) =>
  preset.type === 'after' ? `after ${preset.minutes}` : `${preset.day} ${preset.time}`

type SnoozeProblem = 'empty' | 'tooLong' | 'twice'

export function presetProblem(
  preset: SnoozePresetView,
  others: readonly SnoozePresetView[],
  maxMinutes: number
): SnoozeProblem | null {
  if (preset.type === 'after') {
    if (!Number.isInteger(preset.minutes) || preset.minutes < 1) return 'empty'
    if (preset.minutes > maxMinutes) return 'tooLong'
  }
  return others.some((other) => presetId(other) === presetId(preset)) ? 'twice' : null
}
