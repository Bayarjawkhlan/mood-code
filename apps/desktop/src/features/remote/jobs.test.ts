import '@/lib/page-stub'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Command,
  CommandType,
  Event,
  JobAct,
  JobLookAction,
  JobLookFacts,
  JobWhen,
  Outcome,
  ResultFor
} from '@mood-code/protocol'
import { jobActions } from '@/features/jobs/actions'
import { useJobDialogs } from '@/features/jobs/dialogs'
import { FakeGit } from '@/features/jobs/fake-git'
import {
  HOUR,
  P1,
  T0,
  aCheck,
  aHandIn,
  aJob,
  aRequest,
  aReview,
  queued,
  running,
  threadOf
} from '@/features/jobs/fixtures'
import { findJob } from '@/features/jobs/now'
import { refreshNow, watchJobs } from '@/features/jobs/runner'
import { useJobs } from '@/features/jobs/store'
import type { Job, JobView } from '@/features/jobs/types'
import { answerHow, moveJob } from '@/features/jobs/utils'
import { useProviders } from '@/features/models/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { JobCommitLine, ProviderInstance, RemoteBridgeMessage, RemoteStatus, SessionEvent } from '@/lib/ipc'
import { useRemote } from './store'
import { watchRemote } from './utils'

const ROOT = '/code/p1'

const COMMAND = 'pnpm test'

const app = vi.hoisted(() => ({
  onMessage: null as ((message: RemoteBridgeMessage) => void) | null,
  replies: new Map<number, (outcome: Outcome) => void>(),
  events: [] as Array<Event>,
  git: null as unknown as FakeGit,
  uncommitted: 0,
  // Another name for files that are as many as before and not the same.
  files: 'one',
  gitProblem: null as string | null,
  removeProblem: null as string | null,
  before: null as ((call: string) => void) | null,
  onCommit: null as (() => void) | null,
  removed: [] as Array<string>,
  branchesGone: [] as Array<[string, string]>,
  reportsGone: [] as Array<string>,
  sent: [] as Array<{ threadId: string; limited: boolean }>,
  capped: [] as Array<string>,
  sessions: new Map<string, (event: SessionEvent) => void>()
}))

const toasts = vi.hoisted(() => [] as Array<string>)

vi.mock('sonner', () => {
  const toast = (text: string) => toasts.push(text)
  return { toast: Object.assign(toast, { error: toast, success: toast, dismiss: () => undefined }) }
})

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const commitsOn = (base: string, tip: string): Array<JobCommitLine> => {
    const from = app.git.branches.get(base) ?? base
    const to = app.git.branches.get(tip) ?? tip
    return [...app.git.ancestors(to)]
      .filter((id) => !app.git.holds(from, id))
      .toReversed()
      .map((commit) => ({ commit, summary: `Commit ${commit}`, author: 'Ann', at: 1 }))
  }
  const known: Record<string, (...args: Array<never>) => unknown> = {
    remoteAttach: (onMessage: (message: RemoteBridgeMessage) => void) => {
      app.onMessage = onMessage
    },
    remoteReply: (dispatchId: number, outcome: Outcome) => app.replies.get(dispatchId)?.(outcome),
    remotePublish: (events: Array<Event>) => {
      app.events.push(...events)
    },
    onRemoteChanged: () => () => undefined,
    worktreeState: (_root: string, path: string) => {
      const { branch } = app.git.worktree(path)
      return {
        exists: true,
        uncommitted: app.uncommitted,
        unmerged: commitsOn('main', branch).length,
        ignored: { count: 0, complete: true },
        head: branch,
        loose: { count: 0, named: [] },
        tips: { branch: null, base: null }
      }
    },
    jobFingerprint: (path: string) => {
      if (app.gitProblem !== null) throw new Error(app.gitProblem)
      return `${app.git.commands.jobFingerprint(path)}:${app.uncommitted}:${app.files}`
    },
    worktreeRemove: (_root: string, path: string) => {
      if (app.removeProblem !== null) throw new Error(app.removeProblem)
      app.removed.push(path)
      return { branchDeleted: false }
    },
    jobCommits: (_root: string, base: string, tip: string) => commitsOn(base, tip),
    jobBranchDelete: (_root: string, branch: string, tip: string) => {
      if (app.git.tip(branch) !== tip) return false
      app.branchesGone.push([branch, tip])
      return true
    },
    jobReportRemove: (jobId: string) => {
      app.reportsGone.push(jobId)
    },
    jobCommit: (folder: string, branch: string) => {
      app.onCommit?.()
      return app.git.commands.jobCommit(folder, branch)
    },
    jobReportRead: () => 'All of it.',
    // The check goes on for as long as a test looks.
    jobCheckRun: () => new Promise(() => undefined),
    snapshotDiff: (_root: string, _id: string, from: { id: string }, to: { id: string }) => ({
      fromTree: from.id,
      toTree: to.id,
      files: [{ path: 'a.ts', oldPath: null, change: 'added', added: 1, removed: 0 }],
      total: 1,
      added: 1,
      removed: 0,
      tooLarge: 0
    }),
    snapshotPatch: (_root: string, _id: string, _from: object, _to: object, path: string) =>
      path === 'a.ts' ? { patch: '@@ -0,0 +1 @@\n+a\n', binary: false, truncated: false } : null,
    sessionOpen: (request: { sessionId: string }, on: (event: SessionEvent) => void) => {
      app.sessions.set(request.sessionId, on)
      return { providerSessionId: 'x', running: false, pendingStart: null }
    },
    sessionSetOptions: (_id: string, options: { access: string }) => {
      app.capped.push(options.access)
    },
    sessionSend: (threadId: string, _id: string, _text: string, _images: unknown, how: { limited: boolean }) => {
      app.sent.push({ threadId, limited: how.limited })
    },
    sessionInterrupt: (threadId: string) =>
      app.sessions.get(threadId)?.({ type: 'turnDone', ok: false, stopped: true, costUsd: 0, durationMs: null }),
    gitStatus: () => ({ isRepo: true, problem: null, branch: 'main', files: [] })
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        async (...args: Array<never>) => {
          app.before?.(name)
          const fake = known[name] ?? (app.git.commands as Record<string, (...args: Array<never>) => unknown>)[name]
          return (await fake?.(...args)) ?? null
        }
    }
  )
  return { ...actual, ipc }
})

vi.mock('@/features/notifications/utils', () => ({ notify: () => Promise.resolve(false) }))

const settle = (ms = 400) => vi.advanceTimersByTimeAsync(ms)

let dispatches = 0

const ask = async (command: Command, ms = 400, deviceId = 'phone') => {
  dispatches += 1
  const dispatchId = dispatches
  const reply = new Promise<Outcome>((resolve) => app.replies.set(dispatchId, resolve))
  app.onMessage?.({ type: 'command', dispatchId, deviceId, command })
  await settle(ms)
  return reply
}

