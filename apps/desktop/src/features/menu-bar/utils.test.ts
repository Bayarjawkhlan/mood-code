import '@/lib/test-page'
import { describe, expect, it } from 'vitest'
import type { Command, FocusContext, KeyOverrides } from '@/features/shortcuts/types'
import { keys, singleStep } from '@/features/shortcuts/utils'
import { replaysKeys } from './utils'

const command = (id: string, when: Command['when']): Command => ({
  id,
  title: id,
  category: 'Thread',
  defaultKeys: keys('Meta+KeyF'),
  when,
  run: () => undefined
})

describe('Edit → Find', () => {
  const commands = { editor: command('editor', 'editor'), thread: command('thread', 'thread') }
  const both = Object.values(commands)
  const replays = (key: string, overrides: KeyOverrides, chain: ReadonlyArray<FocusContext>) => {
    const combo = singleStep(keys(key))
    return combo && replaysKeys(combo, both, commands, overrides, chain)
  }

  it('replays the key where it means something', () => {
    expect(replays('Meta+KeyF', {}, ['editor'])).toBe(true)
    expect(replays('Meta+KeyF', {}, ['composer', 'thread'])).toBe(true)
  })

  it('runs the command of the focus once either was rebound', () => {
    expect(replays('Meta+KeyF', { thread: keys('Meta+KeyG') }, ['thread'])).toBe(false)
    expect(replays('Meta+KeyF', { thread: keys('Meta+KeyG') }, ['editor'])).toBe(true)
    expect(replays('Meta+KeyG', { editor: keys('Meta+KeyG') }, ['thread'])).toBe(false)
  })

  it('leaves the key to a place neither command is for', () => {
    expect(replays('Meta+KeyF', {}, ['terminal'])).toBe(true)
  })
})
