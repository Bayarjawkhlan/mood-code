import { create } from 'zustand'
import type { ProblemFilter, ProjectCheckState, ProjectProblems } from './types'

type ProblemsStore = {
  byRoot: Record<string, ProjectProblems>
  checks: Record<string, ProjectCheckState>
  filter: ProblemFilter
  collapsed: ReadonlySet<string>
  setProblems: (root: string, problems: ProjectProblems) => void
  setCheck: (root: string, check: Partial<ProjectCheckState>) => void
  setFilter: (filter: Partial<ProblemFilter>) => void
  setCollapsed: (collapsed: ReadonlySet<string>) => void
}

const NEVER_CHECKED: ProjectCheckState = {
  isRunning: false,
  runs: [],
  skipped: [],
  checkedAt: null,
  isCut: false,
  isOld: false,
  error: null
}

export const useProblems = create<ProblemsStore>()((set) => ({
  byRoot: {},
  checks: {},
  filter: { text: '', errors: true, warnings: true },
  collapsed: new Set(),
  setProblems: (root, problems) => set((state) => ({ byRoot: { ...state.byRoot, [root]: problems } })),
  setCheck: (root, check) =>
    set((state) => ({
      checks: { ...state.checks, [root]: { ...(state.checks[root] ?? NEVER_CHECKED), ...check } }
    })),
  setFilter: (filter) => set((state) => ({ filter: { ...state.filter, ...filter } })),
  setCollapsed: (collapsed) => set({ collapsed })
}))
