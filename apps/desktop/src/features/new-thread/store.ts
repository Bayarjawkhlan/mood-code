import { create } from 'zustand'
import type { ProjectChoice } from '@/features/workspace/types'

type NewThreadStore = {
  isOpen: boolean
  // Null starts on the default project: the rail's filter, then Settings → Threads → Project.
  project: ProjectChoice | null
  // Typed into the prompt, not sent, when the dialog opens (a thread from a GitHub issue).
  prompt: string | null
  open: (project?: ProjectChoice | null, prompt?: string | null) => void
  close: () => void
  setProject: (project: ProjectChoice) => void
}

export const useNewThread = create<NewThreadStore>()((set) => ({
  isOpen: false,
  project: null,
  prompt: null,
  open: (project = null, prompt = null) => set({ isOpen: true, project, prompt }),
  close: () => set({ isOpen: false }),
  setProject: (project) => set({ project })
}))
