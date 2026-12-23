import '@/lib/page-stub'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviders } from '@/features/models/store'
import { link } from '@/features/orchestration/fixtures'
import { watchOrchestration } from '@/features/orchestration/utils'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { answerQuestion, closeSession, sendPrompt, stopTurn, watchLimitResumes } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import { settleThread } from '@/features/workspace/utils'
import type * as Ipc from '@/lib/ipc'
import type { ProviderInstance, SessionEvent, ThreadToolCall, ThreadToolReply, WorktreeState } from '@/lib/ipc'
import { hydrate, saveStateNow } from '@/lib/persist'
import { useJobDialogs } from './dialogs'
import { jobTree } from './engine'
import { HOUR, P1, P2, aJob, queued } from './fixtures'
import { readRemains } from './remains'
import {
  askForHandIn,
  goOnJob,
  pauseJob,
  refreshNow,
  reopenJob,
  startJob,
  stopForReview,
  takeOffQueue,
  throwAwayWork,
  watchJobs
} from './runner'
import { isHeldByJob, useJobs } from './store'
import { startJobTools } from './tools'
import type { Job } from './types'
import {
  acceptJob,
  answerHow,
  closeJob,
  dropJob,
  goOnWithout,
  makeJobOfThread,
  moveJob,
  openJobEditor,
  saveJobEditor,
  startByHand,
  takeJobCommand
} from './utils'

const toasts = vi.hoisted(() => [] as Array<{ text: string; undo: (() => void) | null }>)

vi.mock('sonner', () => {
  const toast = (text: string, options?: { action?: { onClick: () => void } }) =>
    toasts.push({ text, undo: options?.action?.onClick ?? null })
  return { toast: Object.assign(toast, { error: toast, success: toast, dismiss: () => undefined }) }
})

const app = vi.hoisted(() => ({
  onCall: null as ((call: ThreadToolCall) => void) | null,
  sessions: new Map<string, (event: SessionEvent) => void>(),
  working: new Set<string>(),
  sent: [] as Array<{ threadId: string; text: string }>,
  replies: new Map<number, (reply: ThreadToolReply) => void>(),
  limitDue: null as ((threadId: string) => void) | null,
  removed: [] as Array<string>,
  worktrees: 0,
  noGit: new Set<string>(),
  gitProblem: null as string | null,
  remains: { exists: true, uncommitted: 0, unmerged: 0, ignored: { count: 0, complete: true } } as WorktreeState,
  worktreeProblem: null as ((branch: string) => string | null) | null,
  doesStop: true,
  saved: null as unknown,
  told: [] as Array<{ title: string; event: string }>,
  // What the pretend agent does with a prompt.
  act: null as ((threadId: string, text: string) => void) | null
}))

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
    threadsPlan: () => ({
      type: 'start',
      instanceId: 'claude:default',
      kind: 'claude',
      reason: { provider: { kind: 'parent' }, account: { kind: 'onlyAccount' } },
      access: 'autoEdits',
      depth: 1,
      queued: false,
      waitsOn: []
    }),
    threadsResult: (request: { title: string; outcome: string; wake: boolean; parentRunning: boolean }) => ({
      text: `${request.title}: ${request.outcome}`,
      wake: !request.wake ? 'off' : request.parentRunning ? 'afterTurn' : 'now',
      status: request.outcome === 'done' ? 'completed' : 'failed'
    }),
    gitStatus: (root: string) => ({
      isRepo: app.gitProblem === null && !app.noGit.has(root),
      problem: app.gitProblem,
      branch: 'main',
      files: []
    }),
    gitBranches: () => ({ current: 'main', defaultBranch: 'main', branches: [] }),
    gitDiffSummary: () => ({ base: 'main', added: 12, removed: 3, files: 2 }),
    worktreeCreate: (_root: string, _project: string, branch: string) => {
      const problem = app.worktreeProblem?.(branch) ?? null
      if (problem !== null) throw new Error(problem)
      app.worktrees += 1
      return { branch, path: `/wt/${branch}`, root: `/wt/${branch}`, copied: [] }
    },
    worktreeFromParent: (_folder: string, _project: string, id: string, branch: string) => ({
      base: 'main',
      branch,
      path: `/wt/${id}`,
      root: `/wt/${id}`
    }),
    worktreeState: () => app.remains,
    worktreeRemove: (_root: string, path: string) => {
      app.removed.push(path)
      return { branchDeleted: false }
    },
    worktreeCleanup: () => ({ kind: 'notMerged' }),
    limitResumeSet: (threadId: string, resetsAt: number) => {
      setTimeout(() => app.limitDue?.(threadId), resetsAt - Date.now())
      return resetsAt
    },
    onLimitResumeDue: (handler: (threadId: string) => void) => {
      app.limitDue = handler
      return () => undefined
    },
    sessionOpen: (request: { sessionId: string }, onEvent: (event: SessionEvent) => void) => {
      app.sessions.set(request.sessionId, onEvent)
      return { providerSessionId: 'x', running: false, pendingStart: null }
    },
    sessionSend: (threadId: string, _id: string, text: string) => {
      if (app.working.has(threadId)) throw new Error(`Two turns in ${threadId}`)
      app.working.add(threadId)
      app.sent.push({ threadId, text })
      app.act?.(threadId, text)
    },
    sessionInterrupt: (threadId: string) => {
      if (app.doesStop) endTurn(threadId, 'stopped')
    },
    agentAnswerQuestion: (threadId: string, requestId: string, answers: Array<string> | null) => {
      app.sessions.get(threadId)?.({ type: 'questionResolved', requestId, answers })
    }
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: Array<never>) => {
          try {
            return Promise.resolve(known[name]?.(...args) ?? null)
          } catch (error) {
            return Promise.reject(error)
          }
        }
    }
  )
  return { ...actual, ipc }
})

