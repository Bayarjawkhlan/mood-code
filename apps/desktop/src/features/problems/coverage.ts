import { isInside } from '@/features/files/paths'
import type { CheckRun } from '@/lib/ipc'
import type { Problem } from './types'

export const CHECKED_FILES: Record<string, RegExp> = { tsc: /\.[cm]?[jt]sx?$/, 'cargo check': /\.rs$/ }

type Run = Pick<CheckRun, 'tool' | 'folder' | 'gap'>

export const coverageOf = (runs: ReadonlyArray<Run>, path: string): 'fully' | 'partly' | 'not' => {
  const sameTool = runs.filter((run) => CHECKED_FILES[run.tool]?.test(path))
  const around = sameTool.filter((run) => isInside(run.folder, path))
  // A config can name files outside its folder, so for those any run may have been the one.
  const those = around.length > 0 ? around : sameTool
  if (those.length === 0) return 'not'
  return those.every((run) => run.gap === null) ? 'fully' : 'partly'
}

export const errorsToKeep = (before: ReadonlyArray<Problem>, now: ReadonlyArray<Problem>) =>
  now.some((problem) => problem.severity === 'error') ? [] : before.filter((problem) => problem.severity === 'error')
