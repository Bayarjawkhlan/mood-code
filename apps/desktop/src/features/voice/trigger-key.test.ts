import { describe, expect, it, vi } from 'vitest'
import type { Command } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { NOTHING_RECORDED, parseTriggerKey, recordKey, shortcutsWith } from './trigger-key'

vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))

const press = (...events: Array<string>) => {
  let recording = NOTHING_RECORDED
  let answer = recordKey(recording, { type: 'keyup', code: '' })
  for (const event of events) {
    answer = recordKey(recording, { type: event.startsWith('-') ? 'keyup' : 'keydown', code: event.replace('-', '') })
    if (answer.type !== 'waiting') return answer
    ;({ recording } = answer)
  }
  return answer
}

describe('recordKey', () => {
  it('takes one modifier that is pressed and let go alone', () => {
    expect(press('AltRight')).toMatchObject({ type: 'waiting', hasWrongKey: false })
    expect(press('AltRight', '-AltRight')).toEqual({ type: 'recorded', key: 'AltRight' })
    expect(press('ControlLeft', 'AltRight', '-ControlLeft')).toEqual({ type: 'recorded', key: 'AltRight' })
  })

  it('says no to other keys and goes on', () => {
    expect(press('KeyA')).toMatchObject({ hasWrongKey: true })
    expect(press('AltRight', 'KeyA', '-KeyA')).toMatchObject({ type: 'waiting', hasWrongKey: true })
    expect(press('ShiftLeft', '-ShiftLeft', 'MetaRight', '-MetaRight')).toEqual({ type: 'recorded', key: 'MetaRight' })
  })

  it('ends on Escape', () => {
    expect(press('AltRight', 'Escape')).toEqual({ type: 'cancelled' })
  })
})

describe('parseTriggerKey', () => {
  it('falls back to the default for anything it does not know', () => {
    expect(parseTriggerKey('MetaRight')).toBe('MetaRight')
    for (const value of [undefined, null, 'KeyA', 'toString', 3]) expect(parseTriggerKey(value)).toBe('default')
  })
})

describe('shortcutsWith', () => {
  const command = (id: string, binding: string | null): Command => ({
    id,
    title: id,
    category: 'General',
    when: 'always',
    defaultKeys: binding === null ? null : keys(binding),
    run: () => {}
  })
  const commands = [command('one', 'Alt+KeyA'), command('two', 'Meta+KeyK Alt+KeyB'), command('three', null)]

  it('names the shortcuts held with the same modifier, in either step and with the user’s own keys', () => {
    const ids = (overrides = {}) => shortcutsWith('AltRight', commands, overrides).map(({ id }) => id)
    expect(ids()).toEqual(['one', 'two'])
    expect(ids({ one: null, three: 'Alt+Meta+KeyN' })).toEqual(['two', 'three'])
    expect(shortcutsWith('ControlRight', commands, {})).toEqual([])
  })
})
