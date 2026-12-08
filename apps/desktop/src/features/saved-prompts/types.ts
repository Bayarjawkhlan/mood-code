import type { SAVED_PROMPT_KINDS } from './constants'

export type SavedPromptKind = (typeof SAVED_PROMPT_KINDS)[number]['id']

export type SavedPrompt = {
  id: string
  name: string
  kind: SavedPromptKind
  // null is every project.
  projectId: string | null
  text: string
}

export type SavedPromptDraft = Omit<SavedPrompt, 'id'>

export type PlaceholderValues = {
  selection: string | null
  file: string | null
}

export type SavedPromptEditing = { prompt: SavedPrompt | null; draft?: Partial<SavedPromptDraft> }
