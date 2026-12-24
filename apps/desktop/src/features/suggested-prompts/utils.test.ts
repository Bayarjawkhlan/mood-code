import '@/lib/test-page'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useJobs } from '@/features/jobs/store'
import type { Job } from '@/features/jobs/types'
import { useProviders } from '@/features/models/store'
import { aThread } from '@/features/orchestration/fixtures'
import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import { closeSession, isSessionOpen, rewindToPrompt, sendPrompt } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId, Thread } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { NextPromptGuess, ProviderInstance, SessionEvent } from '@/lib/ipc'
import type { PromptOffer } from './types'
import { cleanGuess, getsSuggestedPrompts, offerPrompts, promptsToOffer } from './utils'

type Guess = { messageId: string; answer: (guess: NextPromptGuess) => void; fail: () => void }

const app = vi.hoisted(() => ({
  onEvent: null as ((event: unknown) => void) | null,
  opened: [] as Array<boolean>,
  sent: 0,
  guesses: [] as Array<unknown>,
  stopped: 0
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    sessionOpen: (request: { options: { suggestPrompts: boolean } }, onEvent: (event: unknown) => void) => {
      app.onEvent = onEvent
      app.opened.push(request.options.suggestPrompts)
      return { providerSessionId: 'agent-session', running: false, pendingStart: null }
    },
    sessionSend: () => {
      app.sent += 1
    },
    sessionRewind: () => ({ providerSessionId: 'agent-session', running: false, pendingStart: null }),
    scratchDir: () => '/scratch',
    snapshotTake: () => ({ skipped: [] }),
    sessionGuessNextPrompt: (_id: string, messageId: string) =>
      new Promise((resolve, reject) => {
        app.guesses.push({ messageId, answer: resolve, fail: () => reject(new Error('unknown method')) })
      }),
    sessionStopGuess: () => {
      app.stopped += 1
    }
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: Array<never>) =>
          Promise.resolve().then(() => known[name]?.(...args) ?? null)
    }
  )
  return { ...actual, ipc }
})

vi.mock('@/features/notifications/utils', () => ({ notify: () => Promise.resolve(false) }))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const find = () => useWorkspace.getState().threads.find((thread) => thread.id === 't')

const load = (patch: Partial<Thread> = {}) => useWorkspace.setState({ projects: [], threads: [aThread('t', patch)] })

const event = (value: SessionEvent) => app.onEvent?.(value)

const send = async (text = 'Fix the list') => {
  app.sent = 0
  sendPrompt('t', { text, images: [], by: 'owner' })
  await vi.waitFor(() => expect(app.sent).toBe(1))
}

const end = (reply: string, { ok = true, stopped = false } = {}) => {
  event({ type: 'text', text: reply, parentToolUseId: null })
  event({ type: 'turnDone', ok, stopped, costUsd: null, durationMs: 1 })
}

const guess = (text: string) => event({ type: 'promptSuggestion', text })

const offers: Array<PromptOffer> = []
const offer = () => offerPrompts('t', isSessionOpen('t'), (next) => offers.push(next))
const offered = () => offer()?.prompts ?? null
const asked = (index: number) => app.guesses[index] as Guess

beforeEach(async () => {
  await closeSession('t')
  app.onEvent = null
  app.opened = []
  app.guesses = []
  app.stopped = 0
  offers.length = 0
  useSettings.setState(DEFAULT_SETTINGS)
  useJobs.setState({ jobs: [] })
  useProviders.setState({ instances: [] as Array<ProviderInstance> })
  load()
})

describe('the guess of Claude', () => {
  it('goes first, then the texts of the last reply', async () => {
    await send()
    end('Done. Say "commit it" to go on.')
    guess('  now fix the\u200b grid too ')
    expect(offered()).toEqual(['now fix the grid too', 'commit it'])
  })

  it('is dropped while a turn runs, and after one that failed or was stopped', async () => {
    await send()
    guess('too early')
    end('It broke. Say "try again".', { ok: false })
    guess('after a failure')
    expect(offered()).toBeNull()
    await send()
    end('Say "try again".', { ok: false, stopped: true })
    guess('after a stop')
    expect(offered()).toBeNull()
  })

  it('comes into the menu that is already open, and not into a closed one', async () => {
    await send()
    end('Say "commit it".')
    const open = offer()
    expect(open).toMatchObject({ prompts: ['commit it'], isThinking: false })
    guess('{"no": "message"}')
    expect(offers).toEqual([])
    guess('run the tests')
    expect(offers).toEqual([{ prompts: ['run the tests', 'commit it'], isThinking: false }])
    open?.stop()
    guess('and once more')
    expect(offers).toHaveLength(1)
  })

  it('goes away with the next prompt', async () => {
    await send()
    end('Done.')
    guess('commit it')
    expect(offered()).toEqual(['commit it'])
    await send('Something else')
    expect(offered()).toBeNull()
    end('Done. Say "next".')
    expect(offered()).toEqual(['next'])
  })

  it('goes away with a rewind', async () => {
    await send()
    end('Say "one".')
    await send('Second')
    end('Done.')
    guess('commit it')
    const last = find()?.items.findLast((item) => item.kind === 'user')
    await rewindToPrompt('t', last?.id ?? '', false)
    expect(offered()).toEqual(['one'])
  })
})

