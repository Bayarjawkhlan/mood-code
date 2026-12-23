import type { Project } from '@/features/workspace/types'
import { isRecord } from '@/lib/parse'

// State version 6 turned on worktrees per thread and two cleanup switches by default (spec 0067).
const WORKTREE_DEFAULTS_VERSION = 6

const CLEANUP_SWITCHES = ['worktreeDeleteWithThread', 'worktreeDeleteMerged'] as const

// Off was the old default and the only value a switch never touched could hold, so off becomes the new default.
// Someone who turned one on and back off gets it on again; the saved state cannot tell the two apart.
export const migrateWorktreeSettings = (settings: unknown, version: number): unknown => {
  if (version >= WORKTREE_DEFAULTS_VERSION || typeof settings !== 'object' || settings === null) return settings
  const migrated: Record<string, unknown> = { ...settings }
  for (const key of CLEANUP_SWITCHES) {
    if (migrated[key] === false) delete migrated[key]
  }
  return migrated
}

// `ask` was only the standard of builds before `worktreeSettledDays`, which every state saved since then has.
export const migrateSettledRule = (settings: unknown): unknown => {
  if (!isRecord(settings) || settings.worktreeWhenSettled !== 'ask' || 'worktreeSettledDays' in settings)
    return settings
  const { worktreeWhenSettled: _standard, ...rest } = settings
  return rest
}

// Missing means the default, a worktree; only an explicit opt-out in project settings is false.
export const startsInWorktree = (project: Pick<Project, 'worktreeByDefault' | 'lastRunsOn'>) =>
  project.worktreeByDefault !== false && project.lastRunsOn === undefined
