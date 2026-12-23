import { describe, expect, it } from 'vitest'
import { requestFrom } from '@/features/bots/caps'
import type { Thread, UserItem } from '@/features/workspace/types'
import { pickAsked, questionEndsAt, questionPrompt, questionsAsked } from './ask'
import { T0, aPrompt, aSub, aThread, link } from './fixtures'

const project = (name: string, path: string) => ({ name, path })

describe('pickAsked', () => {
  const teka = project('Teka shop', '/p/teka')
  const one = project('App', '/a/app')
  const two = project('App', '/b/app')
  const folders = { '/p/teka': 'teka', '/a/app': 'app', '/b/app': 'app-2' }
  const all = [teka, one, two]

  it('takes the folder as the Memory block writes it, or the name', () => {
    for (const wanted of ['teka', '[[teka/SOUL]]', ' Teka/SOUL ', 'TEKA SHOP'])
      expect(pickAsked(all, folders, wanted)).toEqual({ project: teka })
    expect(pickAsked(all, folders, 'app')).toEqual({ project: one })
  })

  it('names the folders when two projects share a name', () => {
    const result = pickAsked([one, two], { '/a/app': 'left', '/b/app': 'right' }, 'App')
    expect(result).toMatchObject({ refusal: expect.stringContaining('left, right') as string })
  })
})

describe('questionPrompt', () => {
  it('does without a folder in the vault', () => {
    const input = { caller: { id: 'p', title: 'Build' }, project: project('Teka', '/p/teka'), question: 'Which port?' }
    expect(questionPrompt({ ...input, folder: undefined })).not.toContain('undefined')
    expect(questionPrompt({ ...input, folder: 'teka' })).toContain('scope "teka"')
  })

  it('says that an agent reads the answer, whatever the user likes at the end of a reply', () => {
    const input = { caller: { id: 'p', title: 'Build' }, project: project('Teka', '/p/teka'), question: 'Which port?' }
    const text = questionPrompt({ ...input, folder: undefined })
    expect(text).toContain('Another agent reads your final reply, not the user')
    expect(text).toMatch(/answer only.*Leave out the greetings, sections and sign-offs/)
  })
})

const agent = { kind: 'task', threadId: 'p', title: 'P' } as const

const asked = (id: string, at: number, patch: Partial<Thread> = {}) =>
  aSub(id, {
    asks: { projectId: 'teka' as never },
    items: [aPrompt(id, { from: agent, sentAt: at })],
    ...patch
  })

describe('questionsAsked', () => {
  const typed = (at: number, patch: Partial<UserItem> = {}) =>
    aPrompt(`t${at}`, { sentAt: at, by: 'owner', typed: true, ...patch })

  it('counts over the whole tree since the last prompt somebody typed', () => {
    const root = aThread('p', { items: [typed(T0), typed(T0 + 10)] })
    const worker = aSub('w', { items: [aPrompt('w', { from: agent, sentAt: T0 + 11 })] })
    const threads = [
      root,
      worker,
      asked('old', T0 + 5),
      asked('one', T0 + 12),
      asked('two', T0 + 13, { parent: link({ threadId: 'w' }) }),
      asked('queued', 0, { items: [], queue: [{ id: 'q', text: 'x', images: [], by: 'owner', from: agent }] }),
      asked('elsewhere', T0 + 14, { parent: link({ threadId: 'other' }) })
    ]
    for (const caller of [root, worker]) expect(questionsAsked(caller, threads)).toEqual({ since: T0 + 10, count: 3 })
  })

  it('counts a second question in the same thread, and none that the user typed there', () => {
    const more = [aPrompt('a', { from: agent, sentAt: T0 + 2 }), typed(T0 + 3)]
    const root = aThread('p', { items: [typed(T0)] })
    const { items } = asked('one', T0 + 1)
    expect(questionsAsked(root, [root, asked('one', 0, { items: [...items, ...more] })])).toEqual({
      since: T0,
      count: 2
    })
  })

  it('does not start again for what Mood Code, a trigger or somebody on GitHub sends', () => {
    const own: Array<Partial<UserItem>> = [
      {},
      { wake: true },
      { handoff: true },
      { from: agent },
      { by: undefined, request: requestFrom('github', 'mallory', 'supervised') },
      { by: undefined, request: { ...requestFrom('chat', null, 'full'), asker: 'ownEvent', trigger: 'push' } }
    ]
    for (const patch of own) {
      const root = aThread('p', { items: [typed(T0), aPrompt('sent', { sentAt: T0 + 9, by: 'owner', ...patch })] })
      expect(questionsAsked(root, [root, asked('one', T0 + 1)])).toEqual({ since: T0, count: 1 })
    }
  })
})

describe('questionEndsAt', () => {
  it('is ten minutes after an agent asked, and never for what the user asks', () => {
    const running = { turnStartedAt: T0 + 5000 }
    expect(questionEndsAt(asked('a', T0, running))).toBe(T0 + 600_000)
    const resumed = [aPrompt('q', { from: agent, sentAt: T0 }), aPrompt('go on', { by: 'owner', sentAt: T0 + 5000 })]
    expect(questionEndsAt(asked('a', T0, { ...running, items: resumed }))).toBe(T0 + 600_000)
    const byUser = [...asked('a', T0).items, aPrompt('more', { by: 'owner', typed: true, sentAt: T0 + 5000 })]
    expect(questionEndsAt(asked('a', T0, { ...running, items: byUser }))).toBeNull()
    expect(questionEndsAt(asked('a', T0))).toBeNull()
    expect(questionEndsAt(aSub('w', { ...running, items: asked('a', T0).items }))).toBeNull()
  })
})