describe('the guess of Codex', () => {
  beforeEach(() => load({ agent: 'codex' }))

  it('is asked for by Tab and goes first when it comes', async () => {
    await send()
    end('Say "commit it".')
    await flush()
    expect(app.guesses).toHaveLength(0)
    expect(offer()).toMatchObject({ prompts: ['commit it'], isThinking: true })
    await flush()
    const prompt = find()?.items.find((item) => item.kind === 'user')
    expect(asked(0).messageId).toBe(prompt?.kind === 'user' && prompt.messageId)
    asked(0).answer({ kind: 'text', text: 'run the tests' })
    await flush()
    expect(offers).toEqual([{ prompts: ['run the tests', 'commit it'], isThinking: false }])
    expect(offer()).toMatchObject({ prompts: ['run the tests', 'commit it'], isThinking: false })
    expect(app.guesses).toHaveLength(1)
  })

  it.each([
    ['fails', () => asked(0).fail()],
    ['has none', () => asked(0).answer({ kind: 'nothing' })],
    ['answers JSON', () => asked(0).answer({ kind: 'text', text: '{"a": 1}' })]
  ])('leaves quietly when it %s, and is not asked for twice', async (_name, answer) => {
    await send()
    end('Done.')
    expect(offer()).toMatchObject({ prompts: [], isThinking: true })
    await flush()
    answer()
    await flush()
    expect(offers).toEqual([{ prompts: [], isThinking: false }])
    expect(offer()).toBeNull()
    expect(app.guesses).toHaveLength(1)
  })

  it('is stopped when the menu closes, and a late answer changes nothing', async () => {
    await send()
    end('Done.')
    offer()?.stop()
    await flush()
    expect(app.stopped).toBe(1)
    asked(0).answer({ kind: 'text', text: 'run the tests' })
    await flush()
    expect(offers).toEqual([])
    expect(offer()).toMatchObject({ prompts: [], isThinking: true })
  })

  it('is asked for again when its session was closed under it', async () => {
    await send()
    end('Done.')
    offer()
    await flush()
    asked(0).answer({ kind: 'stopped' })
    await flush()
    expect(offers).toEqual([{ prompts: [], isThinking: false }])
    expect(offer()).toMatchObject({ prompts: [], isThinking: true })
  })

  it('is not asked for while no session is open', async () => {
    await send()
    end('Say "commit it".')
    await closeSession('t')
    expect(offer()).toMatchObject({ prompts: ['commit it'], isThinking: false })
    expect(app.guesses).toHaveLength(0)
  })
})

it('offers only the texts of the reply for the other agents', async () => {
  load({ agent: 'opencode' })
  await send()
  end('Say "commit it".')
  expect(offer()).toMatchObject({ prompts: ['commit it'], isThinking: false })
})

const job = { id: 'j', threadId: 't' } as unknown as Job

describe('the threads that get suggested prompts', () => {
  it.each<[string, Partial<Thread>]>([
    ['a bot chat', { bot: { botId: 'b', role: 'chat' } }],
    ['a look around', { bot: { botId: 'b', role: 'look' } }],
    ['a reviewer', { helper: { role: 'review', jobId: 'j' } }],
    ['a planner', { helper: { role: 'plan', jobId: 'j' } }],
    ['an automation', { schedule: { scheduleId: 's', role: 'run' } }],
    ['a thread on a remote environment', { environmentId: 'e' }],
    ['a thread that runs on one', { runsOn: 'e' }],
    ['an answer to another project', { asks: { projectId: 'p' as ProjectId } }],
    ['a sub-thread', { parent: { threadId: 'x' } as unknown as Thread['parent'] }]
  ])('%s does not', (_name, patch) => {
    const thread = aThread('t', patch)
    expect(getsSuggestedPrompts(thread)).toBe(false)
  })

  it('a job does not, and a plain thread does', () => {
    expect(getsSuggestedPrompts(aThread('t'))).toBe(true)
    useJobs.setState({ jobs: [job] })
    expect(getsSuggestedPrompts(aThread('t'))).toBe(false)
    expect(getsSuggestedPrompts(aThread('other'))).toBe(true)
  })

  it('opens the session with the flag, and again without it once the setting is off', async () => {
    await send()
    end('Say "commit it".')
    guess('run the tests')
    expect(app.opened).toEqual([true])
    useSettings.setState({ suggestPrompts: false })
    expect(offered()).toBeNull()
    await send()
    expect(app.opened).toEqual([true, false])
    end('Say "commit it".')
    guess('run the tests')
    useSettings.setState({ suggestPrompts: true })
    expect(offered()).toEqual(['commit it'])
  })
})

it('cleans a guess and drops what is no message', () => {
  expect(cleanGuess(' run\u0007 the\r\ntests\u202e ', 'Fix it')).toBe('run the\ntests')
  expect(cleanGuess('a'.repeat(1000), '')).toHaveLength(1000)
  expect(cleanGuess('a'.repeat(1001), '')).toBeNull()
  for (const none of ['', '  \u200b ', '{"next": "run"}', '["run"]', '{"cut": "of', '```json\n{"a": 1}\n```']) {
    expect(cleanGuess(none, 'Fix it')).toBeNull()
  }
  expect(cleanGuess('fix  the list', 'Fix the list.')).toBeNull()
  expect(cleanGuess('[Login] fix the list', 'Fix the list.')).toBe('[Login] fix the list')
})

it('offers each prompt once and five at most', () => {
  expect(promptsToOffer('Commit it.', ['commit it', 'Wait', 'wait!'])).toEqual(['Commit it.', 'Wait'])
  expect(promptsToOffer(null, ['a', 'b', 'c', 'd', 'e', 'f'])).toEqual(['a', 'b', 'c', 'd', 'e'])
  expect(promptsToOffer('g', ['a', 'b', 'c', 'd', 'e', 'f'])).toEqual(['g', 'a', 'b', 'c', 'd'])
})
