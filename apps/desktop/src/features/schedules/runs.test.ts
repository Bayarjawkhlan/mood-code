import '@/lib/page-stub'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aPrompt, aThread } from '@/features/orchestration/fixtures'
import { sendPrompt } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { AutomationEvent, SessionEvent } from '@/lib/ipc'
import { PULSE_MS, SETTLE_DELAY_MS } from './constants'
import { lastResultOf, requestBy, requestRun, runNow, startRuns } from './runs'
import { useSchedules } from './store'
import type { Schedule, ScheduleDraft, ScheduleRun } from './types'
import {
  draftOf,
  draftProblem,
  migrateScheduleThreads,
  newDraft,
  saveEditor,
  saveSchedule,
  setAllPaused
} from './utils'

const app = vi.hoisted(() => ({
  onEvents: null as (() => void) | null,
  waiting: [] as Array<unknown>,
  onEvent: new Map<string, (event: unknown) => void>(),
  // What happened to sessions, in order.
  log: [] as Array<string>,
  cleanup: { kind: 'notMerged' },
  checkMs: 0
}))

vi.mock('@/features/notifications/utils', () => ({ notify: () => Promise.resolve(false) }))

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    onAutomationEvents: (handler: () => void) => {
      app.onEvents = handler
      return () => undefined
    },
    onScheduleFired: () => () => undefined,
    onScheduleFilesChanged: () => () => undefined,
    onAutomationStatus: () => () => undefined,
    schedulerSync: () => [],
    schedulePreview: (repeat: { cron?: string }) => {
      if (repeat.cron?.startsWith('61')) throw new Error('Not a valid pattern')
      return []
    },
    automationEventsTake: () => [...app.waiting],
    automationEventsDone: (ids: Array<string>) => {
      app.waiting = app.waiting.filter((event) => !ids.includes((event as AutomationEvent).id))
    },
    automationPrompt: (parts: { instructions: string }) => ({ text: parts.instructions, startedBy: null }),
    automationRulesClear: (id: string) => {
      app.log.push(`clear ${id}`)
    },
    scheduleFiles: () => ({ instructions: 'Check it.', proposed: null }),
    automationCheck: () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ outcome: 'passed', code: 0, output: '' }), app.checkMs)
      }),
    scheduleDir: () => '/data/s',
    scratchDir: () => '/scratch',
    gitBranches: () => ({ current: 'main', defaultBranch: 'main', branches: [] }),
    worktreeCreate: (_root: string, _id: string, branch: string) => {
      return { branch, path: '/w/run', root: '/w/run', start: 'a'.repeat(40), copied: [] }
    },
    worktreeCleanup: () => app.cleanup,
    snapshotTake: () => ({ skipped: [] }),
    sessionOpen: (request: { sessionId: string; automation?: string }, onEvent: (event: SessionEvent) => void) => {
      app.onEvent.set(request.sessionId, onEvent as (event: unknown) => void)
      app.log.push(`open ${request.automation ?? 'without rules'}`)
      return { providerSessionId: 'x', running: false, pendingStart: null }
    },
    sessionClose: () => {
      app.log.push('close')
    }
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: Array<never>) =>
          new Promise((resolve) => resolve(known[name]?.(...args) ?? null))
    }
  )
  return { ...actual, ipc }
})

const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  id: 's',
  name: 'Audit',
  description: '',
  folder: '/work/cors',
  workspace: 'checkout',
  runsOn: null,
  choice: { instanceId: 'claude', model: null, effort: null, fast: false, ultracode: false, access: 'supervised' },
  triggers: [{ id: 't', anchorAt: 0, when: { type: 'webCall' } }],
  enabled: true,
  problem: null,
  missed: { type: 'run' },
  overlap: 'wait',
  check: null,
  retries: 1,
  timeLimitMinutes: null,
  session: 'fresh',
  ifAsked: 'wait',
  tell: 'never',
  suggestImprovements: false,
  improveThreadId: null,
  unread: false,
  createdAt: 0,
  history: [],
  ...patch
})

const call = (id: string): AutomationEvent => ({
  id,
  scheduleId: 's',
  triggerId: 't',
  receivedAt: Date.now(),
  sample: false,
  event: null,
  title: null,
  text: id,
  url: null,
  reference: null,
  author: null
})

const history = () => useSchedules.getState().schedules[0]?.history ?? []

const newest = (): ScheduleRun => {
  const [run] = history()
  if (!run) throw new Error('No run')
  return run
}

const wait = (ms = 20) => vi.advanceTimersByTimeAsync(ms)

const endTurn = async (ok = true) => {
  app.onEvent.get(newest().threadId ?? '')?.({ type: 'turnDone', ok, stopped: false, costUsd: null, durationMs: null })
  await wait(SETTLE_DELAY_MS + 50)
}

let stop = () => undefined as void
let save = () => Promise.resolve()

const start = async (patch: Partial<Schedule> = {}) => {
  useSchedules.setState({ schedules: [schedule(patch)], isAllPaused: false })
  stop = startRuns(() => save())
  await wait()
}

