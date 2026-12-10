import { describe, expect, it } from 'vitest'
import type { ProjectTerminalTab } from '@/features/terminal/types'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import type { ActivityUsage, PortRow } from '@/lib/ipc'
import { activityView, portsView } from './rows'
import type { ActivityContext } from './types'

const project = (id: string, name: string): Project => ({
  id: id as ProjectId,
  name,
  path: `/p/${id}`,
  image: null,
  imageCheckedAt: null,
  pinned: false,
  lastUsedAt: null
})

const thread = (id: string, projectId: string | null, patch: Partial<Thread> = {}): Thread => ({
  id,
  projectId: projectId as ProjectId | null,
  scratchPath: null,
  title: `Thread ${id}`,
  agent: 'claude',
  externalId: null,
  pendingStart: null,
  createdAt: 0,
  updatedAt: 0,
  settledAt: null,
  snoozedUntil: null,
  pinnedAt: null,
  archivedAt: null,
  turnStartedAt: null,
  lastTurnEndedAt: null,
  lastTurnDurationMs: null,
  lastTurnStatus: null,
  choice: null,
  queue: [],
  unread: false,
  items: [],
  subThreads: [],
  ...patch
})

const tab = (id: string, cwdKey: string | null, paneIds: Array<string>): ProjectTerminalTab => ({
  id,
  customTitle: null,
  commandTitle: null,
  paneIds,
  activePaneId: paneIds[0] ?? '',
  cwdKey
})

const context = (): ActivityContext => ({
  projects: [project('web', 'Web'), project('api', 'API')],
  threads: [
    thread('t1', 'web'),
    thread('t2', 'api'),
    thread('t3', 'web', { turnStartedAt: 1, environmentId: 'box' }),
    thread('wt', 'api', { worktree: { base: 'main', branch: 'b', path: '/wt/api-b', root: '/p/api' } })
  ],
  tabs: [tab('tab1', 'web', ['pane1']), tab('tab2', '/wt/api-b', ['pane2']), tab('tab3', 'api', ['pane3'])],
  panes: new Map([
    ['pane1', { ptyId: 1, environmentId: null }],
    ['pane2', { ptyId: 2, environmentId: null }],
    ['pane3', { ptyId: null, environmentId: 'box' }]
  ]),
  tabTitles: new Map([
    ['tab1', 'Terminal 1'],
    ['tab2', 'dev'],
    ['tab3', 'Terminal on box']
  ])
})

const usage = (owner: ActivityUsage['owner'], pid: number, memory: number): ActivityUsage => ({
  owner,
  pid,
  cpu: 1,
  memory,
  processes: 1
})

describe('activityView', () => {
  const rows = [
    usage({ type: 'app' }, 1, 900),
    usage({ type: 'thread', threadId: 't1' }, 10, 100),
    usage({ type: 'thread', threadId: 't2' }, 20, 50),
    usage({ type: 'terminal', terminalId: 1, window: 'main' }, 30, 300),
    usage({ type: 'terminal', terminalId: 2, window: 'main' }, 40, 70),
    usage({ type: 'server', label: 'Codex', threadIds: ['x'] }, 50, 10),
    usage({ type: 'terminal', terminalId: 9, window: 'ide-1' }, 60, 5)
  ]

  it('sums Mood Code, agents and terminals for the memory bar', () => {
    const { totals } = activityView({ totalMemory: 16_000, rows }, context())
    expect(totals).toEqual({ total: 16_000, app: 900, agents: 160, terminals: 375 })
  })

  it('groups by project, sorted by memory, with Mood Code last', () => {
    const { groups } = activityView({ totalMemory: 16_000, rows }, context())
    expect(groups.map((group) => group.id)).toEqual(['project:web', 'project:api', 'servers', 'otherWindows', 'app'])
    const web = groups[0]
    expect(web?.rows.map((row) => row.id)).toEqual(['pid:30', 'pid:10', 'remote-thread:t3'])
  })

  it('files a worktree terminal under the project behind the worktree', () => {
    const { groups } = activityView({ totalMemory: 16_000, rows }, context())
    const api = groups.find((group) => group.id === 'project:api')
    expect(api?.rows.map((row) => row.subject)).toContainEqual({
      kind: 'terminal',
      tabId: 'tab2',
      cwdKey: '/wt/api-b',
      title: 'dev'
    })
  })

  it('lists remote work without numbers', () => {
    const { groups } = activityView({ totalMemory: 16_000, rows: [] }, context())
    const remote = groups.flatMap((group) => group.rows)
    expect(remote.map((row) => [row.id, row.environmentId, row.usage])).toEqual([
      ['remote-thread:t3', 'box', null],
      ['remote-tab:tab3', 'box', null]
    ])
  })

  it('keeps a thread missing from the store as an untitled row', () => {
    const view = activityView(
      { totalMemory: 1, rows: [usage({ type: 'thread', threadId: 'gone' }, 7, 1)] },
      { ...context(), threads: [] }
    )
    expect(view.groups[0]?.where).toEqual({ kind: 'none' })
    expect(view.groups[0]?.rows[0]?.subject).toEqual({ kind: 'thread', threadId: 'gone', title: null })
  })
})

describe('portsView', () => {
  const port = (portNumber: number, pid: number | null, owner: PortRow['owner']): PortRow => ({
    port: portNumber,
    addresses: ['127.0.0.1:' + portNumber, '[::1]:' + portNumber],
    pid,
    process: 'node',
    owner
  })

  it('puts Mood Code ports first and offers Stop only for its agents and terminals', () => {
    const view = portsView(
      [
        port(8080, 5, null),
        port(5173, 30, { type: 'terminal', terminalId: 1, window: 'main' }),
        port(3773, 1, { type: 'app' }),
        port(22, null, null)
      ],
      context()
    )
    expect(view.own.map((item) => [item.port, item.canStop])).toEqual([
      [3773, false],
      [5173, true]
    ])
    expect(view.other.map((item) => [item.port, item.canStop])).toEqual([
      [22, false],
      [8080, false]
    ])
    expect(view.own[1]?.address).toBe('127.0.0.1:5173, [::1]:5173')
    expect(view.own[1]?.where).toEqual({ kind: 'project', projectId: 'web', name: 'Web' })
  })
})
