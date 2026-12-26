import '@/lib/page-stub'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot, Trigger } from '@/lib/ipc'
import type * as Ipc from '@/lib/ipc'
import { keepFileDraft, makeBotFolder, saveFileDraft } from './file-drafts'
import { hydrateBots } from './hydrate'
import { addItem, deleteItem } from './items'
import { botsSnapshot, useBots } from './store'
import { draftOfForm, isNewKey, isSameForm, pinnedRepository, triggerForm, triggerKey } from './trigger-form'

const disk = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  whileWriting: () => {},
  isBroken: false
}))

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    botsList: () => [],
    botsReadFile: (_id: string, name: string) => disk.files[name] ?? '',
    botsWriteFile: (_id: string, name: string, text: string, base: string | null) => {
      if (base !== null && base !== disk.files[name]) throw new Error(`${name} changed on disk`)
      disk.whileWriting()
      disk.files[name] = text
    },
    botsFolderRestore: () => {
      if (disk.isBroken) throw new Error('No space left')
      disk.files = { 'SOUL.md': '# Moss\n\n' }
    }
  }
  const answer = (name: string, args: Array<never>) => new Promise((resolve) => resolve(known[name]?.(...args) ?? null))
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: Array<never>) =>
          answer(name, args)
    }
  )
  return { ...actual, ipc }
})

const bot = { id: 'b1', name: 'Moss', handle: 'moss', accessOwner: 'auto', github: { repos: ['acme/shop'] } } as Bot

const drafts = () => useBots.getState().fileDrafts

beforeEach(() => {
  disk.files = { 'SOUL.md': 'old' }
  disk.whileWriting = () => {}
  disk.isBroken = false
  useBots.setState({ fileDrafts: {}, triggerDrafts: {} })
})

describe('an unsaved edit of a bot file', () => {
  it('stays until it is saved, also over a restart', async () => {
    keepFileDraft('b1', 'SOUL.md', 'old', 'new')
    const state = JSON.parse(JSON.stringify(botsSnapshot())) as unknown
    useBots.setState({ fileDrafts: {} })
    hydrateBots(state)
    expect(drafts()).toEqual({ b1: { 'SOUL.md': { base: 'old', text: 'new' } } })

    expect(await saveFileDraft('b1', 'SOUL.md', false)).toBe('new')
    expect(disk.files['SOUL.md']).toBe('new')
    expect(drafts()).toEqual({})
  })

  it('is gone once the text is what the file has', () => {
    keepFileDraft('b1', 'SOUL.md', 'old', 'olds')
    keepFileDraft('b1', 'SOUL.md', 'old', 'old')
    expect(drafts()).toEqual({})
  })

  it('keeps what was typed while it was being saved', async () => {
    keepFileDraft('b1', 'SOUL.md', 'old', 'new')
    disk.whileWriting = () => keepFileDraft('b1', 'SOUL.md', 'old', 'newer')
    await saveFileDraft('b1', 'SOUL.md', false)
    expect(drafts()).toEqual({ b1: { 'SOUL.md': { base: 'new', text: 'newer' } } })
  })

  it('never writes over a file that changed, and stays', async () => {
    keepFileDraft('b1', 'SOUL.md', 'old', 'new')
    disk.files['SOUL.md'] = 'the bot wrote this'
    await expect(saveFileDraft('b1', 'SOUL.md', false)).rejects.toThrow('changed on disk')
    expect(drafts().b1?.['SOUL.md']?.text).toBe('new')
    await saveFileDraft('b1', 'SOUL.md', true)
    expect(disk.files['SOUL.md']).toBe('new')
  })

  it('goes on in a new folder, and is untouched when that fails', async () => {
    keepFileDraft('b1', 'SOUL.md', 'old', 'new')
    disk.isBroken = true
    await makeBotFolder(bot)
    expect(drafts().b1?.['SOUL.md']).toEqual({ base: 'old', text: 'new' })
    disk.isBroken = false
    await makeBotFolder(bot)
    expect(drafts().b1?.['SOUL.md']).toEqual({ base: '# Moss\n\n', text: 'new' })
  })
})

