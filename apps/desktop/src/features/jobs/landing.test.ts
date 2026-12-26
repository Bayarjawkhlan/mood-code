import '@/lib/page-stub'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviders } from '@/features/models/store'
import { watchOrchestration } from '@/features/orchestration/utils'
import { closeSession, watchLimitResumes } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { ProviderInstance, SessionEvent, ThreadToolCall, ThreadToolReply } from '@/lib/ipc'
import { hydrate, saveStateNow } from '@/lib/persist'
import { jobActions } from './actions'
import { FakeGit } from './fake-git'
import { P1, aRequest, queued } from './fixtures'
import { whyNotAlone } from './land'
import {
  askToLand,
  askToLandNight,
  cancelLandNight,
  cancelLanding,
  landAll,
  landRulesOf,
  landingBase,
  leaveMerged,
  letAgentMerge,
  lookBeforeAll,
  readyToLand,
  undoMerge
} from './landing'
import { changeJob } from './now'
import { dropBranch, pauseJob, refreshNow, reopenJob, takeAsIs, takeOffQueue, watchJobs } from './runner'
import { planSeveral, stoppersOf } from './several'
import { useJobs } from './store'
import { startJobTools } from './tools'
import type { Job, JobView, LandMode, LandShown, Night } from './types'
import { queueSeveral, severalWorld } from './utils'

// Some tests play two days of the app, which takes a busy machine longer than the usual 5 seconds.
vi.setConfig({ testTimeout: 30_000 })

const ROOT = '/code/p1'

const MINUTE = 60_000

const DAY = 24 * 60 * MINUTE

const toasts = vi.hoisted(() => [] as Array<string>)

vi.mock('sonner', () => {
  const toast = (text: string) => toasts.push(text)
  return { toast: Object.assign(toast, { error: toast, success: toast, dismiss: () => undefined }) }
})

type Judge = (files: Readonly<Record<string, string>>, threadId: string) => boolean

const app = vi.hoisted(() => ({
  git: null as unknown as FakeGit,
  onCall: null as ((call: ThreadToolCall) => void) | null,
  sessions: new Map<string, (event: SessionEvent) => void>(),
  working: new Set<string>(),
  replies: new Map<number, (reply: ThreadToolReply) => void>(),
  sent: [] as Array<{ threadId: string; text: string }>,
  reads: new Map<string, string>(),
  saved: null as unknown,
  limitDue: null as ((threadId: string) => void) | null,
  told: [] as Array<string>,
  checked: [] as Array<string>,
  passedCheck: new Set<string>(),
  passedReview: new Set<string>(),
  check: (() => true) as Judge,
  review: (() => true) as Judge,
  // What the pretend agent writes for a prompt; null stays at work.
  write: null as ((threadId: string, text: string, path: string) => boolean) | null,
  // The app goes away at this call: before it is carried out, or after.
  // Somebody does something at this very moment.
  before: null as ((call: string) => void) | null,
  dieAt: null as { call: string; when: 'before' | 'during' | 'after'; isDead: boolean } | null
}))

const FOREVER = new Promise<never>(() => undefined)

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    loadState: () => (app.saved === null ? null : structuredClone(app.saved)),
    saveState: (state: unknown) => {
      app.saved = JSON.parse(JSON.stringify(state)) as unknown
    },
    homeDir: () => '/Users/me',
    threadsAttach: (onCall: (call: ThreadToolCall) => void) => {
      app.onCall = onCall
    },
    threadsReply: (callId: number, reply: ThreadToolReply) => {
      app.replies.get(callId)?.(reply)
      return true
    },
    gitStatus: () => ({ isRepo: true, problem: null, branch: 'main', files: [] }),
    gitDiffSummary: () => ({ base: 'main', added: 0, removed: 0, files: 0 }),
    limitResumeSet: (threadId: string, resetsAt: number) => {
      setTimeout(() => app.limitDue?.(threadId), resetsAt - Date.now())
      return resetsAt
    },
    onLimitResumeDue: (handler: (threadId: string) => void) => {
      app.limitDue = handler
      return () => undefined
    },
    worktreeCleanup: () => ({ kind: 'notMerged' }),
    scratchDir: (id: string) => `/scratch/${id}`,
    jobReviewOpen: (threadId: string, _folder: string, commits: [string, string]) => {
      app.reads.set(threadId, commits[1])
      return { diff: { path: '/x.diff', isCut: false }, folder: `/clean/${threadId}`, attached: [] }
    },
    jobCheckRun: async (_id: string, _folder: string, _command: string, _secs: number, commit: Ipc.CheckedCommit) => {
      app.checked.push(commit.commit)
      await new Promise((resolve) => setTimeout(resolve, MINUTE))
      const isGood = app.check(app.git.get(commit.commit).files, '')
      if (isGood) app.passedCheck.add(commit.commit)
      return { outcome: isGood ? 'passed' : 'failed', code: isGood ? 0 : 1, output: '', isCut: false, durationMs: 1 }
    },
    sessionOpen: (request: { sessionId: string }, onEvent: (event: SessionEvent) => void) => {
      app.sessions.set(request.sessionId, onEvent)
      return { providerSessionId: 'x', running: false, pendingStart: null }
    },
    sessionSend: (threadId: string, _id: string, text: string) => {
      if (app.working.has(threadId)) throw new Error(`Two turns in ${threadId}`)
      app.working.add(threadId)
      app.sent.push({ threadId, text })
      act(threadId, text)
    },
    sessionInterrupt: (threadId: string) => endTurn(threadId, 'stopped')
  }
  const dies = (call: string, when: 'before' | 'during' | 'after') => {
    if (app.dieAt?.call !== call || app.dieAt.when !== when) return app.dieAt?.isDead === true
    app.dieAt.isDead = true
    return true
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        async (...args: Array<never>) => {
          app.before?.(name)
          if (dies(name, 'before')) return FOREVER
          if (dies(name, 'during')) {
            // Git had written the files and not yet moved the branch.
            const [, target = '', from = '', commit = ''] = args as Array<string>
            app.git.moveFilesOnly(target, name === 'jobLandUndo' ? from : commit)
            return FOREVER
          }
          const command = known[name] ?? (app.git.commands as Record<string, (...args: Array<never>) => unknown>)[name]
          const result = await command?.(...args)
          return dies(name, 'after') ? FOREVER : (result ?? null)
        }
    }
  )
  return { ...actual, ipc }
})

vi.mock('@/features/notifications/utils', () => ({
  notify: ({ title }: { title: string }) => {
    app.told.push(title)
    return Promise.resolve(false)
  }
}))

const endTurn = (threadId: string, how: 'done' | 'failed' | 'stopped' = 'done') => {
  if (!app.working.delete(threadId)) return
  app.sessions.get(threadId)?.({
    type: 'turnDone',
    ok: how === 'done',
    stopped: how === 'stopped',
    costUsd: 0.1,
    durationMs: null
  })
}

let nextCall = 0

const callTool = (threadId: string, tool: ThreadToolCall['tool'], args: unknown) => {
  nextCall += 1
  const callId = nextCall
  const reply = new Promise<ThreadToolReply>((resolve) => app.replies.set(callId, resolve))
  app.onCall?.({ callId, threadId, tool, args })
  return reply
}

const threads = () => useWorkspace.getState().threads

