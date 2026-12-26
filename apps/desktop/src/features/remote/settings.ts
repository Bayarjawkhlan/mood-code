import type {
  AccessLevel,
  AccountActionKind,
  AccountState,
  LimitWindowView,
  ProviderAccountView,
  ProviderLimitsView,
  ServerSettingsView,
  SettingChange,
  UsageRange,
  UsageView
} from '@mood-code/protocol'
import type { InstanceUsage } from '@/features/models/types'
import type { BooleanField, Settings } from '@/features/settings/types'
import { knownCost, processedTokens } from '@/features/usage/format'
import type {
  Access,
  AgentKind,
  ProviderInstance,
  ProviderInstanceStatus,
  UsageDashboard,
  UsageWindow
} from '@/lib/ipc'
import { agentPatch, agentSettingsView } from './agent-settings'
import type { SettingsContext } from './agent-settings'

// The only switches a phone may read or change. Anything not listed here stays on the desktop.
export const PHONE_TOGGLES = [
  'commitAskDefaultBranch',
  'commitEditFirst',
  'prDraft',
  'prUseTemplate',
  'prFillWithAgent',
  'prOpenInBrowser',
  'keepMainUpToDate',
  'worktreeFromRemote',
  'worktreeDeleteWithThread',
  'worktreeDeleteMerged',
  'worktreeDeleteInactive',
  'snoozeUntilLimitReset',
  'autoSettle',
  'autoSettleKeepUnread',
  'autoSettleKeepOpenPr',
  'settleMerged',
  'settleScheduleRuns',
  'suggestPrompts',
  'threadTitles',
  'keepAwake',
  'subThreadsOtherProviders',
  'subThreadsAutoClose',
  'coordinatorsApprove',
  'agentsUseSimulators',
  'resumeAfterLimit',
  'autoCheckUpdates'
] as const satisfies ReadonlyArray<BooleanField>

type PhoneToggle = (typeof PHONE_TOGGLES)[number]

const ACCESS_LEVELS = ['supervised', 'autoEdits', 'auto', 'full'] as const satisfies ReadonlyArray<Access & AccessLevel>

const MAX_MODEL_ID_LENGTH = 200
const MAX_EFFORT_LENGTH = 32
const MASK = '•••'

type SettingsInput = {
  settings: Settings
  // The connection new threads start on: `commitInstanceOf` of the default agent and instance.
  defaultInstance: ProviderInstance | undefined
  instances: ReadonlyArray<ProviderInstance>
  statuses: Readonly<Record<string, ProviderInstanceStatus>>
}

export type SettingsPatch =
  | { ok: true; patch: Partial<Settings>; appliesDefault: boolean }
  | { ok: false; message: string; code?: 'invalidState' }

// Keeps the first letter of the name and the top-level domain: enough to tell two accounts apart.
export const maskEmail = (email: string) => {
  const at = email.lastIndexOf('@')
  if (at <= 0) return MASK
  const domain = email.slice(at + 1)
  const dot = domain.lastIndexOf('.')
  const domainHead = domain.charAt(0)
  const tld = dot > 0 ? domain.slice(dot) : ''
  return `${email.charAt(0)}${MASK}@${domainHead}${MASK}${tld}`
}

const isPhoneToggle = (key: string): key is PhoneToggle => (PHONE_TOGGLES as ReadonlyArray<string>).includes(key)

const isAccessLevel = (value: unknown): value is AccessLevel =>
  typeof value === 'string' && (ACCESS_LEVELS as ReadonlyArray<string>).includes(value)

const accountState = (instance: ProviderInstance, status: ProviderInstanceStatus | undefined): AccountState => {
  if (!instance.enabled) return 'disabled'
  return status?.state ?? 'checking'
}

const toAccountView = (instance: ProviderInstance, status: ProviderInstanceStatus | undefined): ProviderAccountView => {
  const state = accountState(instance, status)
  const signedIn = state === 'authenticated'
  return {
    id: instance.id,
    name: instance.displayName,
    agent: instance.kind,
    state,
    email: signedIn && status?.email ? maskEmail(status.email) : null,
    plan: signedIn ? (status?.plan ?? null) : null,
    canSignIn: state === 'notSignedIn' && Boolean(status?.signInCommand),
    canSignOut: signedIn && Boolean(status?.signOutCommand)
  }
}

export const serverSettingsView = ({
  settings,
  defaultInstance: instance,
  instances,
  statuses
}: SettingsInput): ServerSettingsView => {
  return {
    access: settings.access,
    defaultModel: instance
      ? {
          providerId: instance.id,
          model: settings.defaultModel === '' ? null : settings.defaultModel,
          effort: settings.defaultModel === '' || settings.defaultEffort === '' ? null : settings.defaultEffort
        }
      : null,
    accounts: instances.map((candidate) => toAccountView(candidate, statuses[candidate.id])),
    toggles: PHONE_TOGGLES.map((key) => ({ key, value: settings[key] })),
    agents: agentSettingsView(settings, instances)
  }
}

