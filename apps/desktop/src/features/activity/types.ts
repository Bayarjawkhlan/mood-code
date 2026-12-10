import type { ProjectTerminalTab } from '@/features/terminal/types'
import type { Project, Thread } from '@/features/workspace/types'
import type { ACTIVITY_TABS } from './constants'

export type ActivityTab = (typeof ACTIVITY_TABS)[number]

type TerminalPane = { ptyId: number | null; environmentId: string | null }

export type ActivityContext = {
  projects: ReadonlyArray<Project>
  threads: ReadonlyArray<Thread>
  tabs: ReadonlyArray<ProjectTerminalTab>
  panes: ReadonlyMap<string, TerminalPane>
  tabTitles: ReadonlyMap<string, string>
}

// `title` null: the thread or tab is not in this window's state, so the row shows a generic name.
export type Subject =
  | { kind: 'app' }
  | { kind: 'thread'; threadId: string; title: string | null }
  | { kind: 'server'; label: string; threads: number }
  | { kind: 'terminal'; tabId: string | null; cwdKey: string | null; title: string | null }

export type Where =
  | { kind: 'project'; projectId: string; name: string }
  | { kind: 'none' }
  | { kind: 'servers' }
  | { kind: 'otherWindows' }
  | { kind: 'app' }

export type ActivityRow = {
  id: string
  subject: Subject
  // Null for work on another environment, which is not measured here.
  usage: { cpu: number; memory: number; processes: number } | null
  pid: number | null
  environmentId: string | null
}

export type ActivityGroup = { id: string; where: Where; memory: number; rows: Array<ActivityRow> }

export type MemoryTotals = { total: number; app: number; agents: number; terminals: number }

export type ActivityView = { totals: MemoryTotals; groups: Array<ActivityGroup> }

export type PortItem = {
  id: string
  port: number
  address: string
  process: string
  pid: number | null
  subject: Subject | null
  where: Where | null
  canStop: boolean
}

export type PortsView = { own: Array<PortItem>; other: Array<PortItem> }

export type StopTarget = { pid: number; threadId: string | null; name: string }