const act = (threadId: string, text: string) => {
  const session = app.sessions.get(threadId)
  const later = (run: () => void) =>
    setTimeout(() => {
      if (app.working.has(threadId) && app.sessions.get(threadId) === session) run()
    }, 5 * MINUTE)
  const thread = threads().find(({ id }) => id === threadId)
  const read = app.reads.get(threadId)
  if (thread?.helper && read !== undefined)
    later(() => {
      const isGood = app.review(app.git.get(read).files, threadId)
      if (isGood) app.passedReview.add(read)
      const findings = isGood ? [] : [{ severity: 'serious', file: null, line: null, text: 'No' }]
      const answer = { verdict: isGood ? 'pass' : 'changes', summary: 'Read it', findings }
      void callTool(threadId, 'job_review', answer).then(() => endTurn(threadId))
    })
  else
    later(() => {
      if (app.write?.(threadId, text, thread?.worktree?.path ?? '') === false) return
      void callTool(threadId, 'job_hand_in', { summary: 'Built it' }).then(() => endTurn(threadId))
    })
}

// By default each job writes a file of its own name, and resolves a conflict by keeping both sides.
const writes = (threadId: string, text: string, path: string) => {
  const { git } = app
  const title = threads().find(({ id }) => id === threadId)?.title ?? ''
  const [name = '', ...paths] = title.split(' ')
  const onto = /git merge (\w+)/.exec(text)?.[1]
  if (onto !== undefined) {
    const { branch } = git.worktree(path)
    const { files, conflicts } = git.merged(git.tip(branch), onto)
    const both = Object.fromEntries(conflicts.map((file) => [file, `${git.get(onto).files[file]}+${name}`]))
    git.branches.set(branch, git.add([git.tip(branch), onto], { ...files, ...both }))
    git.worktrees.set(path, { branch, files: git.filesOn(branch) })
    return true
  }
  git.write(path, Object.fromEntries((paths.length > 0 ? paths : [`${name}.ts`]).map((file) => [file, name])))
  return true
}

const project = { id: P1, name: 'p1', path: ROOT } as unknown as Project

const account = { id: 'claude:default', kind: 'claude', enabled: true, displayName: 'Claude' }

const settle = (ms = 2_500) => vi.advanceTimersByTimeAsync(ms)

const jobsNow = () => useJobs.getState().jobs

const must = (id: string): Job => {
  const job = jobsNow().find((candidate) => candidate.id === id)
  if (!job) throw new Error(`No job ${id}`)
  return job
}

const placeOf = (id: string) => {
  refreshNow()
  const view = useJobs.getState().views.get(id)
  return [view?.group, view?.reason?.kind ?? null]
}

const threadOf = (id: string): Thread => {
  const thread = threads().find((candidate) => candidate.id === must(id).threadId)
  if (!thread) throw new Error(`Job ${id} has no thread`)
  return thread
}

let stops: Array<() => void> = []

const open = () => {
  useProviders.setState({ instances: [account as unknown as ProviderInstance], load: () => Promise.resolve() })
  stops = [watchOrchestration(), watchLimitResumes(), startJobTools() ?? (() => undefined), watchJobs(saveStateNow)]
}

const close = () => {
  for (const stop of stops) stop()
  stops = []
  for (const id of app.sessions.keys()) closeSession(id)
  app.sessions.clear()
  app.working.clear()
}

const COMMAND = { command: 'pnpm test', minutes: 20, confirmedAt: 1 }

const start = async (mode: LandMode, jobs: Array<Job>, minutes = 40) => {
  useWorkspace.setState({ threads: [], projects: [project] })
  useJobs.setState({ jobs, isPaused: false, limits: { total: 3, perProject: 3 }, views: new Map() })
  useJobs.setState({ landModes: { [P1]: mode }, checks: { [P1]: COMMAND }, checksAtOnce: 2 })
  open()
  await settle(minutes * MINUTE)
}

const restart = async () => {
  app.dieAt = null
  close()
  useWorkspace.setState({ threads: [], projects: [] })
  useJobs.setState({ jobs: [], nights: [], tidies: [], merges: {}, landModes: {}, views: new Map() })
  await hydrate()
  open()
}

const job = (id: string, wave = 1, title = id) => queued(id, wave, { title, recipe: 'standard' })

const night = () => {
  const found = useJobs.getState().nights[0]
  if (!found) throw new Error('No landing branch')
  return found
}

const treeOn = (files: Readonly<Record<string, string>>): string => {
  const at = '/wt/look'
  app.git.worktrees.set(at, { branch: 'main', files })
  const { tree } = app.git.commands.jobChanges(at, app.git.tip('main'))
  app.git.worktrees.delete(at)
  return tree ?? ''
}

// What a look at this moment shows.
const shownOf = (id: string): LandShown => {
  const path = threadOf(id).worktree?.path
  const branch = must(id).work?.branch ?? ''
  const [live, committed] = [treeOn(app.git.worktree(path ?? '').files), treeOn(app.git.filesOn(branch))]
  return { commit: live === committed ? app.git.tip(branch) : null, tree: live }
}

const mergeNow = (id: string, { isAsIs }: { isAsIs: boolean }) => askToLand(id, { isAsIs, shown: shownOf(id) })

const mergeAll = (ids: Array<string>) => landAll(ids, new Map(ids.map((id) => [id, shownOf(id)])))

const mergeNight = (landing: Night, { isAsIs }: { isAsIs: boolean }) =>
  askToLandNight(landing, {
    isAsIs,
    shown: { commit: app.git.tip(landing.branch), tree: treeOn(app.git.filesOn(landing.branch)) }
  })

// Nothing ever lands that a check and a review did not both let through on the very commit.
const expectOnlyPassed = () => {
  for (const { to } of app.git.moves)
    expect([to, app.passedCheck.has(to), app.passedReview.has(to)]).toEqual([to, true, true])
}

const expectNothingLost = () => {
  const reachable = new Set([...app.git.branches.values()].flatMap((id) => [...app.git.ancestors(id)]))
  expect([...app.git.commits.keys()].filter((id) => !reachable.has(id))).toEqual([])
}

let isHydrated = false

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-23T22:00:00'))
  if (!isHydrated) await hydrate()
  isHydrated = true
  app.git = new FakeGit({ 'a.txt': '1' })
  app.write = writes
  app.check = () => true
  app.review = () => true
  app.dieAt = null
  app.before = null
  app.sent.length = 0
  app.told.length = 0
  app.checked.length = 0
  toasts.length = 0
  useJobs.setState({ nights: [], tidies: [], merges: {}, landModes: {} })
})

afterEach(async () => {
  app.dieAt = null
  app.before = null
  close()
  useJobs.setState({ jobs: [], views: new Map() })
  useWorkspace.setState({ threads: [] })
  await vi.advanceTimersByTimeAsync(2_000)
  vi.useRealTimers()
})