const optionalText = (value: unknown, maxLength: number): value is string | null =>
  value === null || (typeof value === 'string' && value.trim() !== '' && value.length <= maxLength)

// Every phone-initiated change passes through here: an unknown setting, key or value is refused, never stored.
export const settingsPatch = (change: SettingChange, context: SettingsContext): SettingsPatch => {
  const { instances } = context
  switch (change.setting) {
    case 'access':
      return isAccessLevel(change.access)
        ? { ok: true, patch: { access: change.access }, appliesDefault: false }
        : { ok: false, message: 'Unknown access level.' }
    case 'defaultModel': {
      const { pick } = change
      if (pick === null || pick === undefined)
        return { ok: true, patch: { defaultInstance: '', defaultModel: '', defaultEffort: '' }, appliesDefault: true }
      const instance = instances.find((candidate) => candidate.id === pick.providerId && candidate.enabled)
      if (!instance) return { ok: false, message: 'That account is not on this computer.' }
      if (!optionalText(pick.model, MAX_MODEL_ID_LENGTH) || !optionalText(pick.effort, MAX_EFFORT_LENGTH))
        return { ok: false, message: 'That model is not valid.' }
      return {
        ok: true,
        patch: {
          defaultAgent: instance.kind,
          defaultInstance: instance.id,
          defaultModel: pick.model ?? '',
          defaultEffort: pick.model === null ? '' : (pick.effort ?? '')
        },
        appliesDefault: true
      }
    }
    case 'toggle':
      if (!isPhoneToggle(change.key)) return { ok: false, message: `${change.key} cannot be changed from a phone.` }
      if (typeof change.value !== 'boolean') return { ok: false, message: 'A switch takes true or false.' }
      return { ok: true, patch: { [change.key]: change.value }, appliesDefault: false }
    case 'number':
    case 'pick':
    case 'fallbackChain':
    case 'snoozePresets':
    case 'helper': {
      const result = agentPatch(change, context)
      return result.ok ? { ...result, appliesDefault: false } : result
    }
  }
  // The bridge parses commands first, but a desktop must not trust that alone.
  return { ok: false, message: 'Unknown setting.' }
}

export type AccountCommand =
  | { ok: true; instance: ProviderInstance; command: string }
  | { ok: false; code: 'notFound' | 'invalidState'; message: string }

export const accountCommand = (
  providerId: string,
  action: AccountActionKind,
  instances: ReadonlyArray<ProviderInstance>,
  statuses: Readonly<Record<string, ProviderInstanceStatus>>
): AccountCommand => {
  const instance = instances.find((candidate) => candidate.id === providerId)
  if (!instance) return { ok: false, code: 'notFound', message: `No account ${providerId}` }
  const status = statuses[instance.id]
  const command =
    action === 'signIn'
      ? status?.state === 'notSignedIn'
        ? status.signInCommand
        : null
      : status?.state === 'authenticated'
        ? status.signOutCommand
        : null
  if (!command) {
    const message = action === 'signIn' ? 'That account cannot sign in now.' : 'That account cannot sign out here.'
    return { ok: false, code: 'invalidState', message }
  }
  return { ok: true, instance, command }
}

export const usageView = (
  dashboard: UsageDashboard,
  range: UsageRange,
  labelOf: (provider: AgentKind) => string
): UsageView => ({
  range,
  hourly: dashboard.hourly,
  total: { cost: knownCost(dashboard.total), tokens: processedTokens(dashboard.total.tokens) },
  series: dashboard.series.map((point) => ({
    start: point.start,
    cost: knownCost(point),
    tokens: processedTokens(point.tokens)
  })),
  providers: dashboard.byProvider.map((row) => ({
    agent: row.provider,
    name: labelOf(row.provider),
    cost: knownCost(row),
    tokens: processedTokens(row.tokens)
  })),
  scannedAt: dashboard.scannedAt
})

const toWindowView = (window: UsageWindow): LimitWindowView => {
  const base = { usedFraction: Math.min(Math.max(window.usedFraction, 0), 1), resetsAt: window.resetsAt }
  switch (window.kind) {
    case 'fiveHour':
      return { kind: 'session', label: null, ...base }
    case 'weekly':
      return { kind: 'weekly', label: null, ...base }
    case 'weeklyModel':
      return { kind: 'weeklyModel', label: window.label, ...base }
    case 'other':
      return { kind: 'other', label: window.label, ...base }
  }
}

export const limitsViews = (
  instances: ReadonlyArray<ProviderInstance>,
  usage: Readonly<Record<string, InstanceUsage>>
): Array<ProviderLimitsView> =>
  instances.flatMap((instance) => {
    const read = usage[instance.id]
    if (!instance.enabled || !read) return []
    return [
      {
        id: instance.id,
        name: instance.displayName,
        agent: instance.kind,
        status: read.status,
        windows: read.windows.map(toWindowView),
        fetchedAt: read.fetchedAt
      }
    ]
  })