vi.mock('@/features/notifications/utils', () => ({
  notify: ({ title, event }: { title: string; event: string }) => {
    app.told.push({ title, event })
    return Promise.resolve(false)
  }
}))

const endTurn = (threadId: string, how: 'done' | 'failed' | 'stopped' = 'done') => {
  if (!app.working.delete(threadId)) return
  app.sessions.get(threadId)?.({
    type: 'turnDone',
    ok: how === 'done',
    stopped: how === 'stopped',
    costUsd: how === 'done' ? 0.1 : null,
    durationMs: null
  })
}

let nextCall = 0

const callTool = (threadId: string, tool: ThreadToolCall['tool'], args: unknown = {}) => {
  nextCall += 1
  const callId = nextCall
  const reply = new Promise<ThreadToolReply>((resolve) => app.replies.set(callId, resolve))
  app.onCall?.({ callId, threadId, tool, args })
  return reply
}

const handIn = (threadId: string, args: object = {}) =>
  callTool(threadId, 'job_hand_in', { summary: 'Built it', ...args })

const PLAIN = 'plain' as ProjectId

const projects = [P1, P2, PLAIN].map((id) => ({ id, name: id, path: `/code/${id}` }) as unknown as Project)

const account = { id: 'claude:default', kind: 'claude', enabled: true, displayName: 'Claude' }

let stops: Array<() => void> = []

const nothing = { branch: 'x', uncommitted: 0, ignored: { count: 0, complete: true }, commits: 0, sharers: [] }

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
  return [view?.column, view?.group, view?.reason?.kind ?? null]
}

const threadOfJob = (id: string): Thread => {
  const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === must(id).threadId)
  if (!thread) throw new Error(`Job ${id} has no thread`)
  return thread
}

const sentTo = (id: string) => app.sent.filter((entry) => entry.threadId === must(id).threadId).map(({ text }) => text)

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
  useApprovals.setState({ byThread: {} })
  useQuestions.setState({ byThread: {} })
}

const begin = async (jobs: Array<Job>) => {
  useWorkspace.setState({ threads: [], projects })
  useJobs.setState({ jobs, isPaused: false, limits: { total: 3, perProject: 2 }, views: new Map() })
  open()
  await settle()
}

// Quits without warning and opens again from what was saved last.
const restart = async () => {
  close()
  useWorkspace.setState({ threads: [], projects: [] })
  useJobs.setState({ jobs: [], views: new Map() })
  await hydrate()
  open()
}

let isHydrated = false

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-23T22:00:00'))
  if (!isHydrated) await hydrate()
  isHydrated = true
  app.sent.length = 0
  app.told.length = 0
  toasts.length = 0
  useJobDialogs.setState({ ask: null })
  app.removed.length = 0
  app.worktrees = 0
  app.noGit.clear()
  app.gitProblem = null
  app.remains = { exists: true, uncommitted: 0, unmerged: 0, ignored: { count: 0, complete: true } }
  app.worktreeProblem = null
  app.doesStop = true
  app.act = null
})

afterEach(async () => {
  close()
  useJobs.setState({ jobs: [], views: new Map() })
  useWorkspace.setState({ threads: [] })
  await vi.advanceTimersByTimeAsync(2_000)
  vi.useRealTimers()
})