describe('merging by a click', () => {
  it('waits for it, takes in what the base got meanwhile, checks again and moves the base', async () => {
    await start('ask', [job('a')])
    expect(placeOf('a')).toEqual(['toReview', 'handedIn'])
    expect(app.git.moves).toEqual([])
    app.git.commitOn('main', { 'owner.txt': 'mine' })
    const checksBefore = app.checked.length
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE / 2)
    expect(must('a').phase.kind).toBe('running')
    expect(app.git.moves).toEqual([])
    await settle(15 * MINUTE)
    expect(app.checked).toHaveLength(checksBefore + 1)
    expect(app.git.filesOn('main')).toEqual({ 'a.txt': '1', 'a.ts': 'a', 'owner.txt': 'mine' })
    expect(must('a').phase).toMatchObject({ kind: 'finished', how: 'merged' })
    expect(threadOf('a').settledAt).not.toBeNull()
    expect(must('a').review?.verdict).toBe('pass')
    expect(toasts.at(-1)).toBe('Merged into main')
    expectOnlyPassed()
  })

  it('lands work nothing vouches for only as it is', async () => {
    app.check = () => false
    await start('ask', [job('a')], 60)
    expect(placeOf('a')).toEqual(['needsYou', 'checkFailed'])
    takeAsIs('a')
    mergeNow('a', { isAsIs: false })
    await settle()
    expect(app.git.moves).toEqual([])
    mergeNow('a', { isAsIs: true })
    await settle()
    expect(app.git.filesOn('main')).toHaveProperty(['a.ts'])
  })

  it('says what is in the way in the checkout, and leaves everything as it was', async () => {
    await start('ask', [job('a')])
    app.git.checkout.isDirty = true
    const before = app.git.tip('main')
    mergeNow('a', { isAsIs: false })
    await settle()
    expect(placeOf('a')).toEqual(['toReview', 'landStopped'])
    expect(toasts.at(-1)).toContain('main is checked out in p1, where 1 file has changes')
    await settle(10 * MINUTE)
    expect(app.git.tip('main')).toBe(before)
  })

  it('does not start a blocked merge again by itself after a restart', async () => {
    await start('ask', [job('a')])
    app.git.checkout.isDirty = true
    mergeNow('a', { isAsIs: false })
    await settle()
    app.git.checkout.isDirty = false
    await restart()
    await settle(30 * MINUTE)
    expect(placeOf('a')).toEqual(['toReview', 'handedIn'])
    expect(app.git.moves).toEqual([])
  })

  it('finishes a job whose branch the owner merged by hand, with nothing to undo', async () => {
    await start('ask', [job('a')])
    app.git.branches.set('main', app.git.tip(must('a').work?.branch ?? ''))
    mergeNow('a', { isAsIs: false })
    await settle()
    expect(must('a').phase).toMatchObject({ kind: 'finished', how: 'merged' })
    expect(app.git.moves).toEqual([])
    expect(useJobs.getState().merges[P1]).toBeUndefined()
  })

  it('does not merge under an agent that works in the checkout', async () => {
    await start('ask', [job('a')])
    const guest = { ...threadOf('a'), id: 'guest', title: 'Guest', items: [], turnStartedAt: Date.now() }
    const { worktree: _none, ...plain } = guest
    useWorkspace.getState().addThread(plain)
    mergeNow('a', { isAsIs: false })
    await settle()
    expect(app.git.moves).toEqual([])
    expect(toasts.at(-1)).toContain('“Guest” works in p1')
  })

  it('leaves a conflict to the owner, who can hand it to the agent', async () => {
    await start('ask', [job('a', 1, 'a a.txt')])
    app.git.commitOn('main', { 'a.txt': 'owner' })
    mergeNow('a', { isAsIs: false })
    await settle()
    expect(placeOf('a')).toEqual(['needsYou', 'landStopped'])
    await letAgentMerge('a')
    await settle(30 * MINUTE)
    // Its agent wrote after the click, so the owner looks once more.
    expect(placeOf('a')).toEqual(['toReview', 'handedIn'])
    expect(app.git.moves).toEqual([])
    expect(must('a').baseCommit).toBe(app.git.tip('main'))
    mergeNow('a', { isAsIs: false })
    await settle()
    expect(app.git.filesOn('main')['a.txt']).toBe('owner+a')
    expectOnlyPassed()
  })

  it('takes the merge back when its agent is asked for something else meanwhile', async () => {
    await start('ask', [job('a')])
    app.git.commitOn('main', { 'owner.txt': 'mine' })
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE / 2)
    pauseJob('a')
    await settle(30 * MINUTE)
    expect(must('a').landing).toBeNull()
    void reopenJob('a', 'Do more')
    await settle(30 * MINUTE)
    expect(placeOf('a')).toEqual(['toReview', 'handedIn'])
    expect(app.git.moves).toEqual([])
  })
})

describe('a merge that is under way', () => {
  const actionsOf = (id: string) => {
    refreshNow()
    return jobActions(must(id), useJobs.getState().views.get(id) as JobView, true)
  }

  it('offers nothing but calling it off, before the lane takes it and while it is at work', async () => {
    await start('ask', [job('a'), job('b')])
    mergeAll(['a', 'b'])
    expect([actionsOf('a'), actionsOf('b')]).toEqual([['cancelMerge'], ['cancelMerge']])
    const seen: Array<Array<string>> = []
    app.before = (call) => {
      if (call === 'jobLandLook' && must('a').landing) seen.push(actionsOf('a'))
    }
    await settle()
    expect(seen.length).toBeGreaterThan(0)
    expect(new Set(seen.flat())).toEqual(new Set(['cancelMerge']))
    expect(must('a').phase.kind).toBe('finished')
  })

  it.each(['jobLandLook', 'saveState'])('moves nothing once the job is stopped at %s', async (at) => {
    await start('ask', [job('a')])
    app.before = (call) => {
      if (call !== at || must('a').landing === null) return
      if (at === 'saveState' && must('a').landing?.move === null) return
      app.before = null
      changeJob('a', (current) => ({ ...current, phase: { kind: 'paused', at: Date.now(), why: 'user' } }))
    }
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE)
    expect(app.before).toBeNull()
    expect(app.git.moves).toEqual([])
    expect(must('a').phase.kind).toBe('paused')
    expect(must('a').landed).toBeNull()
  })

  it('moves nothing once it is back in Pending', async () => {
    await start('ask', [job('a')])
    app.before = (call) => {
      if (call !== 'saveState' || !must('a').landing?.move) return
      app.before = null
      takeOffQueue('a')
    }
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE)
    expect(app.git.moves).toEqual([])
    expect(must('a').phase.kind).toBe('pending')
  })

  it('keeps its worktree and its branch', async () => {
    await start('ask', [job('a')])
    mergeNow('a', { isAsIs: false })
    const shown = {
      fingerprint: app.git.commands.jobFingerprint(threadOf('a').worktree?.path ?? '') ?? '',
      branch: must('a').work?.branch ?? '',
      uncommitted: 0,
      ignored: { count: 0, complete: true },
      commits: 0,
      only: [],
      sharers: []
    }
    expect(await dropBranch('a', shown)).toBe('It is being merged right now.')
    await settle()
    expect(must('a').phase).toMatchObject({ kind: 'finished', how: 'merged' })
  })
})

