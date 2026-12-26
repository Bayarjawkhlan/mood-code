import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutomationDraft, CommandType, Outcome, ResultFor } from '@mood-code/protocol'
import '@/lib/test-page'
import { useSchedules } from '@/features/schedules/store'
import { SCHEDULE_TEMPLATES } from '@/features/schedules/templates'
import type * as Templates from '@/features/schedules/templates'
import type { Schedule } from '@/features/schedules/types'
import { useWorkspace } from '@/features/workspace/store'
import type { AutomationProposalItem, Project, ProjectId } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { AutomationChange, ScheduleFiles } from '@/lib/ipc'
import { handleAutomationCommand } from './automations'

const app = vi.hoisted(() => ({
  files: new Map<string, ScheduleFiles>(),
  rules: 0,
  tokens: [] as Array<string>,
  cleared: [] as Array<string>,
  proposals: new Map<string, AutomationChange>(),
  answered: [] as Array<boolean>,
  resolved: [] as Array<{ apply: boolean; shown: unknown }>
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    scheduleFiles: (id: string) => app.files.get(id) ?? { instructions: '', proposed: null },
    scheduleWriteInstructions: (id: string, instructions: string) => {
      app.files.set(id, { instructions, proposed: null })
    },
    scheduleResolveProposal: (_id: string, apply: boolean, shown: unknown) => {
      app.resolved.push({ apply, shown })
    },
    schedulePreview: (repeat: { type: string; cron?: string }) => {
      if (repeat.cron === '9 9 9 9 9') throw new Error('No such day')
      return [5_000]
    },
    automationRules: () => Array.from({ length: app.rules }, (_, id) => ({ id: String(id) })),
    automationRulesClear: (id: string) => {
      app.cleared.push(id)
    },
    automationStatus: () => ({ tokens: app.tokens }),
    automationProposalAnswer: (id: string, allow: boolean) => {
      app.answered.push(allow)
      return allow ? app.proposals.get(id) : null
    },
    prRepos: () => ['mood/code'],
    gitBranches: () => ({ current: 'main', defaultBranch: 'main', branches: [] })
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        async (...args: Array<never>) =>
          (await known[name]?.(...args)) ?? null
    }
  )
  return { ...actual, ipc }
})

// No template of today has a check command, but one that gets it must show it.
vi.mock('@/features/schedules/templates', async (original) => {
  const { SCHEDULE_TEMPLATES: known } = await original<typeof Templates>()
  const check = { command: 'git fetch', timeoutSecs: 60 }
  return { SCHEDULE_TEMPLATES: [...known, { ...known[0], id: 'checked', settings: { check } }] }
})

vi.mock('@/features/notifications/utils', () => ({ notify: () => Promise.resolve(false) }))

const project: Project = {
  id: 'p1' as ProjectId,
  name: 'App',
  path: '/Users/me/app',
  image: null,
  imageCheckedAt: null,
  pinned: false,
  lastUsedAt: null
}

const aSchedule = (patch: Partial<Schedule> = {}): Schedule => ({
  id: 's1',
  name: 'Nightly',
  description: '',
  folder: '/Users/me/app',
  workspace: 'worktree',
  runsOn: null,
  choice: { instanceId: 'claude', model: null, effort: null, fast: false, ultracode: false, access: 'auto' },
  triggers: [{ id: 't1', anchorAt: 1, when: { type: 'schedule', repeat: { type: 'daily', hour: 2, minute: 0 } } }],
  enabled: true,
  problem: null,
  missed: { type: 'run' },
  overlap: 'skip',
  check: { command: 'cat .token | make check', timeoutSecs: 60 },
  retries: 0,
  timeLimitMinutes: null,
  session: 'fresh',
  ifAsked: 'refuse',
  tell: 'problems',
  suggestImprovements: false,
  improveThreadId: null,
  unread: false,
  createdAt: 0,
  history: [],
  ...patch
})

const okOf = <T extends CommandType>(outcome: Outcome, type: T): ResultFor<T> => {
  if (outcome.status !== 'ok' || outcome.result.type !== type) throw new Error(JSON.stringify(outcome))
  return outcome.result as ResultFor<T>
}

const codeOf = (outcome: Outcome) => (outcome.status === 'error' ? outcome.error.code : 'ok')

const detail = async (scheduleId = 's1') =>
  okOf(await handleAutomationCommand({ type: 'getAutomation', scheduleId }), 'getAutomation').automation

const emptyDraft = async (): Promise<AutomationDraft> =>
  okOf(await handleAutomationCommand({ type: 'newAutomationDraft' }), 'newAutomationDraft').draft

