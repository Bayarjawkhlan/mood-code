import { create } from 'zustand'

import type { DraftPrompt } from './types'

type IssuesStore = { draftPrompt: DraftPrompt | null; setDraftPrompt: (draftPrompt: DraftPrompt | null) => void }

export const useIssues = create<IssuesStore>()((set) => ({
  draftPrompt: null,
  setDraftPrompt: (draftPrompt) => set({ draftPrompt })
}))