describe('running a job', () => {
  it('starts in a new worktree with a named thread and hands in', async () => {
    await begin([queued('a', 1, { title: 'Dark mode', doneWhen: [{ id: 'c', text: 'It is dark' }] })])
    expect(placeOf('a')).toEqual(['implementing', null, null])
    const thread = threadOfJob('a')
    expect(thread.title).toBe('Dark mode')
    expect(thread.worktree?.branch).toMatch(/job\/dark-mode-[a-z0-9]{4}$/)
    expect(sentTo('a')).toHaveLength(1)
    expect(sentTo('a')[0]).toContain('1. It is dark')
    const refused = await handIn(thread.id)
    expect(refused).toMatchObject({ isError: true })
    await handIn(thread.id, { doneWhen: [{ number: 1, met: true, proof: 'looked' }] })
    expect(placeOf('a')).toEqual(['implementing', null, null])
    endTurn(thread.id)
    await settle()
    expect(placeOf('a')).toEqual(['done', 'toReview', 'handedIn'])
    expect(must('a')).toMatchObject({ phase: { kind: 'handedIn' }, facts: { added: 12, removed: 3 } })
    expect(app.told).toEqual([{ title: 'Dark mode', event: 'finished' }])
  })

  it('asks once for a missing hand-in, then asks the user', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    endTurn(id)
    await settle()
    expect(sentTo('a')).toHaveLength(2)
    expect(sentTo('a')[1]).toContain('without handing in')
    endTurn(id)
    await settle()
    expect(placeOf('a')).toEqual(['waiting', 'needsYou', 'noHandIn'])
    await settle(HOUR)
    expect(sentTo('a')).toHaveLength(2)
    expect(app.told).toEqual([{ title: 'Job a', event: 'needsInput' }])
  })

  it('reads a hand-in from an agent without the tool', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    app.sessions.get(id)?.({ type: 'text', text: 'Done.\nHAND-IN: Built it', parentToolUseId: null })
    endTurn(id)
    await settle()
    expect(must('a').handIn?.summary).toBe('Built it')
    expect(placeOf('a')).toEqual(['done', 'toReview', 'handedIn'])
    expect(sentTo('a')).toHaveLength(1)
  })

  it('puts a job back with the reason when it cannot start, and does not try again by itself', async () => {
    app.worktreeProblem = () => 'disk full'
    await begin([queued('a'), aJob('b')])
    expect(placeOf('a')).toEqual(['waiting', 'needsYou', 'startFailed'])
    expect(must('a').startError).toContain('disk full')
    expect(useWorkspace.getState().threads).toEqual([])
    await settle(HOUR)
    expect(must('a').timeline.filter((event) => event.kind === 'startFailed')).toHaveLength(1)
    expect(await startJob('b')).toBe(false)
    expect(placeOf('b')).toEqual(['pending', null, 'startFailed'])
    app.worktreeProblem = null
    expect(await startJob('a')).toBe(true)
    await settle()
    expect(placeOf('a')).toEqual(['implementing', null, null])
  })

  it('cannot be started twice', async () => {
    await begin([aJob('a')])
    const results = await Promise.all([startJob('a'), startJob('a'), goOnJob('a')])
    await settle()
    expect(results).toEqual([true, false, false])
    expect(app.worktrees).toBe(1)
    expect(sentTo('a')).toHaveLength(1)
    expect(await startJob('a')).toBe(false)
    expect(useWorkspace.getState().threads).toHaveLength(1)
  })

  it('leaves nothing behind when it is paused while it starts', async () => {
    await begin([aJob('a')])
    const starting = startJob('a')
    pauseJob('a')
    expect(await starting).toBe(false)
    await settle()
    expect(placeOf('a')).toEqual(['waiting', 'paused', 'paused'])
    expect(app.sent).toEqual([])
    expect(useWorkspace.getState().threads).toEqual([])
    await goOnJob('a')
    await settle()
    expect(sentTo('a')[0]).toContain('# Job a')
  })
})