const resultOf = async <T extends CommandType>(command: Extract<Command, { type: T }>, ms?: number) => {
  const outcome = await ask(command, ms)
  if (outcome.status === 'error') throw new Error(outcome.error.message)
  return outcome.result as ResultFor<T>
}

const refusalOf = async (command: Command) => {
  const outcome = await ask(command)
  return outcome.status === 'error' ? outcome.error.code : `went through: ${outcome.result.type}`
}

const act = (jobId: string, what: JobAct) => resultOf<'actOnJob'>({ type: 'actOnJob', jobId, act: what })

const refusedAct = (jobId: string, what: JobAct) => refusalOf({ type: 'actOnJob', jobId, act: what })

const look = async <Action extends JobLookAction>(jobId: string, action: Action) => {
  const { look: shown } = await resultOf<'previewJob'>({ type: 'previewJob', jobId, action })
  return { ...shown, facts: shown.facts as Extract<JobLookFacts, { action: Action }> }
}

const mergeOf = ({ id, facts }: Awaited<ReturnType<typeof look<'merge'>>>): Extract<JobAct, { type: 'merge' }> => ({
  type: 'merge',
  lookId: id,
  commit: facts.proof.commit ?? '',
  target: facts.target,
  asIs: facts.asIs
})

const queue = (jobId: string, when: JobWhen, runsOnAuto?: boolean) =>
  ask({ type: 'queueJob', jobId, when, ...(runsOnAuto !== undefined && { runsOnAuto }) })

const must = (id: string): Job => {
  const job = findJob(id)
  if (!job) throw new Error(`No job ${id}`)
  return job
}

const groupOf = (id: string) => {
  refreshNow()
  return useJobs.getState().views.get(id)?.group
}

const project = { id: P1, name: 'p1', path: ROOT } as unknown as Project

const account = { id: 'claude:default', kind: 'claude', enabled: true, displayName: 'Claude' }

const put = (jobs: ReadonlyArray<Job>, threads: ReadonlyArray<Thread> = []) => {
  useWorkspace.setState({ threads: [...threads], projects: [project] })
  useJobs.setState({ jobs: [...jobs] })
  refreshNow()
}

const FILES = { 'a.txt': '1' }

// A job that was handed in, with its branch and its worktree, and with results about exactly its files.
const handedIn = (id: string, patch: Partial<Job> = {}) => {
  const { git } = app
  git.commands.worktreeCreate('', '', id, 'main', { fromRemote: false, keepsLocal: false })
  git.write(`/wt/${id}`, { [`${id}.ts`]: id })
  const made = git.commands.jobCommit(`/wt/${id}`, id)
  if (made.kind !== 'done') throw new Error('Not committed')
  const { commit, tree } = made
  const at = Date.now() - 60_000
  return running(id, {
    recipe: 'standard',
    phase: { kind: 'handedIn', at: at + 40 },
    startedAt: at,
    endedAt: at + 40,
    work: { base: 'main', branch: id, path: `/wt/${id}` },
    baseCommit: git.mergeBase(commit, git.tip('main')),
    handIn: aHandIn(at),
    change: {
      at: at + 10,
      tree,
      snapshot: commit,
      added: 1,
      removed: 0,
      fileCount: 1,
      files: [`${id}.ts`],
      inputs: [],
      problem: null,
      notCommitted: null,
      isOnBase: false,
      kind: 'code'
    },
    check: aCheck('passed', { at: at + 20, tree, command: COMMAND }),
    review: aReview('pass', { at: at + 30, tree }),
    ...patch
  })
}

const paused = (id: string) =>
  handedIn(id, { handIn: null, check: null, review: null, phase: { kind: 'running', at: Date.now() - 1000 } })

const threadFor = (id: string, patch: Partial<Thread> = {}) =>
  threadOf(id, { lastTurnStatus: 'done', lastTurnEndedAt: Date.now() - 60_000, ...patch })

const openLandingBranch = () => {
  app.git.branches.set('landing/tonight', app.git.tip('main'))
  const at = Date.now()
  useJobs.setState({
    landModes: { [P1]: 'collect' },
    nights: [{ projectId: P1, branch: 'landing/tonight', base: 'main', at, lastAt: at, finish: null }]
  })
}

const fromAna = aRequest({ requester: 'ana-k', access: 'supervised' })

let stops: Array<() => void> = []

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(T0 + 10 * HOUR)
  app.git = new FakeGit(FILES)
  app.uncommitted = 0
  app.files = 'one'
  app.gitProblem = null
  app.removeProblem = null
  app.before = null
  app.onCommit = null
  toasts.length = 0
  for (const list of [app.events, app.removed, app.branchesGone, app.reportsGone, app.sent, app.capped]) list.length = 0
  app.sessions.clear()
  useProviders.setState({ instances: [account as unknown as ProviderInstance], load: () => Promise.resolve() })
  useWorkspace.setState({ threads: [], projects: [project] })
  useJobs.setState({
    jobs: [],
    views: new Map(),
    // Nothing starts by itself.
    isPaused: true,
    limits: { total: 3, perProject: 2 },
    checks: { [P1]: { command: COMMAND, minutes: 20, confirmedAt: 1 } },
    landModes: {},
    recipes: [],
    nights: [],
    tidies: [],
    merges: {},
    reviews: {},
    teamProjects: {},
    awayFrom: null,
    seenAt: Date.now(),
    projectFilter: null,
    lastProjectId: null
  })
  stops = [watchJobs(() => Promise.resolve()), watchRemote()]
  await settle()
  app.onMessage?.({ type: 'connections', count: 1, desktops: 0 })
  await settle()
  app.events.length = 0
})

afterEach(async () => {
  for (const stop of stops) stop()
  useJobs.setState({ jobs: [], views: new Map() })
  useWorkspace.setState({ threads: [] })
  await settle()
  vi.useRealTimers()
})

