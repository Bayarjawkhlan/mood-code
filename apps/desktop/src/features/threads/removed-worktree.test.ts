import '@/lib/test-page'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aPrompt, aThread } from '@/features/orchestration/fixtures'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import { DAY_MS } from '@/features/worktrees/constants'
import { removeSettledWorktrees } from '@/features/worktrees/settled'
import { deleteThreadWorktree, watchWorktreeCleanup } from '@/features/worktrees/utils'
import type * as Ipc from '@/lib/ipc'
import type { SessionEvent } from '@/lib/ipc'
import { closeSession, sendPrompt } from './utils'

type Opened = { sessionId: string; cwd: string; resumeId: string | null }

const app = vi.hoisted(() => ({
  steps: [] as Array<string>,
  sessions: new Map<string, { cwd: string; onEvent: (event: SessionEvent) => void }>()
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    sessionOpen: ({ sessionId, cwd, resumeId }: Opened, onEvent: (event: SessionEvent) => void) => {
      app.steps.push(`open ${cwd} ${resumeId}`)
      app.sessions.set(sessionId, { cwd, onEvent })
      return { providerSessionId: 'agent-session', running: false, pendingStart: null }
    },
    sessionClose: (sessionId: string) => {
      app.steps.push('close')
      app.sessions.delete(sessionId)
    },
    sessionSend: (sessionId: string, _messageId: string, text: string) => {
      const session = app.sessions.get(sessionId)
      app.steps.push(`send ${text} in ${session?.cwd}`)
      session?.onEvent({ type: 'turnDone', ok: true, stopped: false, costUsd: null, durationMs: null })
    },
    worktreeCleanup: (_root: string, _path: string, rule: string) => {
      app.steps.push(`remove ${rule}`)
      return { kind: 'removed' }
    },
    worktreeRemove: (_root: string, path: string) => {
      if (path !== '') app.steps.push('remove by hand')
      return { branchDeleted: false }
    },
    worktreeCreate: (_root: string, _projectId: string, branch: string) => {
      const folder = `/w/${branch.split('/').at(-1)}`
      app.steps.push(`create ${folder}`)
      return { branch, path: folder, root: folder, copied: [] }
    },
    gitBranches: () => ({
      current: 'main',
      defaultBranch: 'main',
      branches: ['main', 'mood/x'].map((name) => ({ name, isRemote: false, worktreePath: null, committedAt: 1 }))
    }),
    snapshotTake: () => ({ skipped: [] })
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

const project = { id: 'p', name: 'Project', path: '/repo' } as unknown as Project

const thread = () => {
  const [found] = useWorkspace.getState().threads
  if (!found) throw new Error('No thread')
  return found
}

const load = (patch: Partial<Thread> = {}) =>
  useWorkspace.setState({
    projects: [project],
    threads: [
      aThread('t', {
        projectId: project.id,
        scratchPath: null,
        externalId: 'agent-session',
        items: [aPrompt('before')],
        worktree: { base: 'main', branch: 'mood/x', path: '/w/x', root: '/w/x' },
        ...patch
      })
    ]
  })

const send = async (text: string) => {
  sendPrompt('t', { text, images: [], by: 'owner' })
  await vi.waitFor(() => expect(thread().turnStartedAt).toBeNull())
}

const settle = () => useWorkspace.getState().updateThread('t', { settledAt: Date.now() - 20 * DAY_MS })

const cleanUp = async () => {
  const stop = watchWorktreeCleanup()
  await vi.waitFor(() => expect(thread().worktree).toBeUndefined())
  stop()
}

beforeEach(async () => {
  await closeSession('t')
  app.steps.length = 0
  app.sessions.clear()
  useSettings.setState({ worktreeWhenSettled: 'remove', worktreeSettledDays: 14, worktreeDeleteMerged: true })
})

describe('a prompt after the worktree was removed while its session was open', () => {
  const removals: Array<[string, string, () => Promise<unknown>]> = [
    [
      'the hourly cleanup',
      'pushed',
      () => {
        settle()
        return cleanUp()
      }
    ],
    ['Delete merged', 'merged', cleanUp],
    [
      'Remove all settled',
      'pushed',
      () => {
        settle()
        return removeSettledWorktrees(['/w/x'])
      }
    ]
  ]

  it.each(removals)(
    'after %s opens a new session in the remade folder and resumes the agent session',
    async (_name, rule, act) => {
      load()
      await send('one')
      await act()
      await send('two')
      expect(app.steps).toEqual([
        'open /w/x agent-session',
        'send one in /w/x',
        `remove ${rule}`,
        'close',
        'create /w/x',
        'open /w/x agent-session',
        'send two in /w/x'
      ])
    }
  )

  it('goes on in the project folder after a removal by hand', async () => {
    load()
    await send('one')
    await deleteThreadWorktree('t', false)
    await send('two')
    expect(app.steps.slice(2)).toEqual(['remove by hand', 'close', 'open /repo agent-session', 'send two in /repo'])
  })
})