describe('what the owner said yes to', () => {
  const moreOn = (branch: string) => app.git.commitOn(branch, { 'more.ts': 'later' })

  it('merges no commit made after the question', async () => {
    await start('ask', [job('a')])
    const shown = shownOf('a')
    app.git.write(threadOf('a').worktree?.path ?? '', { 'more.ts': 'later' })
    moreOn(must('a').work?.branch ?? '')
    askToLand('a', { isAsIs: false, shown })
    await settle(20 * MINUTE)
    expect(app.git.moves).toEqual([])
    expect(must('a').landing?.problem).toEqual({ kind: 'changed' })
    expect(toasts.at(-1)).toContain('changed since you looked')
    // Not by itself, however long it waits, and also not when it passes its check again.
    await settle(60 * MINUTE)
    expect(app.git.moves).toEqual([])
  })

  it('remembers it through a restart, with the merge of the target it made itself', async () => {
    await start('ask', [job('a')])
    const before = shownOf('a')
    app.git.commitOn('main', { 'owner.txt': 'mine' })
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE / 2)
    await restart()
    expect(must('a').landing?.shown).toEqual(shownOf('a'))
    expect(must('a').landing?.shown).not.toEqual(before)
  })

  it('merges files that were not committed when they are the ones it named', async () => {
    app.check = () => false
    await start('ask', [job('a')], 60)
    takeAsIs('a')
    app.git.write(threadOf('a').worktree?.path ?? '', { 'late.ts': '1' })
    expect(shownOf('a').commit).toBeNull()
    mergeNow('a', { isAsIs: true })
    await settle(10 * MINUTE)
    expect(app.git.filesOn('main')).toHaveProperty(['late.ts'])
  })

  it('stops a landing branch that got more since', async () => {
    await start('collect', [job('a')], 60)
    const { branch } = night()
    const shown = { commit: app.git.tip(branch), tree: treeOn(app.git.filesOn(branch)) }
    moreOn(branch)
    const before = app.git.tip('main')
    expect(askToLandNight(night(), { isAsIs: false, shown })).toBe(true)
    await settle(20 * MINUTE)
    expect(app.git.tip('main')).toBe(before)
    expect(night().finish?.problem).toEqual({ kind: 'changed' })
    mergeNight(night(), { isAsIs: true })
    await settle(20 * MINUTE)
    expect(app.git.filesOn('main')).toHaveProperty(['more.ts'])
  })

  it('merges only those of several that were shown and are ready', async () => {
    await start('ask', [job('a'), job('b'), job('c'), job('d')])
    const shown = new Map(['a', 'b', 'c'].map((id) => [id, shownOf(id)]))
    changeJob('b', (current) => ({ ...current, phase: { kind: 'paused', at: Date.now(), why: 'user' } }))
    mergeNow('c', { isAsIs: false })
    const { landing } = must('c')
    refreshNow()
    expect(landAll(['a', 'b', 'c', 'd'], shown)).toBe(true)
    expect(must('a').landing).toMatchObject({ by: 'owner', shown: shown.get('a') })
    expect([must('b').landing, must('d').landing]).toEqual([null, null])
    expect(must('c').landing).toEqual(landing)
    expect(landAll(['a', 'b', 'c'], shown)).toBe(false)
  })

  it('does not begin a landing branch twice', async () => {
    await start('collect', [job('a')], 60)
    expect(mergeNight(night(), { isAsIs: false })).toBe(true)
    const { finish } = night()
    expect(mergeNight(night(), { isAsIs: false })).toBe(false)
    expect(night().finish).toEqual(finish)
  })
})

describe('when the remote has commits the local branch lacks', () => {
  const aheadOf = (branch: string) => {
    const { git } = app
    const theirs = git.add([git.tip(branch)], { ...git.filesOn(branch), 'theirs.ts': '1' })
    git.remote.set(branch, theirs)
    return theirs
  }

  it('brings them first on a click, and Undo takes back only the job', async () => {
    const theirs = aheadOf('main')
    await start('ask', [job('a')])
    expect(must('a').baseCommit).toBe(theirs)
    expect(must('a').change?.files).toEqual(['a.ts'])
    mergeNow('a', { isAsIs: false })
    await settle(10 * MINUTE)
    expect(must('a').phase.kind).toBe('finished')
    expect(Object.keys(app.git.filesOn('main')).toSorted()).toEqual(['a.ts', 'a.txt', 'theirs.ts'])
    await undoMerge(P1)
    await settle(10 * MINUTE)
    expect(app.git.tip('main')).toBe(theirs)
    expect(placeOf('a')).toEqual(['toReview', 'handedIn'])
  })

  it('starts without them where a rule merges, and never moves the branch to them by a rule', async () => {
    aheadOf('main')
    await start('lowRisk', [job('a')])
    expect(must('a').phase.kind).toBe('finished')
    expect(Object.keys(app.git.filesOn('main')).toSorted()).toEqual(['a.ts', 'a.txt'])

    const before = app.git.tip('main')
    const theirs = aheadOf('main')
    await start('ask', [job('b')])
    useJobs.setState({ landModes: { [P1]: 'lowRisk' } })
    await settle(10 * MINUTE)
    expect(app.git.tip('main')).toBe(before)
    expect(must('b').landing).toMatchObject({ by: 'rule', problem: { obstacle: { kind: 'others', count: 1 } } })
    const view = useJobs.getState().views.get('b') as JobView
    expect(view.group).toBe('toReview')
    mergeNow('b', { isAsIs: false })
    await settle(10 * MINUTE)
    expect(must('b').landed?.from).toBe(theirs)
  })

  it('waits for the owner when both have moved on', async () => {
    const theirs = aheadOf('main')
    await start('ask', [job('a')])
    app.git.commitOn('main', { 'mine.ts': '1' })
    const mine = app.git.tip('main')
    mergeNow('a', { isAsIs: false })
    await settle(10 * MINUTE)
    expect(app.git.tip('main')).toBe(mine)
    expect(must('a').landing?.problem).toMatchObject({ obstacle: { kind: 'others', canForward: false } })
    const { files } = app.git.merged(mine, theirs)
    app.git.branches.set('main', app.git.add([mine, theirs], files))
    mergeNow('a', { isAsIs: false })
    await settle(20 * MINUTE)
    expect(must('a').phase.kind).toBe('finished')
    expect(must('a').change?.files).toEqual(['a.ts'])
  })

  it.each(['the remote', 'the owner'])(
    'lands no file changed after the look when main gets commits of %s',
    async (who) => {
      if (who === 'the remote') aheadOf('main')
      app.check = () => false
      await start('ask', [job('a')], 60)
      if (who === 'the owner') app.git.commitOn('main', { 'owner.txt': 'mine' })
      const before = app.git.tip('main')
      takeAsIs('a')
      const shown = shownOf('a')
      app.git.write(threadOf('a').worktree?.path ?? '', { 'late.ts': '1' })
      askToLand('a', { isAsIs: true, shown })
      await settle(10 * MINUTE)
      expect(app.git.tip('main')).toBe(before)
      expect(must('a').landing?.problem).toEqual({ kind: 'changed' })
      mergeNow('a', { isAsIs: true })
      await settle(10 * MINUTE)
      expect(app.git.filesOn('main')).toHaveProperty(['late.ts'])
    }
  )

  it('says before merging them all what comes with them', async () => {
    aheadOf('main')
    await start('ask', [job('a'), job('b')])
    expect((await lookBeforeAll(['a', 'b'])).firsts).toMatchObject([
      { target: 'main', others: { name: 'origin/main', count: 1, canForward: true } }
    ])
  })

  it('does not go on by itself when it was cut off right after that step', async () => {
    const theirs = aheadOf('main')
    await start('ask', [job('a')])
    app.dieAt = { call: 'jobLandMove', when: 'after', isDead: false }
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE)
    expect(app.git.tip('main')).toBe(theirs)
    await restart()
    await settle(10 * MINUTE)
    expect(app.git.tip('main')).toBe(theirs)
    expect(must('a').landed).toBeNull()
    expect(must('a').landing?.problem?.kind).toBe('cutOff')
    expect(useJobs.getState().merges).toEqual({})
  })
})

