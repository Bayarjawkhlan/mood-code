import { THREAD_GROUPING_OPTIONS, WORKTREE_SETTLED_OPTIONS } from './constants'
import type { Settings } from './types'

export const optionOr = <T extends string>(value: unknown, options: ReadonlyArray<{ id: T }>, fallback: T): T =>
  options.find((option) => option.id === value)?.id ?? fallback

export const DEFAULT_THREAD_TREE = {
  threadGrouping: 'shared',
  worktreeWhenSettled: 'ask'
} as const satisfies Partial<Settings>

export const parseThreadTree = (stored: Record<string, unknown>) => ({
  threadGrouping: optionOr(stored.threadGrouping, THREAD_GROUPING_OPTIONS, DEFAULT_THREAD_TREE.threadGrouping),
  worktreeWhenSettled: optionOr(
    stored.worktreeWhenSettled,
    WORKTREE_SETTLED_OPTIONS,
    DEFAULT_THREAD_TREE.worktreeWhenSettled
  )
})