const saved = (id = 's1') => useSchedules.getState().schedules.find((schedule) => schedule.id === id)

beforeEach(() => {
  app.files = new Map([['s1', { instructions: 'Run the tests.', proposed: null }]])
  app.rules = 0
  app.tokens = []
  app.cleared = []
  app.answered = []
  app.resolved = []
  app.proposals = new Map()
  useWorkspace.setState({ projects: [project], threads: [] })
  useSchedules.setState({ schedules: [aSchedule()], isAllPaused: false })
})

describe('an automation on the phone', () => {
  it('says that there are commands and tokens, but sends neither', async () => {
    app.rules = 2
    app.tokens = ['s1']
    useSchedules.setState({
      schedules: [aSchedule({ triggers: [{ id: 'w', anchorAt: 1, when: { type: 'webCall' } }] })]
    })
    const automation = await detail()
    expect(automation).toMatchObject({ hasCheck: true, allowedRules: 2, webCallToken: true })
    expect(automation.draft.place).toEqual({ type: 'project', projectId: 'p1' })
    expect(JSON.stringify(automation)).not.toContain('make check')
  })

  it('is saved with its check command and the place in time of a trigger that did not change', async () => {
    const { draft, version } = await detail()
    const change = { ...draft, name: ' Every night ', access: 'supervised' as const }
    okOf(
      await handleAutomationCommand({ type: 'saveAutomation', scheduleId: 's1', version, draft: change }),
      'saveAutomation'
    )
    expect(saved()).toMatchObject({
      name: 'Every night',
      check: { command: 'cat .token | make check' },
      choice: { access: 'supervised' },
      triggers: [{ id: 't1', anchorAt: 1 }]
    })
    expect(app.cleared).toEqual(['s1'])
  })

  it('is not saved over a change made on the desktop, not even one the phone cannot see', async () => {
    const { draft, version } = await detail()
    useSchedules.getState().update('s1', { check: { command: 'other', timeoutSecs: 60 } })
    const outcome = await handleAutomationCommand({ type: 'saveAutomation', scheduleId: 's1', version, draft })
    expect(codeOf(outcome)).toBe('invalidState')
    expect(saved()?.check?.command).toBe('other')
  })

  it('takes one of two saves that were made from the same version', async () => {
    const { draft, version } = await detail()
    const save = (name: string) =>
      handleAutomationCommand({ type: 'saveAutomation', scheduleId: 's1', version, draft: { ...draft, name } })
    const outcomes = await Promise.all([save('First'), save('Second')])
    expect(outcomes.map(codeOf).toSorted()).toEqual(['invalidState', 'ok'])
    expect(saved()?.name).toBe(codeOf(outcomes[0]) === 'ok' ? 'First' : 'Second')
  })

  it('names the rules a save would take away, and what is wrong with a draft', async () => {
    app.rules = 3
    const { draft } = await detail()
    const reviewOf = async (patch: Partial<AutomationDraft>) =>
      okOf(
        await handleAutomationCommand({ type: 'reviewAutomation', scheduleId: 's1', draft: { ...draft, ...patch } }),
        'reviewAutomation'
      ).review
    expect(await reviewOf({})).toMatchObject({ problem: null, losesRules: 0, nextTimes: [5_000], repos: ['mood/code'] })
    expect(await reviewOf({ access: 'full' })).toMatchObject({ losesRules: 3 })
    expect((await reviewOf({ name: ' ' })).problem).not.toBeNull()
    const cron = { when: { type: 'schedule' as const, repeat: { type: 'custom' as const, cron: '9 9 9 9 9' } } }
    expect((await reviewOf({ triggers: [cron] })).problem).toContain('No such day')
    expect((await reviewOf({ retries: 99 })).problem).not.toBeNull()
  })

  it('is made only from a whole draft, and takes a check command from its template alone', async () => {
    const draft = { ...(await emptyDraft()), name: 'New', instructions: 'Go.' }
    expect(codeOf(await handleAutomationCommand({ type: 'createAutomation', draft: { ...draft, name: '' } }))).toBe(
      'badRequest'
    )
    const plain = okOf(await handleAutomationCommand({ type: 'createAutomation', draft }), 'createAutomation')
    expect(saved(plain.scheduleId)).toMatchObject({ check: null, enabled: true })
    const made = okOf(
      await handleAutomationCommand({ type: 'createAutomation', draft, templateId: 'checked', paused: true }),
      'createAutomation'
    )
    expect(saved(made.scheduleId)).toMatchObject({ check: { command: 'git fetch' }, enabled: false })
    expect(codeOf(await handleAutomationCommand({ type: 'createAutomation', draft, templateId: 'gone' }))).toBe(
      'notFound'
    )
  })

  it('starts from a template in the project that was asked for, with its repositories', async () => {
    const template = SCHEDULE_TEMPLATES.find(({ triggers }) => triggers[0]?.type === 'github')
    if (!template) throw new Error('No template has a GitHub trigger')
    const { draft } = okOf(
      await handleAutomationCommand({ type: 'newAutomationDraft', templateId: template.id, projectId: 'p1' }),
      'newAutomationDraft'
    )
    expect(draft.place).toEqual({ type: 'project', projectId: 'p1' })
    expect(draft.triggers[0]?.when).toMatchObject({ type: 'github', repos: ['mood/code'] })
  })

  it('shows every command a template would run', async () => {
    const { templates } = okOf(
      await handleAutomationCommand({ type: 'listAutomationTemplates' }),
      'listAutomationTemplates'
    )
    for (const { id, settings } of SCHEDULE_TEMPLATES) {
      expect(templates.find((template) => template.id === id)?.check).toBe(settings?.check?.command ?? null)
    }
  })

  it('takes new instructions only as they were shown', async () => {
    app.files.set('s1', { instructions: 'a', proposed: 'b' })
    const { improvement } = await detail()
    expect(improvement?.lines).toEqual([
      { kind: 'added', text: 'b' },
      { kind: 'removed', text: 'a' }
    ])
    app.files.set('s1', { instructions: 'a', proposed: 'c' })
    const answer = { type: 'answerAutomationImprovement', scheduleId: 's1', apply: true } as const
    expect(codeOf(await handleAutomationCommand({ ...answer, fingerprint: improvement?.fingerprint ?? '' }))).toBe(
      'invalidState'
    )
    expect(app.resolved).toEqual([])
    const again = await detail()
    okOf(
      await handleAutomationCommand({ ...answer, fingerprint: again.improvement?.fingerprint ?? '' }),
      'answerAutomationImprovement'
    )
    expect(app.resolved).toEqual([{ apply: true, shown: { instructions: 'a', proposed: 'c' } }])
  })
})