describe('reading the board', () => {
  it('gives every open job, the newest finished ones and the state of the board', async () => {
    put([
      aJob('p', { order: 2 }),
      queued('w', 1),
      aJob('f', { phase: { kind: 'finished', at: Date.now(), how: 'accepted' } })
    ])
    const { cards, state, omitted } = await resultOf<'getJobBoard'>({ type: 'getJobBoard' })
    expect(cards.map(({ id, column }) => [id, column])).toEqual([
      ['w', 'waiting'],
      ['p', 'pending'],
      ['f', 'done']
    ])
    expect(omitted).toBe(0)
    expect(state.counts).toEqual({ pending: 1, waiting: 1, implementing: 0, needsYou: 0, toReview: 0, finished: 1 })
    expect(state.factory).toMatchObject({ paused: true, state: 'paused', total: 3, perProject: 2, limitMax: 10 })
    expect(state.projects).toMatchObject([{ projectId: P1, mode: 'ask', hasCheck: true, review: true, ready: 0 }])
  })

  it('pages finished jobs and finds jobs by their words', async () => {
    const at = Date.now()
    const finished = [1, 2, 3].map((n) =>
      aJob(`f${n}`, { endedAt: at + n, phase: { kind: 'finished', at: at + n, how: 'accepted' } })
    )
    put([...finished, aJob('p', { title: 'Fix the login', description: 'On Safari' })])
    const page = await resultOf<'listFinishedJobs'>({ type: 'listFinishedJobs', offset: 1, limit: 1 })
    expect([page.cards.map(({ id }) => id), page.hasMore]).toEqual([['f2'], true])
    const found = await resultOf<'searchJobs'>({ type: 'searchJobs', text: 'safari LOGIN' })
    expect(found.cards.map(({ id }) => id)).toEqual(['p'])
    expect(await refusalOf({ type: 'listFinishedJobs', offset: -1 })).toBe('badRequest')
    expect(await refusalOf({ type: 'searchJobs', text: 'x'.repeat(201) })).toBe('badRequest')
  })

  it('reads the files, commits and patches of one job, and refuses a list that is out of date', async () => {
    put([handedIn('a')], [threadFor('a')])
    const { commit, commits, changes } = await resultOf<'getJobChanges'>({ type: 'getJobChanges', jobId: 'a' })
    expect(commit).toBe(app.git.tip('a'))
    expect(commits.map((one) => one.commit)).toEqual([commit])
    expect(changes.files).toMatchObject([{ path: 'a.ts', change: 'added', added: 1 }])
    const patch = { type: 'getJobChangePatch', jobId: 'a', commit, path: 'a.ts' } as const
    expect((await resultOf<'getJobChangePatch'>(patch)).patch).toContain('+a')
    expect(await refusalOf({ ...patch, path: '../secret' })).toBe('notFound')
    expect(await refusalOf({ ...patch, commit: 'c1' })).toBe('invalidState')
    expect(await refusalOf({ type: 'getJobReport', jobId: 'a' })).toBe('notFound')
  })
})

describe('changes of the board', () => {
  const changes = () => app.events.filter((event) => event.type === 'jobsChanged')

  it('sends the cards that changed and the ids that are gone, and nothing while nothing changes', async () => {
    put([aJob('a'), aJob('b')])
    await settle()
    app.events.length = 0
    useWorkspace.setState({ threads: [threadFor('other', { title: 'streams' })] })
    await settle()
    expect(changes()).toEqual([])
    useJobs.getState().change('a', (job) => ({ ...job, title: 'Another title' }))
    await settle()
    expect(changes().map(({ cards, removed }) => [cards.map(({ title }) => title), removed])).toEqual([
      [['Another title'], []]
    ])
    app.events.length = 0
    useJobs.getState().remove(new Set(['b']))
    await settle()
    expect(changes()).toMatchObject([{ cards: [], removed: ['b'], state: { counts: { pending: 1 } } }])
  })

  it('splits a long change over several events', async () => {
    useJobs.setState({ jobs: Array.from({ length: 450 }, (_, index) => aJob(`j${index}`, { order: index })) })
    await settle()
    expect(changes().map(({ cards, state }) => [cards.length, state !== null])).toEqual([
      [200, true],
      [200, false],
      [50, false]
    ])
  })

  it('tells once that a job that was read is out of date', async () => {
    put([aJob('a')])
    await resultOf<'getJob'>({ type: 'getJob', jobId: 'a' })
    await settle(2_000)
    const told = () => app.events.filter((event) => event.type === 'jobChanged')
    expect(told()).toEqual([])
    useJobs.getState().change('a', (job) => ({ ...job, description: 'More to say' }))
    await settle(2_000)
    useJobs.getState().change('a', (job) => ({ ...job, description: 'Even more' }))
    await settle(2_000)
    expect(told()).toEqual([{ type: 'jobChanged', jobId: 'a' }])
  })

  it('keeps an eye on the 50 jobs read last, and tells the phones about one that goes', async () => {
    put(Array.from({ length: 51 }, (_, index) => aJob(`j${index}`, { order: index })))
    for (let index = 0; index < 51; index += 1) {
      await resultOf<'getJob'>({ type: 'getJob', jobId: `j${index}` }, 0)
    }
    await settle(2_000)
    const told = () => app.events.flatMap((event) => (event.type === 'jobChanged' ? [event.jobId] : []))
    expect(told()).toEqual(['j0'])
    useJobs.getState().change('j50', (job) => ({ ...job, description: 'More to say' }))
    await settle(2_000)
    expect(told()).toEqual(['j0', 'j50'])
  })
})

