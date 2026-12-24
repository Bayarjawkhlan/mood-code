import { i18n } from '@lingui/core'
import { describe, expect, it, vi } from 'vitest'
import { translate } from '@/lib/i18n'
import type { AutomationWhen } from '@/lib/ipc'
import { scheduleSentence } from './summary'
import type { Summarized } from './summary'
import { SCHEDULE_TEMPLATES } from './templates'

vi.mock('@/lib/i18n', async () => {
  const lingui = await import('@lingui/core')
  return {
    formattingLocale: () => 'en',
    translate: (text: string | { id: string }) => (typeof text === 'string' ? text : lingui.i18n._(text))
  }
})

i18n.loadAndActivate({ locale: 'en', messages: {} })

const sentence = (whens: Array<AutomationWhen>, patch: Partial<Summarized> = {}) =>
  scheduleSentence(
    {
      id: 's1',
      name: 'Review pull requests',
      folder: '/work/cors',
      workspace: 'worktree',
      triggers: whens.map((when) => ({ when })),
      ...patch
    },
    'Claude',
    [{ id: 's2', name: 'Nightly tests' }]
  )

describe('scheduleSentence', () => {
  it('says when, who, what and where', () => {
    expect(sentence([{ type: 'schedule', repeat: { type: 'custom', cron: '0 9 * * 1-5' } }])).toBe(
      'Custom (0 9 * * 1-5), Claude runs “Review pull requests” in cors, in its own worktree.'
    )
    expect(sentence([], { workspace: 'checkout' })).toBe(
      'When you start it, Claude runs “Review pull requests” in cors, in the project’s own folder.'
    )
    expect(sentence([{ type: 'webCall' }], { folder: null, workspace: 'none' })).toBe(
      'On a web call, Claude runs “Review pull requests” without a project.'
    )
  })

  it('keeps the capitals of weekday names after another trigger', () => {
    const weekly = { type: 'weekly' as const, weekdays: [5, 1, 3], hour: 3, minute: 30 }
    expect(sentence([{ type: 'webCall' }, { type: 'schedule', repeat: weekly }])).toMatch(
      /^On a web call or Mon, Wed, Fri at /
    )
  })

  it('joins several triggers and names what they follow', () => {
    expect(
      sentence([
        { type: 'github', event: 'pullRequestOpened', repos: ['rs/cors', 'rs/zerolog'], filters: [] },
        { type: 'after', scheduleId: 's2', outcome: 'failed' }
      ])
    ).toBe(
      'On GitHub (Pull request opened in rs/cors, rs/zerolog) or after Nightly tests failed, Claude runs “Review pull requests” in cors, in its own worktree.'
    )
    expect(sentence([{ type: 'after', scheduleId: 'gone', outcome: 'finished' }])).toContain(
      'After a deleted automation'
    )
  })
})

describe('templates', () => {
  it('has at least 16 in five groups, with their variables written out', () => {
    expect(SCHEDULE_TEMPLATES.length).toBeGreaterThanOrEqual(16)
    expect(new Set(SCHEDULE_TEMPLATES.map((template) => template.group)).size).toBe(5)
    expect(new Set(SCHEDULE_TEMPLATES.map((template) => template.id)).size).toBe(SCHEDULE_TEMPLATES.length)
    const review = SCHEDULE_TEMPLATES.find((template) => template.id === 'review-new-pull-requests')
    expect(review && translate(review.instructions)).toContain('the pull request {event.url}.')
  })
})
