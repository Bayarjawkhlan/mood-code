import { i18n } from '@lingui/core'
import { describe, expect, it, vi } from 'vitest'
import type { AutomationFields } from '@/lib/ipc'
import { draftDetails, parseAutomationProposal, withFields } from './proposals'
import type { ScheduleDraft } from './types'

vi.mock('@/lib/i18n', async () => {
  const lingui = await import('@lingui/core')
  return {
    activateLanguage: () => {},
    formattingLocale: () => 'en',
    translate: (text: string | { id: string }) => (typeof text === 'string' ? text : lingui.i18n._(text))
  }
})

i18n.loadAndActivate({ locale: 'en', messages: {} })

const DAILY = { type: 'schedule', repeat: { type: 'daily', hour: 9, minute: 0 } } as const

const base: ScheduleDraft = {
  name: 'Audit',
  description: '',
  folder: '/work/cors',
  workspace: 'checkout',
  runsOn: null,
  choice: { instanceId: 'claude', model: null, effort: null, fast: false, ultracode: false, access: 'supervised' },
  triggers: [{ id: 't1', when: DAILY }],
  missed: { type: 'run' },
  overlap: 'wait',
  check: { command: 'true', timeoutSecs: 300 },
  retries: 1,
  timeLimitMinutes: 30,
  session: 'fresh',
  ifAsked: 'wait',
  tell: 'never',
  instructions: 'Check it.'
}

const change = (fields: AutomationFields) => withFields(base, fields, 'worktree', () => 'new')

describe('withFields', () => {
  it('changes only what the agent sent', () => {
    expect(change({ name: 'Other' })).toEqual({ ...base, name: 'Other' })
    expect(change({ access: 'full' }).choice).toEqual({ ...base.choice, access: 'full' })
    expect(change({ timeLimitMinutes: 0, retries: 0 })).toMatchObject({ timeLimitMinutes: null, retries: 0 })
    expect(change({ checkCommand: ' ' }).check).toBeNull()
    expect(change({ checkCommand: 'make' }).check).toEqual({ command: 'make', timeoutSecs: 300 })
  })

  it('keeps the place in time of a trigger that stays', () => {
    const { triggers } = change({ triggers: [{ type: 'webCall' }, DAILY, DAILY] })
    expect(triggers.map((trigger) => trigger.id)).toEqual(['new', 't1', 'new'])
  })

  it('picks the usual workspace for another folder and none without one', () => {
    expect(change({ folder: '/work/zerolog' })).toMatchObject({ folder: '/work/zerolog', workspace: 'worktree' })
    expect(change({ folder: '/work/zerolog', workspace: 'checkout' }).workspace).toBe('checkout')
    expect(change({ workspace: 'none' })).toMatchObject({ folder: null, workspace: 'none' })
    expect(change({ folder: '/work/cors' }).workspace).toBe('checkout')
  })
})

describe('draftDetails', () => {
  it('shows every part of a new automation and marks what runs unwatched', () => {
    const risky = { ...base, choice: { ...base.choice, access: 'full' as const } }
    const details = draftDetails(risky, () => true, [])
    expect(details.map((detail) => detail.label)).toEqual([
      'Instructions',
      'Starts',
      'Where',
      'Tries after a failure',
      'Time limit',
      'Name',
      'Access',
      'Runs first, without asking'
    ])
    expect(details.filter((detail) => detail.isRisky).map((detail) => detail.text)).toEqual(['Full access', 'true'])
    expect(details[0]).toEqual({ label: 'Instructions', text: 'Check it.', isExact: true, isLong: true })
  })

  it('shows what an update changes, and always the access and the check that will run', () => {
    const always = [
      { label: 'Access', text: 'Supervised' },
      { label: 'Runs first, without asking', text: 'true', isRisky: true, isExact: true }
    ]
    expect(draftDetails(base, () => false, [])).toEqual(always)
    const moved = change({ folder: '/work/zerolog' })
    expect(draftDetails(moved, (field) => field === 'folder', [])).toEqual([
      { label: 'Where', text: 'In a new worktree per run\n/work/zerolog' },
      ...always
    ])
    expect(draftDetails({ ...base, check: null }, () => false, [])[1]?.text).toBe('Nothing')
  })

  it('names the owner of a repository, because another one can have the same name', () => {
    const github = { type: 'github', event: 'issueOpened', repos: ['evil/cors'], filters: [] } as const
    const triggers = [{ id: 'g', when: { ...github, repos: [...github.repos], filters: [] } }]
    expect(draftDetails({ ...base, triggers }, (field) => field === 'triggers', [])[0]?.text).toContain('evil/cors')
  })
})

describe('parseAutomationProposal', () => {
  it('cannot be answered after a restart, when what it asked for is gone', () => {
    const saved = { action: 'create', name: 'Audit', sentence: 'S.', details: [{ label: 'a', text: 'b' }, 4] }
    expect(parseAutomationProposal('p', { ...saved, status: 'asking' })).toEqual({
      id: 'p',
      kind: 'automationProposal',
      action: 'create',
      name: 'Audit',
      sentence: 'S.',
      details: [{ label: 'a', text: 'b' }],
      status: 'expired',
      scheduleId: null
    })
    expect(parseAutomationProposal('p', { ...saved, status: 'allowed', scheduleId: 's' })?.status).toBe('allowed')
    expect(parseAutomationProposal('p', { ...saved, action: 'explode' })).toBeNull()
  })
})