describe('adding and changing jobs', () => {
  it('adds what the phone wrote, and nothing when one of them is wrong', async () => {
    const { jobIds } = await resultOf<'addJobs'>({
      type: 'addJobs',
      jobs: [
        { title: 'First', doneWhen: ['It works'], recipe: 'quick', kind: 'research', review: false },
        { title: 'Second', projectId: P1 }
      ]
    })
    expect(jobIds.map((id) => must(id).title)).toEqual(['First', 'Second'])
    expect(must(jobIds[0] ?? '')).toMatchObject({
      projectId: P1,
      recipe: 'quick',
      kind: 'research',
      kindBy: 'user',
      wantsReview: false,
      doneWhen: [{ text: 'It works' }],
      request: null,
      textBy: null
    })
    expect(useJobs.getState().reviews).toEqual({ [P1]: false })
    const before = useJobs.getState().jobs.length
    for (const wrong of [
      { title: ' ' },
      { title: 'x'.repeat(161) },
      { title: 'a', recipe: 'made-up' },
      { title: 'a', doneWhen: ['x'.repeat(1001)] },
      { title: 'a', choice: { providerId: 'nobody', model: null, effort: null } }
    ]) {
      expect(await refusalOf({ type: 'addJobs', jobs: [{ title: 'Fine' }, wrong] })).toBe('badRequest')
    }
    expect(await refusalOf({ type: 'addJobs', jobs: [{ title: 'a', projectId: 'elsewhere' }] })).toBe('notFound')
    expect(useJobs.getState().jobs).toHaveLength(before)
  })

  it('refuses a project of another computer with a clear reason', async () => {
    const there = { ...project, id: 'env:p9' as ProjectId, environmentId: 'env' } as Project
    useWorkspace.setState({ projects: [project, there] })
    const outcome = await ask({ type: 'addJobs', jobs: [{ title: 'a', projectId: 'env:p9' }] })
    expect(outcome).toMatchObject({ status: 'error', error: { code: 'invalidState' } })
  })

  it('changes only what was sent, and never who asked for it', async () => {
    put([aJob('a', { request: fromAna, textBy: 'ana-k', doneWhen: [{ id: 'd1', text: 'Old' }], recipe: 'auto' })])
    await resultOf<'editJob'>({
      type: 'editJob',
      jobId: 'a',
      edit: { title: 'New', points: [{ id: 'd1', text: 'Old, better' }, { text: 'Another' }] }
    })
    expect(must('a')).toMatchObject({ title: 'New', description: '', request: fromAna, textBy: 'ana-k' })
    expect(must('a').doneWhen).toMatchObject([{ id: 'd1', text: 'Old, better' }, { text: 'Another' }])
    expect(await refusalOf({ type: 'editJob', jobId: 'a', edit: {} })).toBe('badRequest')
    expect(await refusalOf({ type: 'editJob', jobId: 'a', edit: { points: [{ id: 'x', text: 'a' }] } })).toBe(
      'badRequest'
    )
  })

  it('counts a job that needs the user in the Inbox once, also without a thread', async () => {
    const failed = (id: string) => queued(id, 1, { startError: 'No Git here' })
    const thread = threadFor('a')
    put([{ ...failed('a'), threadId: thread.id }, failed('b')], [thread])
    expect([groupOf('a'), groupOf('b')]).toEqual(['needsYou', 'needsYou'])
    const { inbox } = await resultOf<'getInbox'>({ type: 'getInbox' })
    expect(inbox).toMatchObject({ needsYou: [{ threadId: thread.id, jobId: 'a' }], jobs: ['b'], count: 2 })
  })

  it('makes one job of a thread that is sent twice', async () => {
    const thread = { ...threadFor('t'), projectId: P1 }
    put([], [thread])
    const command = { type: 'addJobFromThread', threadId: thread.id, requestId: 'r1' } as const
    const first = await resultOf<'addJobFromThread'>(command)
    useJobs.setState({ jobs: [] })
    expect(await resultOf<'addJobFromThread'>(command)).toEqual(first)
    expect(useJobs.getState().jobs).toEqual([])
  })

  it('gives a merge of a worktree that is sent again its first answer', async () => {
    put([])
    const merge = {
      type: 'mergeWorktree',
      threadId: 'gone',
      lookId: 'l',
      squash: true,
      removeWorktree: false,
      deleteBranch: false,
      requestId: 'm1'
    } as const
    expect(await refusalOf(merge)).toBe('notFound')
    useWorkspace.setState({ threads: [{ ...threadFor('a'), id: 'gone' }] })
    expect(await refusalOf(merge)).toBe('notFound')
    expect(await refusalOf({ ...merge, requestId: 'm2' })).toBe('invalidState')
  })

  it('keeps a job with a thread in its project', async () => {
    const other = { ...project, id: 'p2' as ProjectId, name: 'p2', path: '/code/p2' }
    put([handedIn('a')], [threadFor('a')])
    useWorkspace.setState({ projects: [project, other] })
    expect(await refusalOf({ type: 'editJob', jobId: 'a', edit: { projectId: 'p2' } })).toBe('invalidState')
  })

  it('makes jobs of follow-ups that stay with whoever asked for the job', async () => {
    const handIn = { ...aHandIn(5), followUps: ['One', 'Two'] }
    put([handedIn('a', { handIn, request: fromAna, textBy: 'ana-k' })], [threadFor('a')])
    const { jobIds } = await resultOf<'addJobFollowUps'>({ type: 'addJobFollowUps', jobId: 'a', at: 5, picks: [1] })
    expect(jobIds.map(must)).toMatchObject([{ title: 'Two', request: fromAna, textBy: 'ana-k' }])
    const { job } = await resultOf<'getJob'>({ type: 'getJob', jobId: 'a' })
    expect(job.handIn).toMatchObject({ followUps: ['One', 'Two'], addedFollowUps: [1] })
    expect(job.card.askedBy).toEqual(job.askedBy)
    expect(job.card.askedBy?.access).toBe(fromAna.access)
    const again = { type: 'addJobFollowUps', jobId: 'a' } as const
    expect(await refusalOf({ ...again, at: 4, picks: [0] })).toBe('invalidState')
    expect(await refusalOf({ ...again, at: 5, picks: [2] })).toBe('badRequest')
    const { jobId } = await resultOf<'copyJob'>({ type: 'copyJob', jobId: 'a' })
    expect(must(jobId)).toMatchObject({ request: fromAna, textBy: 'ana-k', threadId: null })
  })
})

describe('when a job starts', () => {
  it('queues it for a wave, after others or at a time, and takes that back', async () => {
    put([aJob('a'), queued('b', 1)])
    const { when } = await resultOf<'getJobWhen'>({ type: 'getJobWhen', jobId: 'a' })
    expect(when).toMatchObject({ wave: 1, nextWave: 2, wavesNeedMerge: true, after: [], startAt: null })
    expect(when.waves).toEqual([
      { wave: 1, jobs: 1, ahead: 0, new: false },
      { wave: 2, jobs: 0, ahead: 1, new: true }
    ])
    const { undoId } = await resultOf<'queueJob'>({ type: 'queueJob', jobId: 'a', when: { type: 'wave', wave: 2 } })
    expect(must('a')).toMatchObject({ wave: 2, phase: { kind: 'queued' } })
    await resultOf<'undoJobMove'>({ type: 'undoJobMove', undoId: undoId ?? '' })
    expect(must('a')).toMatchObject({ wave: null, phase: { kind: 'pending' } })
    expect(await refusalOf({ type: 'undoJobMove', undoId: undoId ?? '' })).toBe('invalidState')
    await queue('a', { type: 'after', jobIds: ['b'] })
    expect(must('a')).toMatchObject({ after: ['b'], wave: 1 })
    await queue('a', { type: 'at', at: Date.now() + 60_000 })
    expect(must('a')).toMatchObject({ wave: null, startAt: Date.now() + 60_000 - 400 })
  })

  it('refuses times, waves and jobs that cannot be', async () => {
    put([aJob('a'), queued('b', 1, { after: ['a'] })])
    const year = 365 * 24 * 60 * 60 * 1000
    for (const when of [
      { type: 'at', at: Date.now() + year + 60_000 },
      { type: 'at', at: Date.now() - 60 * 60_000 },
      { type: 'at', at: 1.5 },
      { type: 'wave', wave: 9 },
      { type: 'after', jobIds: ['a'] },
      { type: 'after', jobIds: ['gone'] },
      { type: 'after', jobIds: [] }
    ] satisfies Array<JobWhen>) {
      expect(await queue('a', when)).toMatchObject({ status: 'error', error: { code: 'badRequest' } })
    }
    // It would wait for itself.
    expect(await queue('a', { type: 'after', jobIds: ['b'] })).toMatchObject({ error: { code: 'invalidState' } })
    expect(must('a').phase.kind).toBe('pending')
  })

  it('puts a job on Auto only where the desktop offers that', async () => {
    put([aJob('mine', { recipe: 'standard' }), aJob('theirs', { recipe: 'standard', request: fromAna })])
    expect(await queue('theirs', { type: 'room' }, true)).toMatchObject({ error: { code: 'invalidState' } })
    expect(must('theirs').choice).toBeNull()
    await queue('mine', { type: 'room' }, true)
    expect(must('mine').choice?.access).toBe('auto')
  })

  it('offers no undo for a job that starts at once, and starts it on Auto', async () => {
    useJobs.setState({ isPaused: false })
    put([aJob('a', { recipe: 'standard' })])
    expect(
      await resultOf<'queueJob'>({ type: 'queueJob', jobId: 'a', when: { type: 'room' }, runsOnAuto: true })
    ).toEqual({
      type: 'queueJob',
      undoId: null
    })
    expect(must('a').phase.kind).toBe('running')
    await settle(5_000)
    const { threads } = useWorkspace.getState()
    expect(threads.find(({ id }) => id === must('a').threadId)?.choice?.access).toBe('auto')
  })
})

