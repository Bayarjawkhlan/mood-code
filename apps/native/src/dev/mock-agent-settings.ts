import type {
  AccountModelView,
  AgentSettingsView,
  Command,
  CommandResult,
  ProtocolError,
  ProviderAccountView,
  SettingChange
} from '@mood-code/protocol'

type Answer = { result: CommandResult } | { error: ProtocolError }

const refuse = (message: string, code: ProtocolError['code'] = 'badRequest'): Answer => ({
  error: { code, message, retryable: false }
})

const CHANGED = refuse(
  'This list was changed in the meantime. Look at it again, then repeat your change.',
  'invalidState'
)

export const AGENT_TOGGLES: Record<string, boolean> = {
  autoSettleKeepOpenPr: true,
  settleMerged: false,
  suggestPrompts: true,
  threadTitles: true,
  keepAwake: true,
  subThreadsOtherProviders: false,
  subThreadsAutoClose: true,
  coordinatorsApprove: false
}

const account = (id: string, name: string, state: ProviderAccountView['state']): ProviderAccountView => ({
  id,
  name,
  agent: id.split(':')[0] ?? id,
  state,
  email: null,
  plan: null,
  canSignIn: false,
  canSignOut: false
})

export const MORE_ACCOUNTS: ProviderAccountView[] = [
  {
    ...account('claude:work', 'Claude (Work, shared with the whole platform team)', 'authenticated'),
    email: 'p•••@w•••.com',
    plan: 'team'
  },
  account('gemini:default', 'Gemini', 'disabled')
]

const model = (id: string, name: string, patch: Partial<AccountModelView> = {}): AccountModelView => ({
  id,
  name,
  favorite: false,
  hidden: false,
  custom: false,
  ...patch
})

const CLAUDE_MODELS = [
  model('claude-opus-5-5', 'Claude Opus 5.5', { favorite: true }),
  model('claude-sonnet-5-5', 'Claude Sonnet 5.5'),
  model('claude-haiku-5-5', 'Claude Haiku 5.5'),
  model('claude-opus-4-8', 'Claude Opus 4.8', { hidden: true }),
  model('eu.anthropic.claude-sonnet-5-5-v1:0', 'eu.anthropic.claude-sonnet-5-5-v1:0', { custom: true })
]

let view: AgentSettingsView = {
  numbers: [
    { key: 'autoSettleDays', value: 3, min: 1, max: 30 },
    { key: 'worktreeInactiveDays', value: 30, min: 1, max: 365 },
    { key: 'worktreeSettledDays', value: 14, min: 0, max: 365 },
    { key: 'subThreadsMax', value: 5, min: 1, max: 20 },
    { key: 'subThreadDepth', value: 2, min: 1, max: 8 }
  ],
  picks: [
    { key: 'mergeWith', value: 'last', options: ['last', 'squash', 'merge', 'rebase'] },
    { key: 'worktreeWhenSettled', value: 'ask', options: ['keep', 'ask', 'remove'] },
    { key: 'agentCredits', value: 'keep', options: ['keep', 'leaveOut'] }
  ],
  fallback: {
    steps: [
      { providerId: 'claude:work', model: 'claude-sonnet-5-5' },
      { providerId: 'gemini:default', model: null }
    ],
    addable: ['claude:default', 'codex:default'],
    max: 8
  },
  snooze: {
    presets: [
      { type: 'after', minutes: 180 },
      { type: 'at', day: 'today', time: '18:00' },
      { type: 'at', day: 'tomorrow', time: '09:00' },
      { type: 'at', day: 'monday', time: '09:00' }
    ],
    max: 8,
    maxMinutes: 43_200
  },
  helpers: [
    {
      role: 'threadTitles',
      providerId: null,
      model: null,
      choices: ['claude:default', 'claude:work', 'codex:default']
    },
    {
      role: 'commitMessages',
      providerId: 'claude:default',
      model: 'claude-haiku-5-5',
      choices: ['claude:default', 'claude:work', 'codex:default']
    },
    {
      role: 'jobReviews',
      providerId: 'codex:default',
      model: null,
      choices: ['claude:default', 'claude:work', 'codex:default']
    }
  ]
}

const models: Record<string, AccountModelView[]> = {
  'claude:default': CLAUDE_MODELS,
  'claude:work': CLAUDE_MODELS.slice(0, 3),
  'codex:default': [model('gpt-5.5-codex', 'GPT-5.5 Codex'), model('gpt-5.5-codex-mini', 'GPT-5.5 Codex mini')],
  'gemini:default': [model('gemini-4-pro', 'Gemini 4 Pro')]
}

const USUAL = ['claude:default', 'codex:default', 'claude:work']
let listChanges = 0

export const agentSettings = () => view

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function putSteps(steps: AgentSettingsView['fallback']['steps']) {
  const taken = new Set(steps.map(({ providerId }) => providerId))
  view = {
    ...view,
    fallback: { ...view.fallback, steps, addable: USUAL.filter((id) => !taken.has(id)) }
  }
}

// Null when it was taken.
export function changeAgentSetting(change: SettingChange): Answer | null {
  switch (change.setting) {
    case 'number': {
      const number = view.numbers.find(({ key }) => key === change.key)
      if (!number || change.value < number.min || change.value > number.max)
        return refuse('That number is out of range.')
      view = {
        ...view,
        numbers: view.numbers.map((other) => (other === number ? { ...other, value: change.value } : other))
      }
      return null
    }
    case 'pick':
      view = {
        ...view,
        picks: view.picks.map((pick) => (pick.key === change.key ? { ...pick, value: change.value } : pick))
      }
      return null
    case 'helper': {
      const { role, providerId, model: chosen } = change
      view = {
        ...view,
        helpers: view.helpers.map((helper) =>
          helper.role === role ? { ...helper, providerId, model: chosen } : helper
        )
      }
      return null
    }
    case 'fallbackChain':
      // On the third change somebody was faster at the computer, so the phone's list is out of date once.
      if (++listChanges === 3) putSteps(view.fallback.steps.slice().reverse())
      if (change.seen && !same(change.seen, view.fallback.steps)) return CHANGED
      putSteps(change.steps)
      return null
    case 'snoozePresets':
      if (change.seen && !same(change.seen, view.snooze.presets)) return CHANGED
      view = { ...view, snooze: { ...view.snooze, presets: change.presets } }
      return null
    default:
      return refuse('That cannot be changed from a phone.')
  }
}

export function answerModels(command: Extract<Command, { type: 'listAccountModels' | 'setAccountModel' }>): Answer {
  const { providerId } = command
  const list = models[providerId]
  if (!list) return refuse('That account is not on this computer.', 'notFound')
  if (command.type === 'listAccountModels') return { result: { type: 'listAccountModels', models: list } }
  const at = list.findIndex(({ id }) => id === command.model)
  const { change } = command
  const next = list.slice()
  if (change.type === 'moveUp' || change.type === 'moveDown') {
    const to = at + (change.type === 'moveUp' ? -1 : 1)
    const [moved] = next.splice(at, 1)
    if (moved) next.splice(Math.min(Math.max(to, 0), next.length), 0, moved)
  } else {
    const { type: _type, ...patch } = change
    next.splice(at, 1, ...list.slice(at, at + 1).map((item) => ({ ...item, ...patch })))
  }
  models[providerId] = next
  return { result: { type: 'setAccountModel', models: next } }
}