beforeEach(() => {
  vi.useFakeTimers()
  app.waiting = []
  app.log = []
  save = () => Promise.resolve()
  useWorkspace.setState({ threads: [], projects: [] })
})

afterEach(() => {
  stop()
  vi.useRealTimers()
})

describe('events', () => {
  it('takes a call that arrives while the one before it is being saved', async () => {
    let saved = () => undefined as void
    save = () => new Promise((resolve) => (saved = resolve))
    await start()
    app.waiting.push(call('one'))
    app.onEvents?.()
    await wait()
    app.waiting.push(call('two'))
    app.onEvents?.()
    save = () => Promise.resolve()
    saved()
    await wait()
    expect(history().map((run) => run.eventId)).toEqual(['two', 'one'])
    expect(app.waiting).toEqual([])
  })

  it('tries again when the state could not be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    save = () => Promise.reject(new Error('full'))
    await start()
    app.waiting.push(call('one'))
    app.onEvents?.()
    await wait()
    expect(app.waiting).toHaveLength(1)
    save = () => Promise.resolve()
    await wait(PULSE_MS)
    expect(app.waiting).toEqual([])
    expect(history()).toHaveLength(1)
  })
})

describe('waiting runs', () => {
  const queueSecond = async () => {
    await start()
    requestRun('s', { ...requestBy('webCall'), eventId: 'one' })
    requestRun('s', { ...requestBy('webCall'), eventId: 'two' })
    await wait()
    expect(newest().status).toBe('queued')
  }

  it('hold while everything is paused and go on afterwards', async () => {
    await queueSecond()
    setAllPaused(true)
    const [, first] = history()
    app.onEvent.get(first?.threadId ?? '')?.({
      type: 'turnDone',
      ok: true,
      stopped: false,
      costUsd: null,
      durationMs: null
    })
    await wait(3 * PULSE_MS)
    expect(history().map((run) => run.status)).toEqual(['queued', 'done'])
    setAllPaused(false)
    await wait(PULSE_MS)
    expect(newest().status).toBe('running')
  })

  it('are skipped with a reason once the automation is turned off', async () => {
    await queueSecond()
    useSchedules.getState().update('s', { enabled: false })
    await wait(PULSE_MS)
    expect(newest()).toMatchObject({ status: 'skipped', reason: 'the automation was paused' })
  })

  it('hold a retry while everything is paused, and skip it when turned off', async () => {
    await start()
    requestRun('s', { ...requestBy('webCall'), eventId: 'one' })
    await wait()
    await endTurn(false)
    expect(newest()).toMatchObject({ status: 'queued' })
    setAllPaused(true)
    await wait(5 * 60_000)
    expect(newest().status).toBe('queued')
    useSchedules.getState().update('s', { enabled: false })
    await wait(PULSE_MS)
    expect(newest()).toMatchObject({ status: 'skipped', retryAt: null })
  })

  it('are not ended by their failed try while a retry gets ready', async () => {
    app.checkMs = 20_000
    await start({ check: { command: 'pnpm test', timeoutSecs: 60 } })
    runNow('s')
    await wait(20_100)
    await endTurn(false)
    const failed = newest().threadId
    await wait(60_000 + 10_000)
    expect(newest()).toMatchObject({ status: 'running', threadId: null })
    await wait(20_000)
    expect(newest().status).toBe('running')
    expect(newest().threadId).not.toBeNull()
    expect(newest().threadId).not.toBe(failed)
    app.checkMs = 0
  })

  it('still retry what the owner started, and a one-time run, of an automation that is off', async () => {
    await start({ enabled: false })
    runNow('s')
    await wait()
    await endTurn(false)
    await wait(61_000 + PULSE_MS)
    expect(newest().status).toBe('running')
    stop()

    await start({ enabled: false, triggers: [{ id: 't', anchorAt: 5, when: { type: 'once', at: 5 } }] })
    requestRun('s', requestBy('once'))
    await wait()
    await endTurn(false)
    await wait(61_000 + PULSE_MS)
    expect(newest().status).toBe('running')
  })
})

describe('a run in a worktree of its own', () => {
  const run = async (kind: string) => {
    app.cleanup = { kind }
    await start({ workspace: 'worktree' })
    runNow('s')
    await wait()
    const thread = () => useWorkspace.getState().threads.find(({ id }) => id === newest().threadId)
    const made = thread()?.worktree
    await endTurn()
    await wait()
    return { made, thread: thread() }
  }

  it('is never hidden as unused, because nothing could show or remove it later', async () => {
    const { made, thread } = await run('notMerged')
    expect(made).toMatchObject({ base: 'main', path: '/w/run', root: '/w/run' })
    expect(made?.unused).toBeUndefined()
    expect(thread?.worktree).toEqual(made)
  })

  it('leaves its file snapshots behind when it goes and the thread moves to the folder', async () => {
    const { thread } = await run('removed')
    expect(thread?.worktree).toBeUndefined()
    expect(thread?.cwd).toBe('/work/cors')
    const snapshots = thread?.items.flatMap((item) => (item.kind === 'user' ? [item.fileSnapshot.kind] : []))
    expect(snapshots).toEqual(['none'])
  })
})