describe('merging all that is ready', () => {
  it('goes one by one, stops at the first problem, and is undone as one', async () => {
    await start('ask', [job('a'), job('b'), job('c', 1, 'c a.ts'), job('d')], 60)
    const before = app.git.tip('main')
    expect(readyToLand(P1).map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd'])
    mergeAll(['a', 'b', 'c', 'd'])
    await settle(60 * MINUTE)
    expect(['a', 'b', 'c', 'd'].map((id) => must(id).phase.kind)).toEqual([
      'finished',
      'finished',
      'handedIn',
      'handedIn'
    ])
    expect(placeOf('c')).toEqual(['needsYou', 'landStopped'])
    expect(must('d').landing).toBeNull()
    expect(useJobs.getState().merges[P1]?.jobs.map(({ id }) => id)).toEqual(['a', 'b'])
    expectOnlyPassed()
    app.git.branches.delete(must('a').work?.branch ?? '')
    await undoMerge(P1)
    await settle(10 * MINUTE)
    expect(app.git.tip('main')).toBe(before)
    expect([placeOf('a'), placeOf('b')]).toEqual([
      ['toReview', 'handedIn'],
      ['toReview', 'handedIn']
    ])
    expect(app.git.branches.has(must('a').work?.branch ?? '')).toBe(true)
    expect(threadOf('a').settledAt).toBeNull()
  })

  it('keeps a merge that was pushed, or that newer work stands on', async () => {
    await start('ask', [job('a'), job('b')])
    mergeNow('a', { isAsIs: false })
    await settle()
    const merged = app.git.tip('main')
    app.git.remote.set('main', merged)
    await undoMerge(P1)
    expect(app.git.tip('main')).toBe(merged)
    expect(useJobs.getState().merges[P1]).toBeUndefined()
    mergeNow('b', { isAsIs: false })
    await settle(20 * MINUTE)
    app.git.commitOn('main', { x: 'x' })
    const newer = app.git.tip('main')
    await undoMerge(P1)
    expect(app.git.tip('main')).toBe(newer)
    expect(must('b').phase.kind).toBe('finished')
  })
})

describe('merging by a rule', () => {
  it('merges what is low risk and holds back the rest with the rule', async () => {
    app.git.risks = (files) => (files.includes('b.ts') ? [{ rule: 'auth' as const, path: 'b.ts', count: 1 }] : [])
    await start('lowRisk', [job('a'), job('b'), job('c', 2)], 80)
    expect(must('a').phase).toMatchObject({ how: 'merged' })
    expect(placeOf('b')).toEqual(['toReview', 'handedIn'])
    expect(must('b').risk?.found[0]?.rule).toBe('auth')
    expect(app.told).toEqual(['b', 'No job is running any more'])
    // The next wave waits for the owner's word about it.
    expect(must('c').startedAt).toBeNull()
    expectOnlyPassed()
  })

  it('never lands by itself what is unchecked, changed its own check, or came from someone else', async () => {
    app.git.inputs = (files) =>
      files.includes('cheat.ts') ? [{ path: 'package.json', why: 'script' as const, detail: null }] : []
    for (const mode of ['collect', 'lowRisk'] as const) {
      const jobs = [
        job('cheat'),
        { ...job('asked'), request: aRequest({ access: 'autoEdits' }) },
        { ...job('issue'), textBy: 'mallory' },
        { ...job('quick'), recipe: 'quick' }
      ]
      await start(mode, jobs, 80)
      expect(jobsNow().map(({ id, landing, landed }) => [id, landing, landed])).toEqual(
        jobs.map(({ id }) => [id, null, null])
      )
      useJobs.setState({ checks: {} })
      useJobs.getState().add([job('unchecked')])
      await settle(60 * MINUTE)
      expect(placeOf('unchecked')).toEqual(['toReview', 'handedIn'])
      expect(app.git.moves).toEqual([])
      close()
    }
  })

  it('does not bring back what the owner took out, with a job that began on it', async () => {
    await start('lowRisk', [job('a'), { ...job('b'), startAt: Date.now() + 30 * MINUTE }], 32)
    const merged = app.git.tip('main')
    expect(must('a').phase.kind).toBe('finished')
    await undoMerge(P1)
    const before = app.git.tip('main')
    await settle(60 * MINUTE)
    expect(must('b').baseCommit).toBe(before)
    expect(app.git.holds(app.git.tip(must('b').work?.branch ?? ''), merged)).toBe(true)
    expect(app.git.tip('main')).toBe(before)
    expect(placeOf('b')).toEqual(['toReview', 'handedIn'])
    expect(whyNotAlone(must('b'), landRulesOf(must('b')))).toEqual({ kind: 'bringsOthers' })
    // Its review now shows all of it, so the owner may.
    expect(must('b').change?.files).toEqual(['a.ts', 'b.ts'])
    mergeNow('b', { isAsIs: false })
    await settle()
    expect(app.git.filesOn('main')).toEqual({ 'a.txt': '1', 'a.ts': 'a', 'b.ts': 'b' })
    expectOnlyPassed()
  })

  it('does not bring the branch along that the owner was on when the job started', async () => {
    app.git.branches.set('feature', app.git.tip('main'))
    app.git.commitOn('feature', { 'half.ts': 'not done' })
    app.write = (threadId, text, path) => {
      const { branch, files } = app.git.worktree(path)
      app.git.branches.set(branch, app.git.tip('feature'))
      app.git.worktrees.set(path, { branch, files: { ...files, ...app.git.filesOn('feature') } })
      return writes(threadId, text, path)
    }
    useJobs.setState({ nights: [] })
    await start('collect', [job('a')], 1)
    changeJob('a', (current) => ({ ...current, baseCommit: app.git.tip('feature') }))
    await settle(60 * MINUTE)
    expect(app.git.filesOn(night().branch)).toEqual({ 'a.txt': '1' })
    expect(must('a')).toMatchObject({ bringsOthers: true, landed: null, landing: null })
  })

  it('takes an amended commit with the same files, and never goes round in circles', async () => {
    app.git.checkout.isDirty = true
    await start('lowRisk', [job('a')])
    expect(placeOf('a')).toEqual(['toReview', 'landStopped'])
    const branch = must('a').work?.branch ?? ''
    app.git.branches.set(branch, app.git.add([app.git.tip('main')], app.git.filesOn(branch)))
    app.git.checkout.isDirty = false
    const checksBefore = app.checked.length
    app.passedCheck.add(app.git.tip(branch))
    app.passedReview.add(app.git.tip(branch))
    await settle(5 * MINUTE)
    expect(must('a').phase.kind).toBe('finished')
    expect(app.checked).toHaveLength(checksBefore)
  })

  it('gives a job to the owner when its commit never is the one that was looked at', async () => {
    app.git.checkout.isDirty = true
    await start('lowRisk', [job('a')])
    const branch = must('a').work?.branch ?? ''
    app.git.branches.set(branch, app.git.add([app.git.tip('main')], app.git.filesOn(branch)))
    const thread = threadOf('a')
    if (thread.worktree)
      useWorkspace.getState().updateThread(thread.id, { worktree: { ...thread.worktree, path: null } })
    app.git.checkout.isDirty = false
    await settle(10 * MINUTE)
    expect(placeOf('a')).toEqual(['needsYou', 'landStopped'])
    expect(app.git.moves).toEqual([])
  })

  it('waits for a dirty checkout and goes on by itself once it is clean', async () => {
    app.git.checkout.isDirty = true
    await start('lowRisk', [job('a')])
    expect(placeOf('a')).toEqual(['toReview', 'landStopped'])
    app.git.checkout.isDirty = false
    await settle(3 * MINUTE)
    expect(must('a').phase.kind).toBe('finished')
    // One undo brings all of it back, and the rule does not merge it again.
    await undoMerge(P1)
    await settle(20 * MINUTE)
    expect(placeOf('a')).toEqual(['toReview', 'handedIn'])
    expect(app.git.moves).toHaveLength(1)
  })

  it('says once that something is in the way, however long it stays there', async () => {
    app.git.checkout.isDirty = true
    await start('lowRisk', [job('a')])
    const told = app.told.length
    await settle(60 * MINUTE)
    expect(app.told).toHaveLength(told)
    expect(must('a').timeline.filter(({ kind }) => kind === 'landStopped')).toHaveLength(1)
  })

  const MODES = ['ask', 'collect', 'lowRisk'] as const
  const changes = (['collect', 'lowRisk'] as const).flatMap((from) =>
    MODES.filter((to) => to !== from).flatMap((to) => [false, true].map((isAgain) => [from, to, isAgain] as const))
  )

  it.each(changes)(
    'goes by the rule of now after waiting under another: %s to %s, restart: %s',
    async (from, to, isAgain) => {
      app.git.risks = (files) => (files.includes('auth.ts') ? [{ rule: 'auth', path: 'auth.ts', count: 1 }] : [])
      if (from === 'collect') {
        await start('collect', [job('first')])
        app.git.checkout = { branch: night().branch, isDirty: true }
        useJobs.setState(({ jobs }) => ({ jobs: [...jobs, { ...job('auth'), order: 5 }] }))
        await settle(34 * MINUTE)
      } else {
        app.git.checkout.isDirty = true
        await start('lowRisk', [job('auth')])
      }
      expect(placeOf('auth')).toEqual(['toReview', 'landStopped'])
      const main = app.git.tip('main')
      useJobs.getState().setLandMode(P1, to)
      expect(must('auth').landing).toBeNull()
      if (isAgain) {
        await settle(5_000)
        await restart()
      }
      app.git.checkout.isDirty = false
      await settle(180 * MINUTE)
      expect(app.git.tip('main')).toBe(main)
      if (to === 'collect') expect(must('auth').landed?.target).toBe(night().branch)
      else {
        expect(must('auth')).toMatchObject({ landing: null, landed: null })
        expect(placeOf('auth')).toEqual(['toReview', 'handedIn'])
      }
      expect(must('auth').risk?.found.length ?? 0).toBe(to === 'lowRisk' ? 1 : 0)
    }
  )

  it('leaves a merge the owner asked for alone when the rule changes', async () => {
    app.git.checkout.isDirty = true
    await start('ask', [job('a')])
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE)
    const { landing } = must('a')
    useJobs.getState().setLandMode(P1, 'collect')
    expect(must('a').landing).toEqual(landing)
  })

  it('lands nothing by itself while the factory is paused', async () => {
    await start('collect', [job('a')], 1)
    useJobs.getState().setPaused(true)
    await settle(60 * MINUTE)
    expect(app.git.moves).toEqual([])
    useJobs.getState().setPaused(false)
    await settle(MINUTE)
    expect(app.git.moves).toHaveLength(1)
  })
})

