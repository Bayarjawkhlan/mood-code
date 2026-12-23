import { THREAD_GROUPING_OPTIONS, WORKTREE_SETTLED_DAYS, WORKTREE_SETTLED_OPTIONS } from './constants'
import type { Settings } from './types'

export const optionOr = <T extends string>(value: unknown, options: ReadonlyArray<{ id: T }>, fallback: T): T =>
  options.find((option) => option.id === value)?.id ?? fallback

export const DEFAULT_THREAD_TREE = {
  threadGrouping: 'shared',
  worktreeWhenSettled: 'remove',
  worktreeSettledDays: 14
} as const satisfies Partial<Settings>

export const clampWorktreeDays = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(WORKTREE_SETTLED_DAYS.max, Math.max(WORKTREE_SETTLED_DAYS.min, Math.round(value)))
    : DEFAULT_THREAD_TREE.worktreeSettledDays

export const parseThreadTree = (stored: Record<string, unknown>) => ({
  threadGrouping: optionOr(stored.threadGrouping, THREAD_GROUPING_OPTIONS, DEFAULT_THREAD_TREE.threadGrouping),
  worktreeWhenSettled: optionOr(
    stored.worktreeWhenSettled,
    WORKTREE_SETTLED_OPTIONS,
    DEFAULT_THREAD_TREE.worktreeWhenSettled
  ),
  worktreeSettledDays: clampWorktreeDays(stored.worktreeSettledDays)
})
