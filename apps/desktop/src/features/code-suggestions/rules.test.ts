import { describe, expect, it } from 'vitest'
import type { SuggestionAnswer, SuggestionFailure } from '@/lib/ipc'
import { FRESH, afterAnswer, afterGivingUp, barStateOf, whyNot } from './rules'
import type { Moment } from './rules'

const moment = (patch: Partial<Moment> = {}): Moment => ({
  isOn: true,
  isAutomatic: true,
  isProjectOff: false,
  isSetUp: true,
  isReadOnly: false,
  isComposing: false,
  isInSnippet: false,
  hasOneCursor: true,
  health: FRESH,
  now: 1000,
  ...patch
})

const answered = (answer: SuggestionAnswer, health = FRESH) => afterAnswer(health, answer, '/p/a.ts', 1000)

const failed = (failure: SuggestionFailure) => answered({ type: 'failed', failure })

describe('whyNot', () => {
  it.each([
    [{ isOn: false }, 'everywhere'],
    [{ isProjectOff: true }, 'project'],
    [{ isSetUp: false }, 'notSetUp'],
    [{ isReadOnly: true }, 'notHere'],
    [{ isComposing: true }, 'notHere'],
    [{ isInSnippet: true }, 'notHere'],
    [{ hasOneCursor: false }, 'notHere']
  ] as const)('never asks with %o', (patch, why) => {
    expect(whyNot('pause', moment(patch))).toBe(why)
    expect(whyNot('person', moment(patch))).toBe(why)
  })

  it.each([
    { isAutomatic: false },
    { health: { isStopped: true, restsUntil: 0 } },
    { health: { isStopped: false, restsUntil: 1001 } }
  ])('asks only for the person with %o', (patch) => {
    expect(whyNot('pause', moment(patch))).toBe('notByItself')
    expect(whyNot('person', moment(patch))).toBeNull()
  })

  it('asks again once the rest is over', () => {
    expect(whyNot('pause', moment({ health: { isStopped: false, restsUntil: 1000 } }))).toBeNull()
  })
})

it('stops asking by itself without a good key, and rests for a minute at a limit', () => {
  expect(failed({ type: 'noKey' }).isStopped).toBe(true)
  expect(failed({ type: 'keyRefused', message: null }).isStopped).toBe(true)
  expect(failed({ type: 'keyUnreadable', message: 'denied' }).isStopped).toBe(true)
  expect(failed({ type: 'tooMany', message: null })).toMatchObject({ isStopped: false, restsUntil: 61_000 })
  expect(failed({ type: 'timedOut' })).toMatchObject({ isStopped: false, restsUntil: 0 })
})

it('forgets the failure with the next answer, but not when nothing was asked', () => {
  const refused = failed({ type: 'keyRefused', message: null })
  expect(answered({ type: 'heldBack', why: 'secret' }, refused)).toBe(refused)
  expect(answered({ type: 'cancelled' }, refused)).toBe(refused)
  expect(answered({ type: 'nothing', ms: 300 }, refused)).toMatchObject({ isStopped: false, lastMs: 300 })
})

it('names the state in the bar', () => {
  expect(barStateOf(FRESH, false)).toBe('on')
  expect(barStateOf(failed({ type: 'timedOut' }), false)).toBe('failed')
  expect(barStateOf(failed({ type: 'timedOut' }), true)).toBe('off')
  expect(barStateOf(answered({ type: 'text', text: 'x', ms: 2000 }), false)).toBe('on')
  expect(barStateOf(answered({ type: 'text', text: 'x', ms: 2001 }), false)).toBe('slow')
  expect(barStateOf(answered({ type: 'heldBack', why: 'file' }), false)).toBe('on')
  expect(barStateOf(afterGivingUp(FRESH, 400), false)).toBe('on')
  expect(barStateOf(afterGivingUp(FRESH, 2500), false)).toBe('slow')
})