describe('taking a move back', () => {
  const queued2 = async () => {
    put([aJob('a')])
    const { undoId } = await resultOf<'queueJob'>({ type: 'queueJob', jobId: 'a', when: { type: 'wave', wave: 1 } })
    return { type: 'undoJobMove', undoId: undoId ?? '' } as const
  }

  it('is possible for a quarter of an hour', async () => {
    const undo = await queued2()
    await settle(15 * 60_000)
    expect(await refusalOf(undo)).toBe('invalidState')
    expect(must('a').phase.kind).toBe('queued')
  })

  it('is over when the remote is switched off, not when a phone is away for a moment', async () => {
    const first = await queued2()
    app.onMessage?.({ type: 'connections', count: 0, desktops: 0 })
    app.onMessage?.({ type: 'connections', count: 1, desktops: 0 })
    await resultOf<'undoJobMove'>(first)
    const second = await queued2()
    const status = { enabled: false, devices: [] } as unknown as RemoteStatus
    useRemote.setState({ status })
    useRemote.setState({ status: { ...status, enabled: true } })
    expect(await refusalOf(second)).toBe('invalidState')
  })

  it('is refused while the job is being merged', async () => {
    const failed = aCheck('failed', { at: Date.now() - 1000, command: COMMAND })
    put([handedIn('a', { check: failed })], [threadFor('a')])
    const shown = await look('a', 'finish')
    const { undoId } = await act('a', { type: 'finish', lookId: shown.id, deleteWork: false })
    const landing = { by: 'owner', target: 'main', at: 1, isAsIs: false, shown: null, move: null, rounds: 0 } as const
    useJobs.getState().change('a', (job) => ({ ...job, landing: { ...landing, batch: null, problem: null } }))
    expect(await refusalOf({ type: 'undoJobMove', undoId: undoId ?? '' })).toBe('invalidState')
    expect(must('a').phase.kind).toBe('finished')
  })
})

describe('when the desktop asks at the same time', () => {
  it('keeps what the phone chose when that question goes away', async () => {
    put([aJob('a')])
    moveJob('a', 'waiting')
    expect(useJobDialogs.getState().ask).toMatchObject({ kind: 'queue', jobId: 'a' })
    const { undoId } = await resultOf<'queueJob'>({ type: 'queueJob', jobId: 'a', when: { type: 'wave', wave: 1 } })
    expect(useJobDialogs.getState().ask).toBeNull()
    answerHow(null)
    expect(must('a')).toMatchObject({ wave: 1, phase: { kind: 'queued' } })
    await resultOf<'undoJobMove'>({ type: 'undoJobMove', undoId: undoId ?? '' })
    expect(must('a').phase.kind).toBe('pending')
  })
})

describe('a request that is sent again', () => {
  const add = (requestId: string, title = 'One') =>
    ({ type: 'addJobs', jobs: [{ title }], requestId }) satisfies Command

  const count = () => useJobs.getState().jobs.length

  it('gets the first answer, and adds nothing again', async () => {
    const first = await ask(add('r1'))
    expect(await ask(add('r1'))).toEqual(first)
    expect(count()).toBe(1)
    await ask(add('r2'))
    expect(count()).toBe(2)
    // Without an id, as before.
    await ask({ type: 'addJobs', jobs: [{ title: 'One' }] })
    expect(count()).toBe(3)
  })

  it('is refused with other content, and is another one from another phone', async () => {
    await ask(add('r1'))
    expect(await refusalOf(add('r1', 'Two'))).toBe('badRequest')
    expect(await refusalOf({ type: 'copyJob', jobId: 'x', requestId: 'r1' })).toBe('badRequest')
    expect(count()).toBe(1)
    await ask(add('r1', 'Two'), 400, 'tablet')
    expect(count()).toBe(2)
  })

  it('takes no empty or endless id', async () => {
    expect(await refusalOf(add(''))).toBe('badRequest')
    expect(await refusalOf(add('x'.repeat(65)))).toBe('badRequest')
    expect(count()).toBe(0)
  })

  it('waits for the first one while that is still at work', async () => {
    put([paused('a')], [threadFor('a')])
    const { id } = await look('a', 'stop')
    const stop = {
      type: 'actOnJob',
      jobId: 'a',
      act: { type: 'stop', lookId: id, loses: 'worktree' },
      requestId: 'r1'
    } satisfies Command
    const [first, second] = await Promise.all([ask(stop, 0), ask(stop, 0)])
    expect(first).toMatchObject({ status: 'ok', result: { done: true } })
    expect(second).toEqual(first)
    expect(app.removed).toEqual(['/wt/a'])
    expect(await ask(stop)).toEqual(first)
  })

  it('answers an undo that went through the same way again', async () => {
    put([aJob('a'), queued('b', 1)])
    const { undoId } = await resultOf<'queueJob'>({ type: 'queueJob', jobId: 'a', when: { type: 'wave', wave: 2 } })
    const undo = { type: 'undoJobMove', undoId: undoId ?? '', requestId: 'r1' } satisfies Command
    expect(await ask(undo)).toMatchObject({ status: 'ok' })
    expect(await ask(undo)).toMatchObject({ status: 'ok' })
  })

  it('is forgotten after a while', async () => {
    await ask(add('r1'))
    await settle(15 * 60_000 + 1)
    await ask(add('r1'))
    expect(count()).toBe(2)
  })
})

