import type { CheckProblem, CheckRun, CheckSkipped } from '@/lib/ipc'

export type Problem = Omit<CheckProblem, 'path'>

export type ProblemFile = {
  path: string
  problems: ReadonlyArray<Problem>
  errors: number
  warnings: number
  // Changed on disk since anything looked at it.
  isStale: boolean
}

export type ProjectProblems = { files: ReadonlyArray<ProblemFile>; errors: number; warnings: number }

export type ProjectCheckState = {
  isRunning: boolean
  runs: ReadonlyArray<CheckRun>
  skipped: ReadonlyArray<CheckSkipped>
  checkedAt: number | null
  isCut: boolean
  isOld: boolean
  error: string | null
}

export type ProblemFilter = { text: string; errors: boolean; warnings: boolean }

export type ProblemRow =
  | { kind: 'file'; id: string; file: ProblemFile; count: number; isCollapsed: boolean }
  | { kind: 'problem'; id: string; file: ProblemFile; problem: Problem }