it('takes an old run out of its worktree without the file snapshots', () => {
  const items = [{ ...aPrompt('Check it.'), fileSnapshot: { kind: 'turn' as const, turn: 1 } }]
  const worktree = { base: 'main', branch: 'mood/x', path: '/w/x', root: '/w/x' }
  const projectId = 'p' as ProjectId
  const old = { projectId, schedule: { scheduleId: 's', role: 'run' as const }, items }
  useSchedules.setState({ schedules: [schedule()] })
  useWorkspace.setState({
    projects: [{ id: projectId, path: '/repo' } as Project],
    threads: [aThread('moved', { ...old, worktree }), aThread('plain', old)]
  })
  migrateScheduleThreads()
  const kinds = useWorkspace
    .getState()
    .threads.map(({ cwd, items: [item] }) => [cwd, item?.kind === 'user' && item.fileSnapshot.kind])
  expect(kinds).toEqual([
    ['/repo', 'none'],
    ['/repo', 'turn']
  ])
})

describe('a cron pattern', () => {
  const withCron = (cron: string) =>
    newDraft({
      name: 'Audit',
      instructions: 'Check it.',
      triggers: [{ id: 't', when: { type: 'schedule', repeat: { type: 'custom', cron } } }]
    })

  it('needs its five parts before the draft can be saved', () => {
    for (const cron of ['', ' ', 'bad', '0 9 * *', '0 0 9 * * 1'])
      expect(draftProblem(withCron(cron), null), cron).toContain('5 parts')
    expect(draftProblem(withCron(' 0 9  * * 1-5 '), null)).toBeNull()
  })

  it('that the scheduler refuses is not saved', async () => {
    const saveWith = (cron: string) => {
      const draft = withCron(cron)
      useSchedules.setState({ schedules: [] })
      useSchedules.getState().openEditor({ scheduleId: null, isNew: true, draft, saved: draft, testRunId: null })
      return saveEditor()
    }
    await saveWith('61 9 * * 1')
    expect(useSchedules.getState().schedules).toEqual([])
    await saveWith('0 9 * * 1')
    expect(useSchedules.getState().schedules).toHaveLength(1)
  })
})

describe('always-allow rules', () => {
  it('apply again to a continued thread the owner wrote in between two runs', async () => {
    await start({ session: 'continue' })
    runNow('s')
    await wait()
    await endTurn()
    const threadId = newest().threadId ?? ''
    sendPrompt(threadId, { text: 'And?', images: [], by: 'owner' })
    await wait()
    await endTurn()
    app.log = []
    runNow('s')
    await wait()
    expect(newest().threadId).toBe(threadId)
    expect(app.log).toEqual(['close', 'open s'])
  })

  it('do not apply to a test in another place or with another access', async () => {
    await start()
    const base = draftOf(schedule(), 'Check it.')
    const test = async (patch: Partial<ScheduleDraft>) => {
      app.log = []
      requestRun('s', requestBy('test'), { ...base, ...patch })
      await wait()
      const opened = app.log.filter((entry) => entry.startsWith('open'))
      await endTurn()
      return opened
    }
    expect(await test({ name: 'Other' })).toEqual(['open s'])
    expect(await test({ folder: '/work/zerolog' })).toEqual(['open without rules'])
    expect(await test({ choice: { ...base.choice, access: 'full' } })).toEqual(['open without rules'])
  })

  it('are cleared when the place, agent or access changes, and only then', async () => {
    await start()
    const base = draftOf(schedule(), 'Check it.')
    await saveSchedule('s', { ...base, name: 'Other', choice: { ...base.choice, model: 'opus' } })
    expect(app.log).toEqual([])
    const changes: Array<Partial<ScheduleDraft>> = [
      { folder: '/work/zerolog' },
      { workspace: 'worktree' },
      { choice: { ...base.choice, access: 'full' } },
      { choice: { ...base.choice, instanceId: 'codex' } }
    ]
    for (const change of changes) {
      useSchedules.setState({ schedules: [schedule()] })
      app.log = []
      await saveSchedule('s', { ...base, ...change })
      expect(app.log).toEqual(['clear s'])
    }
  })
})

describe('lastResultOf', () => {
  it('is never what the check of a skipped run printed', () => {
    const run = (id: string, status: ScheduleRun['status'], result: string | null) =>
      ({ id, status, result }) as ScheduleRun
    const runs = [run('now', 'running', null), run('b', 'skipped', 'TOKEN=abc'), run('a', 'done', 'All good.')]
    expect(lastResultOf({ history: runs }, 'now')).toBe('All good.')
    expect(lastResultOf({ history: runs.slice(0, 2) }, 'now')).toBeNull()
  })
})