describe('jobs somebody else asked for', () => {
  it('asks before it starts one, and starts it for them', async () => {
    put([aJob('a', { request: fromAna })])
    const refused = await act('a', { type: 'start' })
    expect(refused).toMatchObject({ done: false, look: { facts: { action: 'start', canStartAsMine: true } } })
    expect(must('a').phase.kind).toBe('pending')
    const { id, facts } = await look('a', 'start')
    expect(facts.askedBy).toEqual({ name: 'ana-k', access: 'supervised', url: null })
    expect(await act('a', { type: 'start', lookId: id })).toMatchObject({ done: true })
    await settle(5_000)
    expect(must('a').request).toEqual(fromAna)
    expect(app.capped.at(-1)).toBe('supervised')
    expect(app.sent.map(({ limited }) => limited)).toEqual([true])
  })

  it('makes it the user’s own only by the command for that, with the look it was asked with', async () => {
    put([aJob('a', { request: fromAna, textBy: 'ana-k' })])
    const { id } = await look('a', 'start')
    expect(await act('a', { type: 'startAsMine', lookId: 'made-up' })).toMatchObject({ done: false })
    expect(must('a').request).toEqual(fromAna)
    expect(await act('a', { type: 'startAsMine', lookId: id })).toMatchObject({ done: true })
    expect(must('a')).toMatchObject({ request: null, textBy: null })
  })

  it('has no such thing for a job that began for them', async () => {
    const work = { recipe: 'standard', request: fromAna, phase: { kind: 'paused', at: 1, why: 'user' } } as const
    put([handedIn('a', { ...work, handIn: null, check: null, review: null })], [threadFor('a')])
    const { id, facts } = await look('a', 'start')
    expect(facts.canStartAsMine).toBe(false)
    expect(await refusedAct('a', { type: 'startAsMine', lookId: id })).toBe('invalidState')
    expect(must('a').request).toEqual(fromAna)
  })

  it('keeps their access when the phone asks for changes', async () => {
    put([handedIn('a', { request: fromAna })], [threadFor('a')])
    expect(await act('a', { type: 'askChanges', text: 'Smaller, please' })).toMatchObject({ done: true })
    await settle(5_000)
    expect(must('a')).toMatchObject({ request: fromAna, phase: { kind: 'running' } })
    expect(app.sent.map(({ limited }) => limited)).toEqual([true])
  })

  it('runs their check only for the files the phone was shown', async () => {
    const waiting = { request: fromAna, check: null, review: null }
    put([handedIn('a', { ...waiting, phase: { kind: 'running', at: Date.now() - 60_000 } })], [threadFor('a')])
    const { job } = await resultOf<'getJob'>({ type: 'getJob', jobId: 'a' })
    const { tree = null, at = 0 } = must('a').change ?? {}
    expect(job.check?.asksFor).toEqual({ by: 'ana-k', tree, at })
    expect(await refusedAct('a', { type: 'allowCheck', tree: 'other files', at })).toBe('invalidState')
    expect(must('a').checkYes).toBeNull()
    await act('a', { type: 'allowCheck', tree, at })
    expect(must('a').checkYes?.tree).toBe(tree)
  })

  it('tells two looks at files without Git apart by their time', async () => {
    const waiting = { request: fromAna, check: null, review: null }
    const plain = handedIn('a', { ...waiting, phase: { kind: 'running', at: Date.now() - 60_000 } })
    put([{ ...plain, change: plain.change && { ...plain.change, tree: null } }], [threadFor('a')])
    const { job } = await resultOf<'getJob'>({ type: 'getJob', jobId: 'a' })
    const shown = job.check?.asksFor
    if (!shown) throw new Error('It asks for no check')
    expect(shown.tree).toBeNull()
    const later = shown.at + 5
    useJobs.getState().change('a', (now) => ({ ...now, change: now.change && { ...now.change, at: later } }))
    expect(await refusedAct('a', { type: 'allowCheck', tree: null, at: shown.at })).toBe('invalidState')
    expect(must('a').checkYes).toBeNull()
    await act('a', { type: 'allowCheck', tree: null, at: later })
    expect(must('a').checkYes).not.toBeNull()
  })
})

