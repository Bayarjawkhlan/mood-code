import { describe, expect, it } from 'vitest'
import type { AutomationDraft, AutomationWhen } from '@mood-code/protocol'
import {
  MAX_AUTOMATION_FILTERS,
  MAX_AUTOMATION_INSTRUCTIONS_CHARS,
  MAX_AUTOMATION_REPOS,
  MAX_AUTOMATION_TRIGGERS
} from '@mood-code/protocol'
import '@/lib/test-page'
import { MAX_FILTERS, MAX_REPOS, MAX_TRIGGERS } from '@/features/schedules/constants'
import type { ScheduleDraft } from '@/features/schedules/types'
import type { Project, ProjectId } from '@/features/workspace/types'
import type { Environment, ProviderInstance } from '@/lib/ipc'
import { readAutomationDraft } from './automation-input'
import type { DraftContext } from './automation-input'
import { toDraftView } from './automation-views'

const NOW = 1_765_000_000_000

const project = (patch: Partial<Project> = {}): Project => ({
  id: 'p1' as ProjectId,
  name: 'App',
  path: '/Users/me/app',
  image: null,
  imageCheckedAt: null,
  pinned: false,
  lastUsedAt: null,
  ...patch
})

const base: ScheduleDraft = {
  name: 'Nightly',
  description: '',
  folder: '/Users/me/elsewhere',
  workspace: 'checkout',
  runsOn: null,
  choice: { instanceId: 'claude', model: 'sonnet', effort: null, fast: true, ultracode: false, access: 'auto' },
  triggers: [],
  missed: { type: 'run' },
  overlap: 'skip',
  check: { command: 'make secret', timeoutSecs: 60 },
  retries: 0,
  timeLimitMinutes: null,
  session: 'fresh',
  ifAsked: 'refuse',
  tell: 'problems',
  instructions: 'Go.'
}

const instance = { id: 'claude', kind: 'claude', displayName: 'Claude', enabled: true } as ProviderInstance

const context: DraftContext = {
  base,
  projects: [project(), project({ id: 'env~p2' as ProjectId, path: 'moodenv://e/p2', environmentId: 'e' })],
  environments: [
    { id: 'ssh', name: 'Box', via: 'ssh' },
    { id: 'link', name: 'Far', via: 'link' }
  ] as Array<Environment>,
  offered: { instances: [instance], modelsOf: () => [], catalogOf: () => undefined, noAccount: 'No such account.' },
  now: NOW,
  newId: () => 'made'
}

const input = (patch: Partial<AutomationDraft> = {}): AutomationDraft => ({
  ...toDraftView(base, context.projects),
  ...patch
})

const read = (patch: Partial<AutomationDraft>) => readAutomationDraft(input(patch), context)

const refusal = (patch: Partial<AutomationDraft>) => {
  const result = read(patch)
  return result.ok ? null : result.message
}

const github = (patch: Partial<Extract<AutomationWhen, { type: 'github' }>> = {}): AutomationWhen => ({
  type: 'github',
  event: 'ciFailed',
  repos: ['mood/code'],
  filters: [],
  ...patch
})

