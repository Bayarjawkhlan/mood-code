import type { AgentKind, UsageDashboard } from '@/lib/ipc'
import type { BREAKDOWNS, MODES, TOKEN_KINDS } from './constants'

export type UsageMode = (typeof MODES)[number]['id']

export type Breakdown = (typeof BREAKDOWNS)[number]['id']

export type TokenKind = (typeof TOKEN_KINDS)[number]['id']

export type DashboardLoad =
  | { type: 'loading' }
  | { type: 'ready'; dashboard: UsageDashboard }
  | { type: 'error'; message: string }

export type BreakdownRow = {
  key: string
  name: string
  provider: AgentKind | null
  // The tab's measure: dollars on Cost, processed tokens on Tokens. Null when the row has no price.
  value: number | null
  cost: string
  tokens: number
  sessions: string
}
