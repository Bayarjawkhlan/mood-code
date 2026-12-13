import { msg } from '@lingui/core/macro'

export const RANGES = [
  { id: '24h', label: msg`Past 24h` },
  { id: '7d', label: msg`7 days` },
  { id: '30d', label: msg`30 days` },
  { id: '90d', label: msg`90 days` }
] as const

export const DEFAULT_RANGE = '30d'

export const MODES = [
  { id: 'cost', label: msg`Cost` },
  { id: 'tokens', label: msg`Tokens` },
  { id: 'limits', label: msg`Limits` }
] as const

export const BREAKDOWNS = [
  { id: 'model', label: msg`Model` },
  { id: 'day', label: msg`Day` }
] as const

export const TOKEN_KINDS = [
  { id: 'input', label: msg`Input`, color: 'var(--chart-1)' },
  { id: 'cacheRead', label: msg`Cache read`, color: 'var(--chart-2)' },
  { id: 'cacheWrite', label: msg`Cache write`, color: 'var(--chart-3)' },
  { id: 'output', label: msg`Output`, color: 'var(--chart-4)' }
] as const

export const LIMIT_DISPLAYS = [
  { id: 'used', label: msg`Used` },
  { id: 'left', label: msg({ message: 'Left', context: 'usage remaining' }) }
] as const