describe('the landing branch', () => {
  it('collects a wave, and the next one starts from it', async () => {
    await start('collect', [job('a'), job('b'), job('c', 2)], 100)
    const { branch } = night()
    expect(branch).toMatch(/landing\/2026-12-23$/)
    expect(landingBase(P1)).toBe(branch)
    expect(Object.keys(app.git.filesOn(branch)).toSorted()).toEqual(['a.ts', 'a.txt', 'b.ts', 'c.ts'])
    expect(app.git.filesOn('main')).toEqual({ 'a.txt': '1' })
    expect(threadOf('c').worktree?.base).toBe(branch)
    expect(placeOf('c')).toEqual(['toReview', 'landed'])
    expect(app.told).toEqual(['No job is running any more'])
    expectOnlyPassed()
  })

  it('is never taken from a remote that has another one of that name', async () => {
    const { git } = app
    git.remoteTip = (branch) =>
      branch.includes('landing/')
        ? git.add([git.tip(branch)], { ...git.filesOn(branch), 'other-mac.ts': '1' })
        : undefined
    await start('collect', [job('a'), job('c', 2)], 100)
    expect(threadOf('c').worktree?.base).toBe(night().branch)
    expect(Object.keys(git.filesOn(night().branch)).toSorted()).toEqual(['a.ts', 'a.txt', 'c.ts'])
  })

  it('sends a conflict back once, then leaves it to the owner, and the others go on', async () => {
    let tries = 0
    app.write = (threadId, text, path) => {
      const title = threads().find(({ id }) => id === threadId)?.title ?? ''
      if (title.startsWith('b') && text.includes('git merge')) {
        tries += 1
        // Resolves nothing: it only hands in again.
        return true
      }
      return writes(threadId, text, path)
    }
    await start('collect', [job('a', 1, 'a a.txt'), job('b', 1, 'b a.txt'), job('c', 2)], 160)
    expect(tries).toBe(1)
    expect(placeOf('b')).toEqual(['needsYou', 'landStopped'])
    expect(placeOf('c')).toEqual(['toReview', 'landed'])
    expect(app.git.filesOn(night().branch)['a.txt']).toBe('a')
    expectOnlyPassed()
  })

  it('is merged as one after the base moved on, and undone as one', async () => {
    await start('collect', [job('a'), job('b')], 60)
    const landing = night()
    app.git.commitOn('main', { 'owner.txt': 'mine' })
    const before = app.git.tip('main')
    const checksBefore = app.checked.length
    mergeNight(landing, { isAsIs: false })
    await settle(5 * MINUTE)
    expect(app.checked).toHaveLength(checksBefore + 1)
    expect(Object.keys(app.git.filesOn('main')).toSorted()).toEqual(['a.ts', 'a.txt', 'b.ts', 'owner.txt'])
    expect(jobsNow().map(({ phase }) => phase.kind)).toEqual(['finished', 'finished'])
    expect(useJobs.getState().nights).toEqual([])
    await undoMerge(P1)
    await settle()
    expect(app.git.tip('main')).toBe(before)
    expect(night().branch).toBe(landing.branch)
    expect([placeOf('a'), placeOf('b')]).toEqual([
      ['toReview', 'landed'],
      ['toReview', 'landed']
    ])
  })

  it('is not mixed up with the one of another project that has the same name', async () => {
    await start('collect', [job('a')], 60)
    const landing = night()
    mergeNight(landing, { isAsIs: false })
    await settle(5 * MINUTE)
    const other = { ...landing, projectId: 'p2' as ProjectId }
    useJobs.setState({ nights: [other] })
    await undoMerge(P1)
    expect(useJobs.getState().nights).toEqual([other, { ...landing, lastAt: expect.any(Number) as number }])
  })

  it('is checked again when the last pass was for other files', async () => {
    await start('collect', [job('a')], 60)
    changeJob('a', (current) => ({ ...current, check: current.check && { ...current.check, tree: 'an older one' } }))
    const checksBefore = app.checked.length
    mergeNight(night(), { isAsIs: false })
    await settle(5 * MINUTE)
    expect(app.checked).toHaveLength(checksBefore + 1)
  })

  it('stays where it is when its check fails, unless the owner takes it as it is', async () => {
    await start('collect', [job('a')], 60)
    app.git.commitOn('main', { 'owner.txt': 'mine' })
    app.check = (files) => !('owner.txt' in files && 'a.ts' in files)
    mergeNight(night(), { isAsIs: false })
    await settle(5 * MINUTE)
    expect(night().finish?.problem).toMatchObject({ kind: 'checkFailed' })
    expect(app.git.filesOn('main')).not.toHaveProperty(['a.ts'])
    mergeNight(night(), { isAsIs: true })
    await settle(5 * MINUTE)
    expect(app.git.filesOn('main')).toHaveProperty(['a.ts'])
  })
})