describe('moving a running job', () => {
  it('pauses it, keeps its work and goes on in the same thread', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    pauseJob('a')
    expect(placeOf('a')[0]).toBe('waiting')
    await settle()
    expect(placeOf('a')).toEqual(['waiting', 'paused', 'paused'])
    await settle(HOUR)
    expect(sentTo('a')).toHaveLength(1)
    await goOnJob('a')
    await settle()
    expect(threadOfJob('a').id).toBe(id)
    expect(sentTo('a')[1]).toContain('paused this job')
    expect(app.worktrees).toBe(1)
  })

  it('shows an agent that would not stop', async () => {
    await begin([queued('a')])
    app.doesStop = false
    pauseJob('a')
    await settle()
    expect(placeOf('a')).toEqual(['waiting', 'paused', 'stopping'])
    expect(await goOnJob('a')).toBe(false)
    await settle(30_000)
    expect(placeOf('a')).toEqual(['implementing', null, null])
    expect(must('a').phase.kind).toBe('running')
  })

  it('waits for the turn to end before it is handed in', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    askForHandIn('a')
    expect(placeOf('a')).toEqual(['implementing', null, 'handingIn'])
    expect(threadOfJob('a').queue).toHaveLength(1)
    endTurn(id)
    await settle()
    expect(sentTo('a')[1]).toContain('handed in now')
    await handIn(id)
    endTurn(id)
    await settle()
    expect(placeOf('a')).toEqual(['done', 'toReview', 'handedIn'])
  })

  it('stops it for review and says it was stopped', async () => {
    await begin([queued('a'), queued('b', 2)])
    stopForReview('a')
    await settle()
    expect(placeOf('a')).toEqual(['done', 'toReview', 'stopped'])
    expect(placeOf('b')).toEqual(['waiting', 'wave', 'heldBack'])
    await reopenJob('a', 'Use the tokens')
    await settle()
    expect(placeOf('a')).toEqual(['implementing', null, null])
    expect(sentTo('a')[1]).toContain('Use the tokens')
    expect(must('a').handIn).toBeNull()
  })

  it('keeps the work when there is more than the dialog named, or another thread uses it', async () => {
    app.remains = { exists: true, uncommitted: 2, unmerged: 0, ignored: { count: 1, complete: true } }
    await begin([queued('a'), queued('b')])
    const shown = await readRemains(must('a'))
    expect(shown).toMatchObject({ uncommitted: 2, ignored: { count: 1 }, sharers: [] })
    app.remains = { ...app.remains, ignored: { count: 2, complete: true } }
    if (shown) await throwAwayWork('a', shown)
    expect(app.removed).toEqual([])
    expect(placeOf('a')).toEqual(['pending', null, 'keepsWork'])
    useWorkspace.getState().addThread({ ...threadOfJob('b'), id: 'fork', title: 'A fork', items: [] })
    const shared = await readRemains(must('b'))
    expect(shared?.sharers).toEqual(['A fork'])
    if (shared) await throwAwayWork('b', shared)
    expect(app.removed).toEqual([])
  })

  it('holds its sub-threads and their worktrees for as long as it is open', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    const idle = { ...threadOfJob('a'), turnStartedAt: null }
    useWorkspace.getState().addThread({ ...idle, id: 'sub', parent: link({ threadId: id }) })
    useWorkspace.getState().addThread({ ...idle, id: 'deep', parent: link({ threadId: 'sub' }) })
    expect(isHeldByJob('deep')).toBe(true)
    pauseJob('a')
    await settle()
    closeJob('a', 'notNeeded')
    expect(isHeldByJob('deep')).toBe(false)
  })

  it('goes back to Pending with its work, or without it', async () => {
    await begin([queued('a'), queued('b')])
    takeOffQueue('a')
    await settle()
    expect(placeOf('a')).toEqual(['pending', null, 'keepsWork'])
    expect(app.removed).toEqual([])
    const path = threadOfJob('b').worktree?.path
    await throwAwayWork('b', nothing)
    await settle()
    expect(placeOf('b')).toEqual(['pending', null, null])
    expect(app.removed).toEqual([path])
    expect(must('b')).toMatchObject({ threadId: null, work: null, startedAt: null })
  })
})

describe('keeping up with the thread', () => {
  it('follows a stop, a message and a settle made outside the board', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    stopTurn(id)
    await settle()
    expect(placeOf('a')).toEqual(['waiting', 'paused', 'stoppedInThread'])
    sendPrompt(id, { text: 'Go on, but in blue', images: [] })
    await settle()
    expect(placeOf('a')).toEqual(['implementing', null, null])
    await handIn(id)
    endTurn(id)
    await settle()
    expect(placeOf('a')).toEqual(['done', 'toReview', 'handedIn'])
    sendPrompt(id, { text: 'Also add X', images: [] })
    await settle()
    expect(placeOf('a')[0]).toBe('implementing')
    expect(must('a')).toMatchObject({ handIn: null, lastHandIn: { summary: 'Built it' } })
    stopTurn(id)
    await settle()
    expect(placeOf('a')).toEqual(['waiting', 'paused', 'stoppedInThread'])
    await goOnJob('a')
    await settle()
    await handIn(id)
    endTurn(id)
    await settle()
    expect(placeOf('a')).toEqual(['done', 'toReview', 'handedIn'])
    settleThread(id, true)
    expect(placeOf('a')).toEqual(['done', 'finished', 'finished'])
    settleThread(id, false)
    expect(placeOf('a')).toEqual(['done', 'toReview', 'handedIn'])
  })

  it('goes on with what was asked after the hand-in when a quit cut it off', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    await handIn(id)
    endTurn(id)
    await settle()
    sendPrompt(id, { text: 'Also add X', images: [] })
    await settle()
    await saveStateNow()
    await restart()
    await settle()
    expect(placeOf('a')).toEqual(['implementing', null, null])
    expect(sentTo('a').at(-1)).toContain('Mood Code was closed')
    expect(must('a').handIn).toBeNull()
  })

  it('makes a new worktree when the old one is gone, never the main folder', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    pauseJob('a')
    await settle()
    useWorkspace.getState().changeThread(id, ({ worktree: _gone, ...thread }) => thread)
    await goOnJob('a')
    await settle()
    expect(threadOfJob('a').worktree).toMatchObject({ base: 'main' })
    expect(threadOfJob('a').worktree?.path).toContain('/wt/')
    expect(app.worktrees).toBe(2)
  })
})

