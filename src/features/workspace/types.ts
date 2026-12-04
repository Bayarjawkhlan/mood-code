import type { AgentKind } from '@/lib/ipc'

import type { NO_PROJECT } from './constants'

export type Project = {
  id: string
  name: string
  path: string
  image: string | null
  imageCheckedAt: number | null
  pinned: boolean
  lastUsedAt: number | null
}

export type ChatItem =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'assistant'; text: string }
  | { id: string; kind: 'tool'; name: string; detail: string; output: string | null; isError: boolean }
  | { id: string; kind: 'notice'; text: string; tone: 'info' | 'error' }

export type TurnStatus = 'done' | 'failed' | 'stopped'

export type Session = {
  id: string
  projectId: string | null
  scratchPath: string | null
  title: string
  agent: AgentKind
  externalId: string | null
  createdAt: number
  updatedAt: number
  settledAt: number | null
  snoozedUntil: number | null
  turnStartedAt: number | null
  lastTurnEndedAt: number | null
  lastTurnDurationMs: number | null
  lastTurnStatus: TurnStatus | null
  items: Array<ChatItem>
}

export type SidebarView = 'sessions' | 'files' | 'git'

export type SessionBucket = 'active' | 'snoozed' | 'settled'

export type ProjectChoice = string | typeof NO_PROJECT