describe('after the app went away', () => {
  const calls = ['jobCommit', 'jobLandLook', 'jobLandingStart', 'jobLandUpdate', 'jobRisk', 'jobLandMove', 'saveState']

  it.each(calls.flatMap((call) => (['before', 'after'] as const).map((when) => [call, when] as const)))(
    'goes on from what Git says: %s, %s',
    async (call, when) => {
      const mode = call === 'jobRisk' ? 'lowRisk' : 'collect'
      let isArmed = false
      app.write = (threadId, text, path) => {
        // The first one has landed by the time the second one comes, which then is behind.
        if (threads().find(({ id }) => id === threadId)?.title === 'b') isArmed = true
        return writes(threadId, text, path)
      }
      // Only the first one that lands makes the branch.
      const isFirst = call === 'jobLandingStart'
      if (isFirst) app.dieAt = { call, when, isDead: false }
      await start(mode, [job('a'), { ...job('b'), startAt: Date.now() + (isFirst ? 100 : 30) * MINUTE }], 34)
      expect(isArmed).toBe(false)
      app.dieAt = { call, when, isDead: false }
      await settle(60 * MINUTE)
      await restart()
      await settle(90 * MINUTE)
      const target = mode === 'collect' ? night().branch : 'main'
      expect(app.git.filesOn(target)).toMatchObject({ 'b.ts': 'b' })
      expect(jobsNow().map(({ landing, landed }) => [landing, landed?.target])).toEqual([
        [null, landedOn(mode, 'a')],
        [null, landedOn(mode, 'b')]
      ])
      const lands = app.git.moves.filter(({ branch }) => branch === target)
      expect(new Set(lands.map(({ to }) => to)).size).toBe(lands.length)
      expectOnlyPassed()
      expectNothingLost()
    }
  )

  const landedOn = (mode: LandMode, id: string) => (mode === 'collect' ? must(id).landed?.target : 'main')

  // The app dies while Git writes the files of a merge, and is back with something in the way of putting them right.
  const dieInMerge = async (mode: LandMode, { isBusy = false } = {}) => {
    const isByRule = mode === 'lowRisk'
    if (isByRule) app.dieAt = { call: 'jobLandMove', when: 'during', isDead: false }
    await start(mode, [job('a')])
    if (!isByRule) app.dieAt = { call: 'jobLandMove', when: 'during', isDead: false }
    if (mode === 'ask') mergeNow('a', { isAsIs: false })
    if (mode === 'collect') mergeNight(night(), { isAsIs: false })
    await settle(MINUTE)
    expect(app.git.halfMoved).not.toBeNull()
    app.git.isBusy = isBusy
    await restart()
    await settle(MINUTE)
    expectNotMerged()
  }

  const expectNotMerged = () => {
    expect(app.git.filesOn('main')).toEqual({ 'a.txt': '1' })
    expect(app.git.moves.filter(({ branch }) => branch === 'main')).toEqual([])
  }

  const problemOf = (mode: LandMode) => (mode === 'collect' ? night().finish : must('a').landing)?.problem

  const sayNo = (mode: LandMode) => (mode === 'collect' ? cancelLandNight(night()) : cancelLanding('a'))

  const maybeRestart = async (isAgain: boolean) => {
    if (!isAgain) return
    await settle(0)
    await restart()
  }

  const both = (['ask', 'collect'] as const).flatMap((mode) => [false, true].map((isAgain) => [mode, isAgain] as const))

  it.each(both)(
    'puts a merge right that was cut off, and merges only when asked again: %s, %s',
    async (mode, isAgain) => {
      await dieInMerge(mode)
      expect(app.git.halfMoved).toBeNull()
      expect(problemOf(mode)).toEqual({ kind: 'cutOff', obstacle: null, left: [] })
      expect(must('a').timeline).toContainEqual(expect.objectContaining({ kind: 'filesPutBack', text: 'a.ts' }))
      await maybeRestart(isAgain)
      await settle(2 * DAY)
      expectNotMerged()
      expect(problemOf(mode)).toMatchObject({ kind: 'cutOff' })
      expect(toasts.filter((text) => text.includes('Not merged'))).toEqual([])
      if (mode === 'ask') mergeNow('a', { isAsIs: false })
      else mergeNight(night(), { isAsIs: false })
      await settle(MINUTE)
      expect(app.git.filesOn('main')).toEqual({ 'a.txt': '1', 'a.ts': 'a' })
      expect(must('a').phase).toMatchObject({ kind: 'finished', how: 'merged' })
      expectOnlyPassed()
    }
  )

  it.each(both)('takes a no while something is in the way of putting it right: %s, %s', async (mode, isAgain) => {
    await dieInMerge(mode, { isBusy: true })
    expect(problemOf(mode)).toMatchObject({ kind: 'cutOff', obstacle: { kind: 'operation' } })
    sayNo(mode)
    await maybeRestart(isAgain)
    await settle(5 * MINUTE)
    expect(app.git.halfMoved).not.toBeNull()
    app.git.isBusy = false
    await settle(2 * DAY)
    expect(app.git.halfMoved).toBeNull()
    expectNotMerged()
    expect(mode === 'collect' ? night().finish : must('a').landing).toBeNull()
  })

  it.each(both)('takes a no right after the way is free again: %s, %s', async (mode, isAgain) => {
    await dieInMerge(mode, { isBusy: true })
    app.git.isBusy = false
    sayNo(mode)
    await maybeRestart(isAgain)
    await settle(2 * DAY)
    expect(app.git.halfMoved).toBeNull()
    expectNotMerged()
    expect(mode === 'collect' ? night().finish : must('a').landing).toBeNull()
  })

  it.each(both)('merges nothing without a click once the way is free: %s, %s', async (mode, isAgain) => {
    await dieInMerge(mode, { isBusy: true })
    await maybeRestart(isAgain)
    app.git.isBusy = false
    await settle(2 * DAY)
    expect(app.git.halfMoved).toBeNull()
    expectNotMerged()
    expect(problemOf(mode)).toEqual({ kind: 'cutOff', obstacle: null, left: [] })
  })

  it.each([false, true])('keeps to a no when a rule could merge it as well, restart: %s', async (isAgain) => {
    await start('ask', [job('a')])
    app.dieAt = { call: 'jobLandMove', when: 'during', isDead: false }
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE)
    await restart()
    useJobs.setState({ landModes: { [P1]: 'lowRisk' } })
    cancelLanding('a')
    await maybeRestart(isAgain)
    await settle(2 * DAY)
    expectNotMerged()
    expect(whyNotAlone(must('a'), landRulesOf(must('a')))).toEqual({ kind: 'heldBack' })
  })

  it('takes a job up again by a rule only while the rule is on', async () => {
    await dieInMerge('lowRisk', { isBusy: true })
    app.git.isBusy = false
    await settle(3 * MINUTE)
    expect(app.git.filesOn('main')).toEqual({ 'a.txt': '1', 'a.ts': 'a' })
    expectOnlyPassed()
    close()
    app.git = new FakeGit({ 'a.txt': '1' })
    await dieInMerge('lowRisk', { isBusy: true })
    useJobs.setState({ landModes: { [P1]: 'ask' } })
    app.git.isBusy = false
    await settle(2 * DAY)
    expect(app.git.halfMoved).toBeNull()
    expectNotMerged()
  })

  it.each(['jobLandLook', 'jobLandMove'])('does not go on with a merge it had not begun yet: %s', async (call) => {
    await start('ask', [job('a')])
    app.dieAt = { call, when: 'before', isDead: false }
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE)
    await restart()
    await settle(2 * DAY)
    expectNotMerged()
    if (call === 'jobLandMove') expect(problemOf('ask')).toMatchObject({ kind: 'cutOff' })
  })

  it.each(['ask', 'collect'] as const)('says it is merged when its branch had moved already: %s', async (mode) => {
    await start(mode, [job('a')])
    app.dieAt = { call: 'jobLandMove', when: 'after', isDead: false }
    if (mode === 'ask') mergeNow('a', { isAsIs: false })
    else mergeNight(night(), { isAsIs: false })
    await settle(MINUTE)
    await restart()
    await settle(MINUTE)
    expect(must('a').phase).toMatchObject({ kind: 'finished', how: 'merged' })
    expect(useJobs.getState().tidies).toEqual([])
    await undoMerge(P1)
    expect(app.git.filesOn('main')).toEqual({ 'a.txt': '1' })
  })

  const undone = () => useJobs.getState().merges[P1]

  const dieInUndo = async (when: 'before' | 'during' | 'after', { isBusy = false } = {}) => {
    await start('ask', [job('a')])
    const before = app.git.tip('main')
    mergeNow('a', { isAsIs: false })
    await settle(MINUTE)
    const merged = app.git.tip('main')
    expect(merged).not.toBe(before)
    app.dieAt = { call: 'jobLandUndo', when, isDead: false }
    void undoMerge(P1)
    await settle(MINUTE)
    app.git.isBusy = isBusy
    await restart()
    await settle(MINUTE)
    return { before, merged }
  }

  it.each(['before', 'during'] as const)('never ends an undo by itself that was cut off: %s', async (when) => {
    const { before, merged } = await dieInUndo(when)
    for (const isAgain of [false, true]) {
      if (isAgain) await restart()
      await settle(2 * DAY)
      expect(app.git.tip('main')).toBe(merged)
      expect(app.git.halfMoved).toBeNull()
      expect(undone()).toMatchObject({ isUndoing: false, cutOff: { obstacle: null, left: [] } })
      expect(must('a').phase).toMatchObject({ kind: 'finished', how: 'merged' })
    }
    await undoMerge(P1)
    expect(app.git.tip('main')).toBe(before)
    expect(placeOf('a')).toEqual(['toReview', 'handedIn'])
  })

  it('says it is undone when the branch had moved back already', async () => {
    const { before } = await dieInUndo('after')
    expect(app.git.tip('main')).toBe(before)
    expect(placeOf('a')).toEqual(['toReview', 'handedIn'])
    expect(undone()).toBeUndefined()
    expect(useJobs.getState().tidies).toEqual([])
  })

  it.each([false, true])('waits with a cut-off undo while a rebase is in the way, restart: %s', async (isAgain) => {
    const { before, merged } = await dieInUndo('during', { isBusy: true })
    expect(undone()?.cutOff).toMatchObject({ obstacle: { kind: 'operation' } })
    if (isAgain) {
      await restart()
      await settle(MINUTE)
      expect(undone()?.cutOff).toMatchObject({ obstacle: { kind: 'operation' } })
    }
    expect(app.git.halfMoved).toBe(before)
    app.git.isBusy = false
    await settle(2 * DAY)
    expect(app.git.halfMoved).toBeNull()
    expect(app.git.tip('main')).toBe(merged)
    expect(undone()?.cutOff).toEqual({ obstacle: null, left: [] })
    await undoMerge(P1)
    expect(app.git.tip('main')).toBe(before)
  })

  it.each([false, true])('leaves the merge when the owner says so, restart: %s', async (isAgain) => {
    const { merged } = await dieInUndo('during', { isBusy: true })
    leaveMerged(P1)
    await maybeRestart(isAgain)
    app.git.isBusy = false
    await settle(2 * DAY)
    expect(app.git.halfMoved).toBeNull()
    expect(app.git.tip('main')).toBe(merged)
    expect(undone()?.cutOff).toBeNull()
  })

  it.each([false, true])('refuses a cut-off undo once the base moved on, restart: %s', async (isAgain) => {
    await dieInUndo('before')
    app.git.commitOn('main', { 'later.txt': '1' })
    const later = app.git.tip('main')
    await maybeRestart(isAgain)
    await settle(DAY)
    toasts.length = 0
    await undoMerge(P1)
    expect(app.git.tip('main')).toBe(later)
    expect(undone()).toBeUndefined()
    expect(must('a').phase).toMatchObject({ kind: 'finished', how: 'merged' })
    expect(toasts).toEqual(['The merge stays'])
  })
})