describe('starting by itself', () => {
  it('runs one job at a time in a project without Git', async () => {
    app.noGit.add('/code/plain')
    await begin([queued('a', 1, { projectId: PLAIN }), queued('b', 1, { projectId: PLAIN })])
    expect(placeOf('a')).toEqual(['implementing', null, null])
    expect(placeOf('b')).toEqual(['waiting', 'wave', 'folderBusy'])
    expect(threadOfJob('a').worktree).toBeUndefined()
    expect(await startJob('b')).toBe(false)
    await handIn(threadOfJob('a').id)
    endTurn(threadOfJob('a').id)
    await settle()
    expect(placeOf('b')).toEqual(['implementing', null, null])
  })

  it('never works in the project folder because Git could not be asked', async () => {
    await begin([aJob('a')])
    app.gitProblem = 'fatal: detected dubious ownership'
    expect(await startJob('a')).toBe(false)
    expect(placeOf('a')).toEqual(['pending', null, 'startFailed'])
    expect(must('a').startError).toContain('dubious ownership')
    app.gitProblem = null
    expect(await startJob('a')).toBe(true)
    // The repository is gone, but this project had worktrees, so its folder is still not used.
    app.noGit.add('/code/p1')
    await begin([aJob('b'), aJob('c', { work: { base: 'main', branch: 'x', path: null } })])
    expect(await startJob('b')).toBe(false)
    expect(must('b').startError).toContain('no Git repository now')
    expect(useWorkspace.getState().threads).toHaveLength(0)
  })

  it('starts at its time and not while the factory is paused', async () => {
    const at = Date.now() + HOUR
    await begin([queued('a', null, { startAt: at })])
    useJobs.getState().setPaused(true)
    await settle(HOUR + 60_000)
    expect(placeOf('a')).toEqual(['waiting', 'planned', 'factoryPaused'])
    await settle(20 * HOUR)
    useJobs.getState().setPaused(false)
    await settle()
    expect(placeOf('a')).toEqual(['implementing', null, null])
  })

  it('goes on once after a quit, and asks after the second', async () => {
    await begin([queued('a')])
    await saveStateNow()
    await restart()
    await settle()
    expect(must('a').interruptions).toBe(1)
    expect(placeOf('a')).toEqual(['implementing', null, null])
    expect(sentTo('a').at(-1)).toContain('was closed while you worked')
    await saveStateNow()
    await restart()
    await settle(HOUR)
    expect(placeOf('a')).toEqual(['waiting', 'needsYou', 'interruptedAgain'])
    expect(sentTo('a')).toHaveLength(2)
    expect(useWorkspace.getState().threads).toHaveLength(1)
  })
})

