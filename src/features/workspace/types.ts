import type { AgentKind } from '@/lib/ipc'

export type Project = {
  id: string
  name: string
  path: string
}

export type ChatItem =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'assistant'; text: string }
  | { id: string; kind: 'tool'; name: string; detail: string; output: string | null; isError: boolean }
  | { id: string; kind: 'notice'; text: string; tone: 'info' | 'error' }

export type Session = {
  id: string
  projectId: string
  title: string
  agent: AgentKind
  externalId: string | null
  createdAt: number
  updatedAt: number
  settledAt: number | null
  snoozedUntil: number | null
  items: Array<ChatItem>
}

export type SidebarView = 'sessions' | 'files' | 'git'

export type SessionFilter = 'active' | 'snoozed' | 'settled'