describe('merging from the phone', () => {
  it('merges exactly what was shown, and takes that back', async () => {
    put([handedIn('a')], [threadFor('a')])
    const before = app.git.tip('main')
    const shown = await look('a', 'merge')
    expect(shown.facts).toMatchObject({
      target: 'main',
      targetCommit: before,
      asIs: false,
      canMerge: true,
      proof: { commit: app.git.tip('a'), check: 'passed', review: 'passed', files: 1 }
    })
    expect(await act('a', mergeOf(shown))).toMatchObject({ done: true, look: null })
    await settle(3_000)
    expect(app.git.filesOn('main')).toEqual({ ...FILES, 'a.ts': 'a' })
    const { state } = await resultOf<'getJobBoard'>({ type: 'getJobBoard' })
    const record = state.projects[0]?.lastMerge
    expect(record).toMatchObject({ target: 'main', jobs: [{ jobId: 'a' }], undoing: false })
    const undo = { type: 'undoJobsMerge', projectId: P1 } as const
    expect(await refusalOf({ ...undo, commit: 'another' })).toBe('invalidState')
    await resultOf<'undoJobsMerge'>({ ...undo, commit: record?.commit ?? '' })
    expect(app.git.tip('main')).toBe(before)
    expect(groupOf('a')).toBe('toReview')
  })

  it.each<[string, () => void]>([
    ['the files', () => app.git.write('/wt/a', { 'a.ts': 'sneaked in' })],
    ['the commit', () => app.git.commitOn('a', { 'b.ts': 'more' })],
    ['the target', () => app.git.commitOn('main', { 'owner.txt': 'mine' })],
    [
      'the check',
      () => useJobs.getState().change('a', (job) => ({ ...job, check: aCheck('failed', { at: Date.now() }) }))
    ],
    ['the way to merge', () => openLandingBranch()]
  ])('refuses with a new look when %s changed since', async (_name, change) => {
    put([handedIn('a')], [threadFor('a')])
    const shown = await look('a', 'merge')
    change()
    const answer = await act('a', mergeOf(shown))
    expect(answer.done).toBe(false)
    expect(answer.look?.id).not.toBe(shown.id)
    expect(must('a').landing).toBeNull()
    await settle(3_000)
    expect(app.git.moves).toEqual([])
  })

  it('refuses a merge without a look, with an old one, or with other words than the look’s', async () => {
    put([handedIn('a'), handedIn('b')], [threadFor('a'), threadFor('b')])
    const shown = await look('a', 'merge')
    const right = mergeOf(shown)
    expect(await act('a', { ...right, lookId: 'made-up' })).toMatchObject({ done: false })
    expect(await act('b', right)).toMatchObject({ done: false })
    expect(await refusedAct('a', { ...right, asIs: true })).toBe('badRequest')
    expect(await refusedAct('a', { ...right, target: 'release' })).toBe('badRequest')
    await settle(15 * 60_000)
    expect(await act('a', right)).toMatchObject({ done: false })
    expect(app.git.moves).toEqual([])
  })

  it('lands work nothing vouches for only after the phone was told so', async () => {
    put([handedIn('a', { check: null })], [threadFor('a')])
    const shown = await look('a', 'merge')
    expect(shown.facts).toMatchObject({ asIs: true, proof: { check: 'missing' } })
    expect(shown.lines.some(({ warn }) => warn)).toBe(true)
    expect(await refusedAct('a', { ...mergeOf(shown), asIs: false })).toBe('badRequest')
    expect(app.git.moves).toEqual([])
    await act('a', mergeOf(shown))
    await settle(3_000)
    expect(app.git.moves).toHaveLength(1)
  })

  it('stops an as-is merge when files change after the yes', async () => {
    put([handedIn('a', { check: null })], [threadFor('a')])
    const shown = await look('a', 'merge')
    app.onCommit = () => app.git.write('/wt/a', { 'a.ts': 'sneaked in' })
    await act('a', mergeOf(shown))
    await settle(3_000)
    expect(app.git.moves).toEqual([])
    expect(must('a').landing?.problem).toEqual({ kind: 'changed' })
  })

  it('stops a merge when a commit comes right after the yes', async () => {
    put([handedIn('a')], [threadFor('a')])
    const shown = await look('a', 'merge')
    let looks = 0
    app.before = (call) => {
      // The first is the look before the yes counts, the second is the lane's own.
      if (call !== 'jobLandLook') return
      looks += 1
      if (looks === 2) app.git.commitOn('a', { 'b.ts': 'more' })
    }
    expect(await act('a', mergeOf(shown))).toMatchObject({ done: true })
    await settle(5_000)
    expect(looks).toBeGreaterThan(1)
    expect(app.git.moves).toEqual([])
    expect(must('a').landing?.problem).toEqual({ kind: 'changed' })
  })

  it('offers only to call off a merge that waits, and refuses to stop the job', async () => {
    put([handedIn('a')], [threadFor('a')])
    const shown = await look('a', 'merge')
    const answers: Array<Promise<Outcome>> = []
    let offered: ReadonlyArray<string> = []
    app.before = (call) => {
      if (call !== 'jobCommit') return
      app.before = null
      for (const type of ['pause', 'handIn', 'stopForReview'] as const) {
        answers.push(ask({ type: 'actOnJob', jobId: 'a', act: { type } }, 0))
      }
      offered = jobActions(must('a'), useJobs.getState().views.get('a') as JobView, true)
    }
    await act('a', mergeOf(shown))
    await settle(3_000)
    expect(offered).toEqual(['cancelMerge'])
    expect(await Promise.all(answers)).toMatchObject(answers.map(() => ({ error: { code: 'invalidState' } })))
    expect(answers).toHaveLength(3)
    expect(must('a').phase).toMatchObject({ kind: 'finished', how: 'merged' })
  })

  it('offers its agent for a conflict and merges nothing', async () => {
    put([handedIn('a')], [threadFor('a')])
    app.git.commitOn('main', { 'a.ts': 'owner' })
    const shown = await look('a', 'merge')
    expect(shown.facts).toMatchObject({ canMerge: false, canLetAgentMerge: true, conflicts: ['a.ts'] })
    expect(await refusedAct('a', mergeOf(shown))).toBe('invalidState')
    expect(await act('a', { type: 'letAgentMerge', lookId: shown.id })).toMatchObject({ done: true })
    expect(must('a').phase.kind).toBe('running')
    expect(app.git.moves).toEqual([])
  })

  it('merges every ready job, leaves out what nothing vouches for, and refuses when one changed', async () => {
    put(
      [handedIn('a'), handedIn('b'), handedIn('c', { check: null })],
      [threadFor('a'), threadFor('b'), threadFor('c')]
    )
    const preview = () => resultOf<'previewJobsMerge'>({ type: 'previewJobsMerge', projectId: P1 })
    const { look: shown } = await preview()
    expect([shown.going.map(({ jobId }) => jobId), shown.left.map(({ jobId }) => jobId)]).toEqual([['a', 'b'], ['c']])
    app.git.write('/wt/b', { 'b.ts': 'changed' })
    const merge = { type: 'mergeJobs', projectId: P1 } as const
    const stale = await resultOf<'mergeJobs'>({ ...merge, lookId: shown.id })
    expect(stale).toMatchObject({ done: false, look: { going: [{ jobId: 'a' }] } })
    expect(app.git.moves).toEqual([])
    await resultOf<'mergeJobs'>({ ...merge, lookId: stale.look?.id ?? '' })
    await settle(3_000)
    expect(app.git.filesOn('main')).toEqual({ ...FILES, 'a.ts': 'a' })
  })

  it('asks again when a job began to merge or was stopped while Git was read', async () => {
    put([handedIn('a'), handedIn('b')], [threadFor('a'), threadFor('b')])
    const { look: shown } = await resultOf<'previewJobsMerge'>({ type: 'previewJobsMerge', projectId: P1 })
    expect(shown.going.map(({ jobId }) => jobId)).toEqual(['a', 'b'])
    app.before = (call) => {
      if (call !== 'jobLandLook') return
      app.before = null
      useJobs.getState().change('b', (job) => ({ ...job, phase: { kind: 'paused', at: Date.now(), why: 'user' } }))
      refreshNow()
    }
    const answer = await resultOf<'mergeJobs'>({ type: 'mergeJobs', projectId: P1, lookId: shown.id })
    expect(answer).toMatchObject({ done: false, look: { going: [{ jobId: 'a' }] } })
    await settle(3_000)
    expect([must('a').landing, must('b').landing, app.git.moves]).toEqual([null, null, []])
  })

  it('does not begin a landing branch again that began to merge while Git was read', async () => {
    openLandingBranch()
    app.git.commitOn('landing/tonight', { 'a.ts': 'a' })
    const { commit, from } = { commit: app.git.tip('landing/tonight'), from: app.git.tip('main') }
    const landed = { target: 'landing/tonight', from, commit, at: 1 }
    put([handedIn('a', { landed })], [threadFor('a')])
    const { look: shown } = await resultOf<'previewJobsMerge'>({
      type: 'previewJobsMerge',
      projectId: P1,
      branch: 'landing/tonight'
    })
    const finish = { at: 7, isAsIs: false, shown: null, move: null, rounds: 0, problem: null }
    app.before = (call) => {
      if (call !== 'jobLandLook') return
      app.before = null
      useJobs.setState(({ nights }) => ({ nights: nights.map((night) => ({ ...night, finish })) }))
    }
    const merge = { type: 'mergeJobs', projectId: P1, branch: 'landing/tonight', lookId: shown.id } as const
    expect(await refusalOf(merge)).toBe('invalidState')
  })
})