describe('an automation an agent asked for', () => {
  const item: AutomationProposalItem = {
    id: 'pr1',
    kind: 'automationProposal',
    action: 'delete',
    name: 'Nightly',
    sentence: 'Delete it',
    details: [],
    status: 'asking',
    scheduleId: 's1'
  }

  const withItem = (patch: Partial<AutomationProposalItem> = {}) => {
    const thread = useWorkspace.getState().createThread(null, 'claude', null)
    useWorkspace.getState().updateThread(thread.id, { items: [{ ...item, ...patch }] })
    app.proposals.set('pr1', { type: 'delete', scheduleId: 's1' })
    return thread.id
  }

  const proposalOf = async (threadId: string) =>
    okOf(
      await handleAutomationCommand({ type: 'getAutomationProposal', threadId, proposalId: 'pr1' }),
      'getAutomationProposal'
    ).proposal

  const answer = (threadId: string, approve: boolean, fingerprint?: string) =>
    handleAutomationCommand({ type: 'answerAutomationProposal', threadId, proposalId: 'pr1', approve, fingerprint })

  it('needs the fingerprint of what was shown for a yes', async () => {
    const threadId = withItem()
    const { fingerprint } = await proposalOf(threadId)
    expect(codeOf(await answer(threadId, true))).toBe('invalidState')
    useWorkspace.getState().updateThread(threadId, {
      items: [{ ...item, details: [{ label: 'Access', text: 'Full access', isRisky: true }] }]
    })
    expect(codeOf(await answer(threadId, true, fingerprint))).toBe('invalidState')
    expect(app.answered).toEqual([])
    const again = await proposalOf(threadId)
    expect(again.details).toEqual([{ label: 'Access', text: 'Full access', risky: true }])
  })

  it('is done once', async () => {
    const threadId = withItem()
    const { fingerprint } = await proposalOf(threadId)
    expect(okOf(await answer(threadId, true, fingerprint), 'answerAutomationProposal').scheduleId).toBeNull()
    expect(saved()).toBeUndefined()
    expect(codeOf(await answer(threadId, true, fingerprint))).toBe('invalidState')
  })

  it('needs none for a no', async () => {
    const threadId = withItem()
    okOf(await answer(threadId, false), 'answerAutomationProposal')
    expect(saved()).toBeDefined()
    expect((await proposalOf(threadId)).status).toBe('declined')
  })
})
