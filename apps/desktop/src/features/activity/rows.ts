import type { ProjectTerminalTab } from '@/features/terminal/types'
import type { Project, Thread } from '@/features/workspace/types'
import type { ActivityOwner, ActivitySnapshot, ActivityUsage, PortRow } from '@/lib/ipc'
import type {
  ActivityContext,
  ActivityGroup,
  ActivityRow,
  ActivityView,
  PortItem,
  PortsView,
  Subject,
  Where
} from './types'

const MAIN_WINDOW = 'main'

const projectOfKey = (context: ActivityContext, key: string | null): Project | null => {
  if (key === null) return null
  const direct = context.projects.find((project) => project.id === key)
  if (direct) return direct
  const worktreeThread = context.threads.find((thread) => thread.worktree?.path === key)
  return context.projects.find((project) => project.id === worktreeThread?.projectId) ?? null
}

const whereOfProject = (project: Project | null): Where =>
  project ? { kind: 'project', projectId: project.id, name: project.name } : { kind: 'none' }

const whereOfThread = (context: ActivityContext, thread: Thread | undefined): Where =>
  whereOfProject(context.projects.find((project) => project.id === thread?.projectId) ?? null)

const tabOfPty = (context: ActivityContext, ptyId: number) =>
  context.tabs.find((tab) => tab.paneIds.some((paneId) => context.panes.get(paneId)?.ptyId === ptyId)) ?? null

const terminalSubject = (context: ActivityContext, tab: ProjectTerminalTab | null): Subject => ({
  kind: 'terminal',
  tabId: tab?.id ?? null,
  cwdKey: tab?.cwdKey ?? null,
  title: tab ? (context.tabTitles.get(tab.id) ?? null) : null
})

const describeOwner = (context: ActivityContext, owner: ActivityOwner): { subject: Subject; where: Where } => {
  switch (owner.type) {
    case 'app':
      return { subject: { kind: 'app' }, where: { kind: 'app' } }
    case 'thread': {
      const thread = context.threads.find((item) => item.id === owner.threadId)
      return {
        subject: { kind: 'thread', threadId: owner.threadId, title: thread?.title ?? null },
        where: whereOfThread(context, thread)
      }
    }
    case 'server':
      return {
        subject: { kind: 'server', label: owner.label, threads: owner.threadIds.length },
        where: { kind: 'servers' }
      }
    case 'terminal': {
      if (owner.window !== null && owner.window !== MAIN_WINDOW) {
        return { subject: terminalSubject(context, null), where: { kind: 'otherWindows' } }
      }
      const tab = tabOfPty(context, owner.terminalId)
      return {
        subject: terminalSubject(context, tab),
        where: whereOfProject(projectOfKey(context, tab?.cwdKey ?? null))
      }
    }
  }
}

const whereId = (where: Where) => (where.kind === 'project' ? `project:${where.projectId}` : where.kind)

const rowOf = (context: ActivityContext, usage: ActivityUsage): { row: ActivityRow; where: Where } => {
  const { subject, where } = describeOwner(context, usage.owner)
  return {
    row: {
      id: `pid:${usage.pid}`,
      subject,
      usage: { cpu: usage.cpu, memory: usage.memory, processes: usage.processes },
      pid: usage.pid,
      environmentId: null
    },
    where
  }
}

// Work on another environment has no numbers here; it is listed so Open still reaches it.
const remoteRows = (context: ActivityContext): Array<{ row: ActivityRow; where: Where }> => {
  const threads = context.threads
    .filter((thread) => thread.turnStartedAt !== null)
    .flatMap((thread) => {
      const environmentId = thread.environmentId ?? thread.runsOn
      if (environmentId === undefined) return []
      return [
        {
          row: {
            id: `remote-thread:${thread.id}`,
            subject: { kind: 'thread', threadId: thread.id, title: thread.title },
            usage: null,
            pid: null,
            environmentId
          } satisfies ActivityRow,
          where: whereOfThread(context, thread)
        }
      ]
    })
  const terminals = context.tabs.flatMap((tab) => {
    const environmentId = tab.paneIds
      .map((paneId) => context.panes.get(paneId)?.environmentId ?? null)
      .find((id) => id !== null)
    if (environmentId === undefined || environmentId === null) return []
    return [
      {
        row: {
          id: `remote-tab:${tab.id}`,
          subject: terminalSubject(context, tab),
          usage: null,
          pid: null,
          environmentId
        } satisfies ActivityRow,
        where: whereOfProject(projectOfKey(context, tab.cwdKey))
      }
    ]
  })
  return [...threads, ...terminals]
}

const memoryOf = (row: ActivityRow) => row.usage?.memory ?? -1

export const activityView = (snapshot: ActivitySnapshot, context: ActivityContext): ActivityView => {
  const totals = { total: snapshot.totalMemory, app: 0, agents: 0, terminals: 0 }
  for (const usage of snapshot.rows) {
    if (usage.owner.type === 'app') totals.app += usage.memory
    else if (usage.owner.type === 'terminal') totals.terminals += usage.memory
    else totals.agents += usage.memory
  }

  const groups = new Map<string, ActivityGroup>()
  for (const { row, where } of [...snapshot.rows.map((usage) => rowOf(context, usage)), ...remoteRows(context)]) {
    const id = whereId(where)
    const group = groups.get(id) ?? { id, where, memory: 0, rows: [] }
    group.rows.push(row)
    group.memory += row.usage?.memory ?? 0
    groups.set(id, group)
  }
  for (const group of groups.values()) group.rows.sort((a, b) => memoryOf(b) - memoryOf(a))
  const sorted = [...groups.values()].sort((a, b) => {
    if (a.where.kind === 'app' || b.where.kind === 'app') return a.where.kind === 'app' ? 1 : -1
    return b.memory - a.memory
  })
  return { totals, groups: sorted }
}

export const portsView = (rows: ReadonlyArray<PortRow>, context: ActivityContext): PortsView => {
  const own: Array<PortItem> = []
  const other: Array<PortItem> = []
  for (const row of [...rows].sort((a, b) => a.port - b.port || (a.pid ?? 0) - (b.pid ?? 0))) {
    const described = row.owner ? describeOwner(context, row.owner) : null
    const item: PortItem = {
      id: `${row.port}:${row.pid ?? ''}`,
      port: row.port,
      address: row.addresses.join(', '),
      process: row.process,
      pid: row.pid,
      subject: described?.subject ?? null,
      where: described?.where ?? null,
      canStop: row.pid !== null && row.owner !== null && row.owner.type !== 'app'
    }
    if (row.owner) own.push(item)
    else other.push(item)
  }
  return { own, other }
}

export const portUrl = (port: number) => `http://localhost:${port}`
