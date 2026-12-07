import { create } from 'zustand'

import type { ScriptRun, ScriptRunStatus } from './types'

type ScriptsStore = {
  runs: Record<string, ScriptRun>
  setRun: (scriptId: string, run: ScriptRun) => void
  setStatus: (scriptId: string, paneId: string, status: ScriptRunStatus) => void
  endRun: (scriptId: string, paneId: string) => void
}

export const useScripts = create<ScriptsStore>()((set) => ({
  runs: {},
  setRun: (scriptId, run) => set((state) => ({ runs: { ...state.runs, [scriptId]: run } })),
  setStatus: (scriptId, paneId, status) =>
    set((state) => {
      const run = state.runs[scriptId]
      if (run?.paneId !== paneId || run.status === status) return state
      return { runs: { ...state.runs, [scriptId]: { ...run, status } } }
    }),
  endRun: (scriptId, paneId) =>
    set((state) => {
      if (state.runs[scriptId]?.paneId !== paneId) return state
      const { [scriptId]: _ended, ...runs } = state.runs
      return { runs }
    })
}))
