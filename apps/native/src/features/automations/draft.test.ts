import type { AutomationDraft } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import {
  addTrigger,
  canAddTrigger,
  draftOf,
  dropTrigger,
  formOf,
  isEqual,
  rebase,
  repeatAs,
  setWhen,
  suggestedName,
  toggleWeekday
} from './draft'

const draft: AutomationDraft = {
  name: 'Triage',
  description: 'Sorts the new ones',
  instructions: 'Look at new issues.',
  place: { type: 'folder', path: '~/elsewhere' },
  workspace: 'worktree',
  runsOn: 'env-1',
  choice: { providerId: 'claude:default', model: 'opus', effort: 'high' },
  access: 'auto',
  triggers: [
    { id: 't1', when: { type: 'schedule', repeat: { type: 'weekly', weekdays: [1, 3], hour: 7, minute: 30 } } },
    {
      id: 't2',
      when: {
        type: 'github',
        event: 'issueLabeled',
        repos: ['a/b'],
        filters: [{ field: 'label', op: 'is', value: 'bug' }]
      }
    }
  ],
  missed: { type: 'within', hours: 4 },
  overlap: 'wait',
  retries: 2,
  timeLimitMinutes: 45,
  session: 'continue',
  ifAsked: 'wait',
  tell: 'every'
}

const facts = { now: 0, repos: ['a/b', 'c/d'], scheduleId: 's-1' }

describe('formOf and draftOf', () => {
  it('give back the same draft', () => {
    expect(draftOf(formOf(draft))).toEqual(draft)
  })

  it('keep what the phone does not know, in the draft and in a trigger', () => {
    const newer = {
      ...draft,
      color: 'teal',
      triggers: [
        { id: 't1', note: 'x', when: { type: 'schedule', zone: 'UTC', repeat: { type: 'hourly', minute: 5 } } }
      ]
    } as unknown as AutomationDraft
    expect(draftOf(formOf(newer))).toEqual(newer)
  })

  it('keep the id of a trigger whose time changed and give a new one none', () => {
    let form = formOf(draft)
    form = setWhen(form, 't1', { type: 'once', at: 5 })
    form = addTrigger(form, 'schedule', facts)
    form = dropTrigger(form, 't2')
    const { triggers } = draftOf(form)
    expect(triggers[0]).toEqual({ id: 't1', when: { type: 'once', at: 5 } })
    expect(triggers).toHaveLength(2)
    expect(triggers[1]).not.toHaveProperty('id')
  })

  it('names an automation after its instructions only when nobody named it', () => {
    const form = formOf({ ...draft, name: '  ' })
    expect(draftOf(form).name).toBe('Look at new issues')
  })
})

describe('suggestedName', () => {
  it('takes the first sentence without its Markdown', () => {
    expect(suggestedName('\n## Check the build. Then write a note.')).toBe('Check the build')
    expect(suggestedName('')).toBe('')
  })

  it('cuts a long one between words', () => {
    const name = suggestedName('Read every open pull request of the last week and say which of them wait for me')
    expect(name).toBe('Read every open pull request of the last week')
  })
})

describe('triggers', () => {
  it('allow one web call', () => {
    const form = addTrigger(formOf(draft), 'webCall', facts)
    expect(canAddTrigger(form, 'webCall')).toBe(false)
    expect(addTrigger(form, 'webCall', facts)).toBe(form)
    expect(canAddTrigger(form, 'schedule')).toBe(true)
  })

  it('keep the time when they repeat another way', () => {
    const daily = repeatAs('daily', { type: 'weekly', weekdays: [1], hour: 7, minute: 30 })
    expect(daily).toEqual({ type: 'daily', hour: 7, minute: 30 })
    expect(repeatAs('hourly', daily)).toEqual({ type: 'hourly', minute: 30 })
  })

  it('keep one weekday at least', () => {
    expect(toggleWeekday([1, 5], 3)).toEqual([1, 3, 5])
    expect(toggleWeekday([1, 5], 1)).toEqual([5])
    expect(toggleWeekday([5], 5)).toEqual([5])
  })
})

describe('rebase', () => {
  it('keeps what was typed here and takes the rest from the desktop', () => {
    const mine = { ...draft, instructions: 'Mine', retries: 0 }
    const theirs = { ...draft, instructions: 'Theirs', name: 'New name', triggers: [] }
    expect(rebase(draft, mine, theirs)).toEqual({ ...theirs, instructions: 'Mine', retries: 0 })
  })

  it('takes a place together with how it works there', () => {
    const mine = { ...draft, place: { type: 'noFolder' as const }, workspace: 'none' as const }
    const theirs = { ...draft, workspace: 'checkout' as const }
    expect(rebase(draft, mine, theirs)).toMatchObject({ place: { type: 'noFolder' }, workspace: 'none' })
  })
})

describe('isEqual', () => {
  it('ignores the order of fields and fields that are undefined', () => {
    expect(isEqual({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1, d: undefined })).toBe(true)
    expect(isEqual([1, 2], [2, 1])).toBe(false)
  })
})