describe('moves on the board', () => {
  const undo = () => toasts.at(-1)?.undo?.()

  it('does not start a job while the user picks when', async () => {
    await begin([aJob('a')])
    moveJob('a', 'waiting')
    await settle(10_000)
    expect(placeOf('a').slice(0, 2)).toEqual(['waiting', 'wave'])
    expect(app.sent).toEqual([])
    answerHow({ wave: null, after: [], startAt: Date.now() + HOUR })
    await settle()
    expect(placeOf('a')).toEqual(['waiting', 'planned', 'planned'])
    undo()
    expect(placeOf('a')).toEqual(['pending', null, null])
  })

  it('leaves the job in Pending when the pick is cancelled', async () => {
    await begin([aJob('a')])
    moveJob('a', 'waiting')
    answerHow(null)
    await settle(10_000)
    expect(placeOf('a')).toEqual(['pending', null, null])
    expect(must('a').timeline).toEqual(aJob('a').timeline)
    expect(app.sent).toEqual([])
  })

  it('undoes a close only while nothing else has happened', async () => {
    await begin([aJob('a'), aJob('b')])
    closeJob('a', 'notNeeded')
    expect(placeOf('a')).toEqual(['done', 'finished', 'finished'])
    undo()
    expect(placeOf('a')).toEqual(['pending', null, null])
    closeJob('b', 'notNeeded')
    const undoClose = toasts.at(-1)?.undo
    undo()
    await startJob('b')
    undoClose?.()
    expect(must('b').phase.kind).toBe('running')
  })

  it('asks before a start that goes over the limit or past the queue', async () => {
    await begin([queued('a'), aJob('b'), aJob('c')])
    useJobs.getState().setLimits({ total: 1 })
    startByHand('b')
    expect(useJobDialogs.getState().ask).toMatchObject({ kind: 'start', warnings: [{ kind: 'full' }] })
    expect(app.sent).toHaveLength(1)
  })

  it('finishes a reviewed job with its thread, and takes both back', async () => {
    await begin([queued('a')])
    await handIn(threadOfJob('a').id)
    endTurn(threadOfJob('a').id)
    await settle()
    acceptJob('a')
    expect(threadOfJob('a').settledAt).not.toBeNull()
    undo()
    expect(threadOfJob('a').settledAt).toBeNull()
    expect(placeOf('a')).toEqual(['done', 'toReview', 'handedIn'])
  })

  it('copies a finished job without a thread and leaves it alone', async () => {
    await begin([aJob('a', { phase: { kind: 'finished', at: 1, how: 'notNeeded' } })])
    moveJob('a', 'pending')
    expect(jobsNow()).toHaveLength(2)
    expect(placeOf('a')[0]).toBe('done')
    expect(jobsNow()[1]).toMatchObject({ title: 'Job a', threadId: null, source: { kind: 'job', jobId: 'a' } })
    undo()
    expect(jobsNow()).toHaveLength(1)
    moveJob('a', 'pending')
    await startJob(jobsNow()[1]?.id ?? '')
    undo()
    expect(jobsNow()).toHaveLength(2)
  })

  it('keeps an edit made between a move and its undo', async () => {
    await begin([aJob('a')])
    useJobs.getState().setPaused(true)
    moveJob('a', 'waiting')
    answerHow({ wave: 1, after: [], startAt: null })
    openJobEditor('a')
    useJobs.getState().changeDraft({ title: 'Renamed' })
    saveJobEditor()
    undo()
    expect(must('a')).toMatchObject({ title: 'Renamed', phase: { kind: 'pending' }, wave: null })
  })

  it('refuses another project where the job would wait for itself', async () => {
    await begin([])
    useJobs.getState().setPaused(true)
    const started = queued('s', 1, { projectId: P2, phase: { kind: 'paused', at: 1, why: 'user' } })
    useJobs.getState().add([started, queued('x', 1, { projectId: P2, after: ['j'] }), queued('j', 1)])
    refreshNow()
    openJobEditor('j')
    useJobs.getState().changeDraft({ projectId: P2 })
    expect(saveJobEditor()).toBeNull()
    expect(must('j').projectId).toBe(P1)
    expect(useJobs.getState().editor).not.toBeNull()
    useJobs.getState().openEditor(null)
  })

  it('orders by hand inside a wave and moves between waves', async () => {
    await begin([])
    useJobs.getState().setPaused(true)
    useJobs.getState().add([queued('a', 1), queued('b', 1), queued('c', 1), queued('d', 2)])
    refreshNow()
    dropJob('c', { column: 'waiting', groupKey: 'wave-1', beforeId: 'a' })
    const order = (wave: number) =>
      jobsNow()
        .filter((job) => job.wave === wave)
        .toSorted((one, other) => one.order - other.order)
        .map((job) => job.id)
    expect(order(1)).toEqual(['c', 'a', 'b'])
    dropJob('a', { column: 'waiting', groupKey: 'wave-2', beforeId: 'd' })
    expect([order(1), order(2)]).toEqual([
      ['c', 'b'],
      ['a', 'd']
    ])
    undo()
    expect(must('a').wave).toBe(1)
  })

  it('refuses a circle', async () => {
    await begin([])
    useJobs.getState().setPaused(true)
    useJobs.getState().add([queued('a', 1), queued('b', 1, { after: ['a'] })])
    refreshNow()
    dropJob('a', { column: 'waiting', groupKey: 'wave-2', beforeId: null })
    expect(must('a').wave).toBe(1)
  })

  it('lets a whole wave go on without the job that failed', async () => {
    await begin([queued('a'), queued('b', 2), queued('c', 2)])
    stopForReview('a')
    await settle()
    expect(placeOf('b')).toEqual(['waiting', 'wave', 'heldBack'])
    goOnWithout('b')
    await settle()
    expect([placeOf('b')[0], placeOf('c')[0]]).toEqual(['implementing', 'implementing'])
  })

  it('makes the thread itself the job', async () => {
    await begin([queued('a')])
    const { id } = threadOfJob('a')
    useJobs.setState({ jobs: [], views: new Map() })
    makeJobOfThread(id)
    await settle()
    const [job] = jobsNow()
    expect(job?.threadId).toBe(id)
    expect(placeOf(job?.id ?? '')).toEqual(['implementing', null, null])
    makeJobOfThread(id)
    expect(jobsNow()).toHaveLength(1)
    expect(app.worktrees).toBe(1)
  })

  it('makes a job from a composer', async () => {
    await begin([])
    const typed = (text: string) => takeJobCommand({ text, images: [], attachments: [] }, P1)
    expect(typed('fix /job please')).toBe(false)
    expect(typed('/job Fix the login\nIt logs out at night')).toBe(true)
    expect(jobsNow()[0]).toMatchObject({ title: 'Fix the login', description: 'It logs out at night', projectId: P1 })
    expect(typed('/jobs')).toBe(false)
  })
})