describe('an evening from the sheet', () => {
  it('runs ten jobs in waves on the landing branch, each wave from what the last one left', async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `n${index}`)
    const base = app.git.tip('main')
    await start(
      'collect',
      ids.map((id) => ({ ...job(id), wave: null, phase: { kind: 'pending', at: 1 } })),
      1
    )
    const how = {
      waveSize: 3,
      startAt: null,
      putsOwnersLast: false,
      passes: new Set<string>(),
      runsOnAuto: false,
      collects: new Set<ProjectId>(),
      unpauses: false
    }
    const world = severalWorld(useJobs.getState())
    const planned = planSeveral(jobsNow(), how, world)
    expect(stoppersOf(planned, how, { ...world, accessOf: () => 'auto' })).toEqual([])
    expect(queueSeveral({ planned, ...how })).toBe(true)
    await settle(9 * 60 * MINUTE)
    for (const id of ids) expect(placeOf(id)).toEqual(['toReview', 'landed'])
    const files = app.git.filesOn(night().branch)
    expect(ids.filter((id) => files[`${id}.ts`] === undefined)).toEqual([])
    expect(app.git.tip('main')).toBe(base)
    expectOnlyPassed()
    expectNothingLost()
  }, 60_000)
})

describe('a night on the landing branch', () => {
  it('holds exactly the jobs that passed, and the base has not moved', async () => {
    // Four waves of five. In each: one whose check never passes, one the reviewer never likes, one that conflicts.
    const kinds = ['good', 'red', 'bad', 'clash', 'fine']
    const jobs = [1, 2, 3, 4].flatMap((wave) =>
      kinds.map((kind, index) => ({
        ...job(
          `${kind}${wave}`,
          wave,
          kind === 'clash' || kind === 'good' ? `${kind}${wave} ${kind}${wave}.ts same${wave}.ts` : `${kind}${wave}`
        ),
        order: wave * 10 + index
      }))
    )
    app.check = (files) => !Object.keys(files).some((path) => path.startsWith('red'))
    app.review = (files) => !Object.keys(files).some((path) => path.startsWith('bad'))
    let isLimited = false
    app.write = (threadId, text, path) => {
      const title = threads().find(({ id }) => id === threadId)?.title ?? ''
      if (title.startsWith('fine2') && !isLimited) {
        isLimited = true
        app.sessions.get(threadId)?.({ type: 'limitReached', resetsAt: Date.now() + 40 * MINUTE })
        endTurn(threadId, 'failed')
        return false
      }
      return writes(threadId, text, path)
    }
    const base = app.git.tip('main')
    await start('collect', jobs, 45)
    await saveStateNow()
    await restart()
    // The owner sleeps; what is stuck is let go in the morning so the next wave can start.
    for (let hour = 0; hour < 24; hour += 1) {
      await settle(60 * MINUTE)
      for (const { id, wave } of jobsNow()) {
        const view = useJobs.getState().views.get(id)
        if (view?.group !== 'needsYou') continue
        for (const other of jobsNow())
          if ((other.wave ?? 0) > (wave ?? 0))
            useJobs.getState().change(other.id, (current) => ({ ...current, without: [...current.without, id] }))
      }
    }
    const { branch } = night()
    const passed = jobs.filter(({ id }) => !id.startsWith('red') && !id.startsWith('bad'))
    const own = Object.keys(app.git.filesOn(branch)).filter((path) => !path.startsWith('same') && path !== 'a.txt')
    expect(own.toSorted()).toEqual(passed.map(({ id }) => `${id}.ts`).toSorted())
    for (const wave of [1, 2, 3, 4]) {
      const both = app.git.filesOn(branch)[`same${wave}.ts`]
      expect(both).toContain(`good${wave}`)
      expect(both).toContain(`clash${wave}`)
    }
    expect(app.git.tip('main')).toBe(base)
    expect(app.git.moves.every((move) => move.branch === branch)).toBe(true)
    expect(isLimited).toBe(true)
    expect(jobsNow().filter(({ tries }) => tries.merges > 0).length).toBeGreaterThanOrEqual(4)
    for (const { id } of passed) expect(placeOf(id)).toEqual(['toReview', 'landed'])
    expectOnlyPassed()
    expectNothingLost()
  }, 60_000)
})
