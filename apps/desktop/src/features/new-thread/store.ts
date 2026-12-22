import { create } from 'zustand'
import type { ProjectChoice } from '@/features/workspace/types'
import type { WorkspaceChoice } from '@/features/worktrees/types'

type NewThreadStore = {
  isOpen: boolean
  // Null starts on the default project: the rail's filter, then Settings → Threads → Project.
  project: ProjectChoice | null
  // Typed into the prompt, not sent, when the dialog opens (a thread from a GitHub issue).
  prompt: string | null
  // Where the thread starts when it is opened from a branch row or a thread; null follows the project's default.
  workspace: WorkspaceChoice | null
  open: (project?: ProjectChoice | null, prompt?: string | null, workspace?: WorkspaceChoice | null) => void
  close: () => void
  setProject: (project: ProjectChoice) => void
}

export const useNewThread = create<NewThreadStore>()((set) => ({
  isOpen: false,
  project: null,
  prompt: null,
  workspace: null,
  open: (project = null, prompt = null, workspace = null) => set({ isOpen: true, project, prompt, workspace }),
  close: () => set({ isOpen: false }),
  setProject: (project) => set({ project })
}))
