import type { SuggestionFailure, SuggestionHeldBack, SuggestionProvider } from '@/lib/ipc'

// Empty is nothing chosen: no address of one's own, no model, no effort sent.
export type SavedSetup = { address: string; model: string; effort: string }

export type SavedSetups = Partial<Record<SuggestionProvider, SavedSetup>>

export type SuggestionChoice = {
  codeSuggestionProvider: SuggestionProvider | null
  codeSuggestionSetups: SavedSetups
}

type Outcome =
  | { type: 'answered'; ms: number }
  // Given up when the person typed on after a long wait.
  | { type: 'tooLate'; ms: number }
  | { type: 'heldBack'; why: SuggestionHeldBack; path: string }
  | { type: 'failed'; failure: SuggestionFailure }

export type Health = {
  outcome: Outcome | null
  lastMs: number | null
  // Until the setup or the key changes, or an answer the person asked for comes.
  isStopped: boolean
  restsUntil: number
}

export type OffReason = 'everywhere' | 'project' | 'large'

export type BarState = 'on' | 'off' | 'slow' | 'failed'