describe('an unsaved edit of a trigger', () => {
  const trigger: Trigger = {
    id: 't1',
    name: 'Triage',
    when: { type: 'schedule', repeat: { type: 'weekdays', hour: 9, minute: 0 } },
    prompt: 'Go.',
    workIn: { type: 'chat' },
    access: 'auto',
    enabled: true,
    overlap: 'skip',
    retries: 0,
    proposal: null,
    pullRequestsIn: null,
    anchorAt: 0,
    createdAt: 0
  }

  it('starts as the trigger is saved', () => {
    const { id: _id, proposal: _proposal, pullRequestsIn: _in, anchorAt: _at, createdAt: _made, ...draft } = trigger
    expect(draftOfForm(triggerForm(bot, trigger, null), 'rs/cors')).toEqual({
      ...draft,
      opensPullRequests: false,
      pullRequestsIn: null
    })
    const inSlack = { type: 'slack' as const, channels: [{ id: 'C1ENG', name: 'eng' }] }
    const opens = {
      ...trigger,
      when: inSlack,
      workIn: { type: 'worktree' as const, projectId: 'p1' },
      pullRequestsIn: 'rs/cors'
    }
    const opened = triggerForm(bot, opens, null)
    expect(draftOfForm(opened, 'rs/cors')).toMatchObject({
      when: inSlack,
      opensPullRequests: true,
      pullRequestsIn: 'rs/cors'
    })
    expect(pinnedRepository(opens, opened)).toBe('rs/cors')
    expect(pinnedRepository(opens, { workIn: { type: 'worktree', projectId: 'another' } })).toBeNull()
    const form = triggerForm(bot, trigger, null)
    expect(isSameForm({ ...form, ...{ name: 'Triage' } }, form)).toBe(true)
    expect(isSameForm({ ...form, prompt: 'Stop.' }, form)).toBe(false)
  })

  it('comes back after a restart, also half filled in', () => {
    const form = {
      ...triggerForm(bot, null, null),
      name: 'Red main',
      whenKind: 'github' as const,
      github: { type: 'github' as const, event: 'ciFailed' as const, repos: [], filters: [] }
    }
    useBots.getState().setTriggerDraft('b1', 'new', form)
    useBots.getState().setTriggerDraft('b1', 't1', { prompt: 'Stop.' })
    const state = JSON.parse(JSON.stringify(botsSnapshot())) as unknown
    useBots.setState({ triggerDrafts: {} })
    hydrateBots(state)
    expect(useBots.getState().triggerDrafts).toEqual({ b1: { new: form, t1: { prompt: 'Stop.' } } })
  })

  it('leaves out what a broken state holds', () => {
    hydrateBots({
      fileDrafts: { b1: { 'SOUL.md': { text: 1 } }, b2: 3 },
      triggerDrafts: { b1: { new: { name: 7, access: 'root', retries: 99, workIn: { type: 'checkout' } } } }
    })
    expect(useBots.getState().fileDrafts).toEqual({})
    expect(useBots.getState().triggerDrafts).toEqual({})
  })

  it('is kept apart for a new trigger, one from a starter and a saved one', () => {
    const starter = { name: 'CI failed', when: { type: 'github' as const, event: 'ciFailed' as const }, prompt: 'Fix.' }
    const keys = [triggerKey(null, null), triggerKey(null, starter), triggerKey(trigger, null)]
    expect(new Set(keys).size).toBe(3)
    expect(keys.map(isNewKey)).toEqual([true, true, false])
  })

  it('goes with its bot', () => {
    useBots.getState().setTriggerDraft('b1', 'new', { name: 'x' })
    keepFileDraft('b1', 'SOUL.md', 'old', 'new')
    useBots.getState().forget('b1')
    expect([useBots.getState().fileDrafts, useBots.getState().triggerDrafts]).toEqual([{}, {}])
  })
})

it('puts a deleted board item back where it was, once', () => {
  useBots.setState({ items: [] })
  const add = (botId: string, title: string) => {
    const item = addItem({ botId, title, by: 'owner' })
    if (!item) throw new Error('The board is full')
    return item
  }
  const third = add('b1', 'third')
  const second = add('b1', 'second')
  add('b2', 'other')
  add('b1', 'first')
  const titles = () => useBots.getState().items.flatMap((item) => (item.botId === 'b1' ? [item.title] : []))

  const undo = deleteItem('b1', second.id)
  const undoLast = deleteItem('b1', third.id)
  expect(titles()).toEqual(['first'])
  undoLast()
  undo()
  undo()
  expect(titles()).toEqual(['first', 'second', 'third'])
})