describe('a night', () => {
  type Script = 'blindLimit' | 'good' | 'fails' | 'failsOnce' | 'asks' | 'forgets' | 'limit' | 'subs' | 'cannotStart'

  const scripts: Array<Script> = [
    'good',
    'good',
    'asks',
    'subs',
    'forgets',
    'failsOnce',
    'good',
    'limit',
    'blindLimit',
    'fails'
  ]

  const MINUTE = 60_000

  const checkBoard = () => {
    refreshNow()
    const { jobs, views, limits } = useJobs.getState()
    const { threads } = useWorkspace.getState()
    const owners = jobs.flatMap((job) => (job.threadId === null ? [] : [job.threadId]))
    expect(new Set(owners).size).toBe(owners.length)
    expect(views.size).toBe(jobs.length)
    let slots = 0
    for (const job of jobs) {
      const view = views.get(job.id)
      const isWorking = jobTree(threads, job.threadId).some((thread) => thread.turnStartedAt !== null)
      if (view?.holdsSlot) slots += 1
      if (!isWorking) continue
      expect([job.id, view?.column === 'implementing' || view?.group === 'needsYou']).toEqual([job.id, true])
    }
    return { slots, limit: limits.total }
  }

  it('runs 30 jobs in 4 waves and accounts for every one', async () => {
    const jobs = Array.from({ length: 30 }, (_, index) =>
      queued(`j${index}`, Math.floor(index / 8) + 1, {
        title: `${index === 12 ? 'cannotStart' : (scripts[index % scripts.length] ?? 'good')} ${index}`,
        order: index,
        projectId: index % 2 === 0 ? P1 : P2
      })
    )
    const turns = new Map<string, number>()
    let limitOver: number | null = null
    let limitHits = 0
    const isLive = (threadId: string) => app.working.has(threadId)
    app.worktreeProblem = (branch) => (branch.includes('cannotstart') ? 'no space left' : null)
    app.act = (threadId, text) => {
      const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === threadId)
      if (!thread) return
      const count = (turns.get(threadId) ?? 0) + 1
      turns.set(threadId, count)
      const later = (minutes: number, run: () => void) => {
        const session = app.sessions.get(threadId)
        setTimeout(() => {
          // A quit ends the process, and its timers with it.
          if (isLive(threadId) && app.sessions.get(threadId) === session) run()
        }, minutes * MINUTE)
      }
      const finish = () => void handIn(threadId).then(() => endTurn(threadId))
      if (thread.parent) return later(5, () => endTurn(threadId))
      const isLimited = limitOver !== null && Date.now() < limitOver
      const hitLimit = () => {
        limitHits += 1
        app.sessions.get(threadId)?.({ type: 'limitReached', resetsAt: null })
        endTurn(threadId, 'failed')
      }
      // While the account is at its limit, every new turn on it fails.
      if (isLimited) return later(1, hitLimit)
      const isAskedForHandIn = text.includes('without handing in')
      switch (thread.title.split(' ')[0] as Script) {
        case 'fails':
          return later(4, () => endTurn(threadId, 'failed'))
        case 'failsOnce':
          return later(6, () => (count === 1 ? endTurn(threadId, 'failed') : finish()))
        case 'forgets':
          return later(7, () => (isAskedForHandIn ? finish() : endTurn(threadId)))
        case 'asks':
          if (count > 1) return later(3, finish)
          return later(3, () =>
            app.sessions.get(threadId)?.({
              type: 'questionRequested',
              requestId: `q-${threadId}`,
              questions: [{ question: 'Which currency?', header: 'Currency', options: [], multiSelect: false }]
            })
          )
        case 'limit':
          if (count > 1) return later(5, finish)
          return later(2, () => {
            app.sessions.get(threadId)?.({ type: 'limitReached', resetsAt: Date.now() + 40 * MINUTE })
            endTurn(threadId, 'failed')
          })
        case 'blindLimit':
          if (limitOver !== null) return later(5, finish)
          limitOver = Date.now() + 100 * MINUTE
          return later(1, hitLimit)
        case 'subs':
          if (count > 1) return later(4, finish)
          return later(2, () => {
            void callTool(threadId, 'thread_create', { prompt: 'Write tests', title: 'Tests' }).then(() =>
              endTurn(threadId)
            )
          })
        default:
          return later(10, finish)
      }
    }
    await begin(jobs)

    const seen = new Set<string>()
    const review = () => {
      // In the morning the user looks: finishes what is good, answers, and goes on without what failed.
      for (const job of jobsNow()) {
        const view = useJobs.getState().views.get(job.id)
        if (view?.group === 'toReview')
          useJobs.getState().change(job.id, (current) => ({
            ...current,
            phase: { kind: 'finished', at: Date.now(), how: 'accepted' }
          }))
        if (view?.reason?.kind === 'question' && job.threadId !== null) {
          void answerQuestion(job.threadId, `q-${job.threadId}`, ['EUR']).then(() => {
            const id = job.threadId ?? ''
            setTimeout(() => void handIn(id).then(() => endTurn(id)), MINUTE)
          })
        }
        if (view?.reason?.kind === 'failed') {
          const isHopeless = job.title.startsWith('fails ') && (turns.get(job.threadId ?? '') ?? 0) > 1
          if (isHopeless) stopForReview(job.id)
          else void goOnJob(job.id)
        }
        if (view?.reason?.kind === 'startFailed')
          useJobs.getState().change(job.id, (current) => ({
            ...current,
            phase: { kind: 'finished', at: Date.now(), how: 'notNeeded' }
          }))
      }
    }

    let before = 0
    for (let minute = 0; minute < 16 * 60; minute += 1) {
      await settle(MINUTE)
      const { slots, limit } = checkBoard()
      // The user may go over the limit by answering and restarting; what starts by itself never does.
      const isAfterReview = minute % 60 < 2 && minute > 2
      if (slots > before && !isAfterReview) expect(slots).toBeLessThanOrEqual(limit)
      before = slots
      for (const { reason } of useJobs.getState().views.values()) if (reason) seen.add(reason.kind)
      if (minute === 25) {
        await saveStateNow()
        await restart()
        await settle()
        checkBoard()
      }
      if (minute % 60 === 59) review()
    }

    const left = jobsNow().filter((job) => useJobs.getState().views.get(job.id)?.group !== 'finished')
    expect(left.map((job) => [job.id, useJobs.getState().views.get(job.id)?.reason])).toEqual([])
    expect(jobsNow()).toHaveLength(30)
    // Every kind of trouble really happened on the way.
    for (const kind of ['question', 'failed', 'startFailed', 'limit', 'accountLimit', 'blocked', 'handedIn', 'stopped'])
      expect(seen).toContain(kind)
    // 100 minutes without a reset time cost a try every half hour, not a try for each job. Two were starting beside the first.
    expect(limitHits).toBeLessThanOrEqual(6)
    // One thread and one worktree for each job that could start.
    const main = useWorkspace.getState().threads.filter((thread) => thread.parent === undefined)
    expect(main).toHaveLength(29)
    expect(app.worktrees).toBe(29)
    // No wave began before the one before it was finished.
    for (const project of [P1, P2])
      for (const wave of [2, 3, 4]) {
        const inProject = jobsNow().filter((job) => job.projectId === project)
        const starts = inProject.flatMap((job) => (job.wave === wave && job.startedAt !== null ? [job.startedAt] : []))
        const ends = inProject.flatMap((job) =>
          job.wave === wave - 1 && job.phase.kind === 'finished' ? [job.phase.at] : []
        )
        expect(Math.min(...starts)).toBeGreaterThanOrEqual(Math.max(...ends))
      }
  }, 120_000)
})