describe('readAutomationDraft', () => {
  it('gives back what it was given, with what the phone cannot see', () => {
    expect(read({})).toEqual({ ok: true, draft: base })
  })

  it('has the limits of the desktop', () => {
    expect([MAX_AUTOMATION_TRIGGERS, MAX_AUTOMATION_REPOS, MAX_AUTOMATION_FILTERS]).toEqual([
      MAX_TRIGGERS,
      MAX_REPOS,
      MAX_FILTERS
    ])
    const when = github()
    expect(refusal({ triggers: Array.from({ length: MAX_TRIGGERS + 1 }, () => ({ when })) })).toMatch(/At most 10/)
    expect(
      refusal({ triggers: [{ when: github({ repos: Array(MAX_REPOS + 1).fill('a/b') as Array<string> }) }] })
    ).toMatch(/At most 20/)
    expect(refusal({ instructions: 'x'.repeat(MAX_AUTOMATION_INSTRUCTIONS_CHARS + 1) })).toMatch(/instructions/)
  })

  it('takes a project of this computer, but no other path', () => {
    const inProject = read({ place: { type: 'project', projectId: 'p1' }, workspace: 'worktree' })
    expect(inProject.ok && inProject.draft.folder).toBe('/Users/me/app')
    expect(refusal({ place: { type: 'project', projectId: 'env~p2' } })).toMatch(/project of this computer/)
    expect(refusal({ place: { type: 'folder', path: '/etc' } })).toMatch(/Pick a project/)
  })

  it('has a workspace exactly when it has a folder', () => {
    expect(refusal({ workspace: 'none' })).not.toBeNull()
    expect(refusal({ place: { type: 'noFolder' } })).not.toBeNull()
    expect(refusal({ place: { type: 'noFolder' }, workspace: 'none' })).toBeNull()
  })

  it('runs on an environment that is reached over SSH', () => {
    expect(refusal({ runsOn: 'ssh' })).toBeNull()
    expect(refusal({ runsOn: 'link' })).toMatch(/needs SSH/)
    expect(refusal({ runsOn: 'gone' })).toMatch(/not connected/)
  })

  it('keeps an account that is off as long as nobody picks another one', () => {
    const off = { ...context, offered: { ...context.offered, instances: [] } }
    expect(readAutomationDraft(input({ access: 'full' }), off)).toMatchObject({
      ok: true,
      draft: { choice: { instanceId: 'claude', fast: true, access: 'full' } }
    })
    expect(refusal({ choice: { providerId: 'other', model: null, effort: null } })).toBe('No such account.')
  })

  it.each<[string, AutomationWhen]>([
    ['an interval under 5 minutes', { type: 'schedule', repeat: { type: 'minutes', every: 1 } }],
    ['an hour that does not exist', { type: 'schedule', repeat: { type: 'daily', hour: 24, minute: 0 } }],
    [
      'a weekday that does not exist',
      { type: 'schedule', repeat: { type: 'weekly', weekdays: [7], hour: 8, minute: 0 } }
    ],
    ['a time that is no number', { type: 'once', at: Number.NaN }],
    ['a time in the far future', { type: 'once', at: NOW * 10 }],
    ['a repository that is a path', github({ repos: ['../code'] })],
    ['a repository with a host', github({ repos: ['https://github.com/mood/code'] })],
    ['a draft filter that is not true or false', github({ filters: [{ field: 'draft', op: 'is', value: 'maybe' }] })]
  ])('refuses %s', (_name, when) => {
    expect(refusal({ triggers: [{ when }] })).not.toBeNull()
  })

  it('lets a GitHub trigger wait for its repository, which the review then asks for', () => {
    const result = read({ triggers: [{ when: github({ repos: [] }) }] })
    expect(result.ok && result.draft.triggers).toEqual([{ id: 'made', when: github({ repos: [] }) }])
  })

  it('takes one web call, and every trigger once', () => {
    const when: AutomationWhen = { type: 'webCall' }
    expect(refusal({ triggers: [{ id: 'a', when }] })).toBeNull()
    expect(
      refusal({
        triggers: [
          { id: 'a', when },
          { id: 'b', when }
        ]
      })
    ).toMatch(/one web call/)
    expect(
      refusal({
        triggers: [
          { id: 'a', when },
          { id: 'a', when: github() }
        ]
      })
    ).toMatch(/same id/)
  })

  it.each([
    { retries: 4 },
    { retries: 0.5 },
    { timeLimitMinutes: 1 },
    { missed: { type: 'within', hours: 500 } } as const
  ])('refuses %j', (patch) => {
    expect(refusal(patch)).not.toBeNull()
  })
})
