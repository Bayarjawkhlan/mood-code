import './page-stub'
import { beforeEach, expect, it, vi } from 'vitest'
import { PERSISTED_BOTS_KEYS, botsSnapshot, useBots } from '@/features/bots/store'
import { useLayout } from '@/features/shell/store'
import type * as Ipc from './ipc'
import { hydrate, saveStateNow } from './persist'

const disk = vi.hoisted(() => ({
  calls: [] as Array<string>,
  isFull: true,
  state: { version: 7, workspace: {}, layout: { sidebarWidth: 333 } } as unknown
}))

vi.mock('./ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof Ipc>()
  const known: Record<string, () => unknown> = {
    loadState: () => disk.state,
    homeDir: () => '/home',
    keepOldState: () => {
      disk.calls.push('keep')
      if (disk.isFull) throw new Error('No space left on device')
    },
    backupState: () => disk.calls.push('moveAside'),
    saveState: () => disk.calls.push('save')
  }
  const answer = (name: string) => new Promise((resolve) => resolve(known[name]?.() ?? null))
  const ipc = new Proxy({}, { get: (_target, name: string) => () => answer(name) })
  return { ...actual, ipc }
})

beforeEach(() => {
  disk.calls = []
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

it('keeps an older state it cannot copy, and saves nothing over it until it could', async () => {
  const notice = await hydrate()
  expect(useLayout.getState().sidebarWidth).toBe(333)
  expect(notice).toContain('No space left on device')
  expect(disk.calls).toEqual(['keep'])
  await expect(saveStateNow()).rejects.toThrow('No space left')
  expect(disk.calls).toEqual(['keep', 'keep'])

  disk.isFull = false
  await Promise.all([saveStateNow(), saveStateNow()])
  await saveStateNow()
  expect(disk.calls).toEqual(['keep', 'keep', 'keep', 'save', 'save', 'save'])
})

it('saves the bots whichever part of them changes', async () => {
  expect(new Set<string>(PERSISTED_BOTS_KEYS)).toEqual(new Set(Object.keys(botsSnapshot())))
  vi.useFakeTimers()
  for (const key of PERSISTED_BOTS_KEYS) {
    disk.calls = []
    useBots.setState((state) => ({ [key]: Array.isArray(state[key]) ? [] : {} }))
    await vi.advanceTimersByTimeAsync(1000)
    expect([key, disk.calls]).toEqual([key, ['save']])
  }
  vi.useRealTimers()
})
