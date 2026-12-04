import type { GitChange } from './types'

export const gitChange = (code: string): GitChange => {
  if (code === '??') return 'untracked'
  if (code === '!!') return 'ignored'
  if (code.includes('U')) return 'modified'
  if (code.includes('D')) return 'deleted'
  if (code.startsWith('A')) return 'added'
  if (code.startsWith('R') || code.startsWith('C')) return 'renamed'
  return 'modified'
}