describe('questions about the work', () => {
  it('stops with the work only when no more is lost than was shown', async () => {
    put([paused('a')], [threadFor('a')])
    app.uncommitted = 1
    const shown = await look('a', 'stop')
    expect(shown.facts.loss).toMatchObject({ branch: 'a', uncommitted: 1, commitCount: 1 })
    expect(shown.facts.worktreeText).toContain('deletes the worktree and that file for good')
    app.uncommitted = 2
    const refused = await act('a', { type: 'stop', lookId: shown.id, loses: 'worktree' })
    expect(refused).toMatchObject({ done: false, look: { facts: { loss: { uncommitted: 2 } } } })
    expect(app.removed).toEqual([])
    const lookId = refused.look?.id ?? ''
    expect(await act('a', { type: 'stop', lookId, loses: 'worktreeAndBranch' })).toMatchObject({ done: true })
    expect(app.removed).toEqual(['/wt/a'])
    expect(app.branchesGone).toEqual([['a', app.git.tip('a')]])
    expect(must('a')).toMatchObject({ phase: { kind: 'pending' }, threadId: null })
  })

  it('asks again when as many files are left but other ones', async () => {
    put([paused('a')], [threadFor('a')])
    app.uncommitted = 1
    const shown = await look('a', 'stop')
    app.files = 'another'
    const refused = await act('a', { type: 'stop', lookId: shown.id, loses: 'worktree' })
    expect(refused).toMatchObject({ done: false, look: { facts: { loss: { uncommitted: 1 } } } })
    expect(app.removed).toEqual([])
    expect(must('a').threadId).not.toBeNull()
  })

  it('offers no deletion of a worktree Git cannot read', async () => {
    put([paused('a')], [threadFor('a')])
    app.gitProblem = 'index.lock exists'
    const shown = await look('a', 'stop')
    expect(shown.facts).toMatchObject({ loss: null, worktreeText: null, branchText: null })
    expect(shown.lines.map(({ text }) => text).join(' ')).toContain('index.lock exists')
    expect(await refusedAct('a', { type: 'stop', lookId: shown.id, loses: 'worktree' })).toBe('invalidState')
    expect(app.removed).toEqual([])
    expect(await act('a', { type: 'stop', lookId: shown.id, loses: 'nothing' })).toMatchObject({ done: true })
  })

  it('tells the phone why a worktree could not be deleted, and the desktop nothing twice', async () => {
    put([paused('a')], [threadFor('a')])
    const { id } = await look('a', 'stop')
    app.removeProblem = 'Permission denied'
    const outcome = await ask({ type: 'actOnJob', jobId: 'a', act: { type: 'stop', lookId: id, loses: 'worktree' } })
    expect(outcome).toMatchObject({
      error: { message: 'Its worktree could not be deleted, so its work was kept: Permission denied' }
    })
    expect(toasts.filter((text) => text.includes('Permission denied') || text.includes('delete')).length).toBeLessThan(
      2
    )
  })

  it('stops and keeps the work whatever became of it, but never without a question', async () => {
    put([paused('a')], [threadFor('a')])
    expect(await act('a', { type: 'stop', lookId: 'made-up', loses: 'nothing' })).toMatchObject({ done: false })
    const { id } = await look('a', 'stop')
    app.uncommitted = 5
    expect(await act('a', { type: 'stop', lookId: id, loses: 'nothing' })).toMatchObject({ done: true })
    expect(app.removed).toEqual([])
    expect(must('a').phase.kind).toBe('pending')
    expect(await refusedAct('a', { type: 'stop', lookId: id, loses: 'nothing' })).toBe('invalidState')
  })

  it('finishes with the commits named, and can be taken back', async () => {
    put([handedIn('a')], [threadFor('a')])
    const shown = await look('a', 'finish')
    expect(shown.facts).toMatchObject({ merged: false, loss: { commitCount: 1 } })
    app.git.commitOn('a', { 'later.ts': '1' })
    const refused = await act('a', { type: 'finish', lookId: shown.id, deleteWork: true })
    expect(refused.done).toBe(false)
    expect(app.branchesGone).toEqual([])
    const { undoId } = await act('a', { type: 'finish', lookId: refused.look?.id ?? '', deleteWork: false })
    expect(groupOf('a')).toBe('finished')
    await resultOf<'undoJobMove'>({ type: 'undoJobMove', undoId: undoId ?? '' })
    expect(groupOf('a')).toBe('toReview')
  })

  it('takes work as it is only as it was shown', async () => {
    const failed = aCheck('failed', { at: Date.now() - 1000, command: COMMAND })
    const held = handedIn('a', { review: null })
    const tree = held.change?.tree ?? null
    const tries = { ...held.tries, checkFixes: 2 }
    const phase = { kind: 'running' as const, at: Date.now() - 60_000 }
    put([{ ...held, check: { ...failed, tree }, tries, phase }], [threadFor('a')])
    const shown = await look('a', 'takeAsIs')
    expect(shown.facts.proof).toMatchObject({ check: 'failed', review: 'missing' })
    app.git.write('/wt/a', { 'a.ts': 'sneaked in' })
    expect(await act('a', { type: 'takeAsIs', lookId: shown.id })).toMatchObject({ done: false })
    expect(must('a').phase.kind).toBe('running')
  })

  it('deletes a report only after the question, and brings back a job without one', async () => {
    put([aJob('a'), aJob('r', { report: { at: 1, chars: 10 } }), queued('w', 1, { after: ['a'] })])
    const { undoId } = await act('a', { type: 'delete' })
    expect(findJob('a')).toBeUndefined()
    expect(must('w').after).toEqual([])
    await resultOf<'undoJobMove'>({ type: 'undoJobMove', undoId: undoId ?? '' })
    expect(must('w').after).toEqual(['a'])
    const asked = await act('r', { type: 'delete' })
    expect(asked).toMatchObject({ done: false, look: { facts: { reportChars: 10 } } })
    expect(app.reportsGone).toEqual([])
    await act('r', { type: 'delete', lookId: asked.look?.id ?? '' })
    expect([findJob('r'), app.reportsGone]).toEqual([undefined, ['r']])
  })

  it('asks before it deletes a job with images, which no undo keeps', async () => {
    const images = [{ mimeType: 'image/png', data: 'x' }] as unknown as Job['images']
    put([aJob('a', { images })])
    const asked = await act('a', { type: 'delete' })
    expect(asked.done).toBe(false)
    expect(asked.look?.lines.map(({ text }) => text).join(' ')).toContain('images')
    const { undoId } = await act('a', { type: 'delete', lookId: asked.look?.id ?? '' })
    expect([findJob('a'), undoId]).toEqual([undefined, null])
  })
})

describe('what a job does not offer', () => {
  it('is refused, whatever the phone sends', async () => {
    put([aJob('a'), handedIn('h')], [threadFor('h')])
    const acts: Array<JobAct> = [
      { type: 'pause' },
      { type: 'unqueue' },
      { type: 'handIn' },
      { type: 'stopForReview' },
      { type: 'answerPlan', at: 1, approve: true },
      { type: 'allowCheck', tree: null, at: 1 },
      { type: 'checkAgain' },
      { type: 'cancelMerge' },
      { type: 'goOnWithout' },
      { type: 'takeAsIs', lookId: 'x' },
      { type: 'finish', lookId: 'x', deleteWork: true },
      { type: 'throwAway', lookId: 'x' },
      { type: 'merge', lookId: 'x', commit: 'x', target: 'main', asIs: true },
      { type: 'letAgentMerge', lookId: 'x' },
      { type: 'stop', lookId: 'x', loses: 'worktree' }
    ]
    for (const what of acts) expect([what.type, await refusedAct('a', what)]).toEqual([what.type, 'invalidState'])
    expect(await refusedAct('h', { type: 'close', how: 'notNeeded' })).toBe('invalidState')
    expect(await refusedAct('gone', { type: 'pause' })).toBe('notFound')
  })
})

describe('the factory', () => {
  it('changes only the switch and the places, within the desktop’s range', async () => {
    await resultOf<'setJobFactory'>({ type: 'setJobFactory', total: 1 })
    expect(useJobs.getState().limits).toEqual({ total: 1, perProject: 1 })
    for (const wrong of [{ total: 11 }, { total: 0 }, { perProject: 2 }, { total: 2.5 }, {}]) {
      expect(await refusalOf({ type: 'setJobFactory', ...wrong })).toBe('badRequest')
    }
    await resultOf<'setJobFactory'>({ type: 'setJobFactory', paused: false })
    expect(useJobs.getState().isPaused).toBe(false)
  })
})
