import { describe, expect, it } from 'vitest'
import {
  migrateNotificationMode,
  pluginNoticeTitle,
  pushOf,
  shouldNotify,
  threadsNeedingInput,
  turnEndEvent
} from './rules'
import type { NotifyRules } from './types'

const DEFAULTS: NotifyRules = {
  notifyFinished: true,
  notifyNeedsInput: true,
  notifyFailed: true,
  notifyUsageLimit: true,
  notifyTerminalBell: false,
  notifyOnlyInBackground: true,
  notifySkipShownThread: false
}

const background = { isWindowFocused: false, isTargetShown: false }
const focused = { isWindowFocused: true, isTargetShown: false }

describe('shouldNotify', () => {
  it('notifies each switched-on event while Mood Code is in the background', () => {
    expect(shouldNotify('finished', DEFAULTS, background)).toBe(true)
    expect(shouldNotify('needsInput', DEFAULTS, background)).toBe(true)
    expect(shouldNotify('failed', DEFAULTS, background)).toBe(true)
    expect(shouldNotify('usageLimit', DEFAULTS, background)).toBe(true)
  })

  it('leaves out an event whose switch is off', () => {
    expect(shouldNotify('terminalBell', DEFAULTS, background)).toBe(false)
    expect(shouldNotify('finished', { ...DEFAULTS, notifyFinished: false }, background)).toBe(false)
    expect(shouldNotify('failed', { ...DEFAULTS, notifyFailed: false }, background)).toBe(false)
  })

  it('stays quiet while the window is focused, unless background-only is off', () => {
    expect(shouldNotify('finished', DEFAULTS, focused)).toBe(false)
    expect(shouldNotify('finished', { ...DEFAULTS, notifyOnlyInBackground: false }, focused)).toBe(true)
  })

  it('skips the thread on screen only when asked to', () => {
    const shown = { isWindowFocused: false, isTargetShown: true }
    expect(shouldNotify('finished', DEFAULTS, shown)).toBe(true)
    expect(shouldNotify('finished', { ...DEFAULTS, notifySkipShownThread: true }, shown)).toBe(false)
  })

  it('rings for a terminal out of sight but not for the one in front of you', () => {
    const rules = { ...DEFAULTS, notifyTerminalBell: true, notifyOnlyInBackground: false }
    expect(shouldNotify('terminalBell', rules, focused)).toBe(true)
    expect(shouldNotify('terminalBell', rules, { isWindowFocused: true, isTargetShown: true })).toBe(false)
    expect(shouldNotify('terminalBell', rules, { isWindowFocused: false, isTargetShown: true })).toBe(true)
  })
})

describe('turnEndEvent', () => {
  it('tells a finished turn, a failure and a usage limit apart', () => {
    expect(turnEndEvent('done', false)).toBe('finished')
    expect(turnEndEvent('failed', false)).toBe('failed')
    expect(turnEndEvent('failed', true)).toBe('usageLimit')
  })
})

describe('migrateNotificationMode', () => {
  it('turns every agent event off for the old Off mode', () => {
    expect(migrateNotificationMode({ notifications: 'off' })).toEqual({
      notifyFinished: false,
      notifyNeedsInput: false,
      notifyFailed: false,
      notifyUsageLimit: false
    })
  })

  it('keeps the defaults for In background and drops background-only for Always', () => {
    expect(migrateNotificationMode({ notifications: 'background' })).toEqual({})
    expect(migrateNotificationMode({ notifications: 'always' })).toEqual({ notifyOnlyInBackground: false })
  })

  it('reads the older on/off switch', () => {
    expect(migrateNotificationMode({ notifySystem: false })).toMatchObject({ notifyFinished: false })
    expect(migrateNotificationMode({})).toEqual({})
  })

  it('leaves settings saved by the new section alone', () => {
    expect(migrateNotificationMode({ notifications: 'off', notifyOnlyInBackground: true })).toEqual({})
  })
})

describe('pushOf', () => {
  it('tells a phone about threads and jobs, never about a terminal', () => {
    const target = { kind: 'thread', threadId: 't1' } as const
    expect(pushOf('needsInput', target)).toEqual({ event: 'needsInput', target: { type: 'thread', threadId: 't1' } })
    expect(pushOf('finished', { kind: 'jobs' })).toEqual({ event: 'finished', target: { type: 'jobs' } })
    expect(pushOf('terminalBell', target)).toBeNull()
    expect(pushOf('finished', { kind: 'terminal', tabId: 'x' })).toBeNull()
  })
})

describe('threadsNeedingInput', () => {
  it('counts a thread once across approvals and questions', () => {
    expect(threadsNeedingInput({ a: [1], b: [] }, { a: [2], c: [3] })).toBe(2)
    expect(threadsNeedingInput({}, {})).toBe(0)
  })
})

it('leads a notice of a plugin with the name of the plugin', () => {
  expect(pluginNoticeTitle('Todo list', 'Mood Code needs your password')).toBe(
    'Todo list: Mood Code needs your password'
  )
})
