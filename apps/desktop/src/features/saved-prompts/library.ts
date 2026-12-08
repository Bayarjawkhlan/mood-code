import type { PLACEHOLDERS } from './constants'
import type { PlaceholderValues, SavedPrompt, SavedPromptKind } from './types'

const PLACEHOLDER_PATTERN = /\{\{\s*(selection|file)\s*\}\}/g

const parseSavedPrompt = (raw: unknown): SavedPrompt | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, name, kind, projectId, text } = raw as Record<string, unknown>
  if (typeof id !== 'string' || typeof name !== 'string' || typeof text !== 'string') return null
  return {
    id,
    name,
    kind: kind === 'command' ? 'command' : 'prompt',
    projectId: typeof projectId === 'string' ? projectId : null,
    text
  }
}

export const parseSavedPrompts = (raw: unknown) =>
  Array.isArray(raw) ? raw.map(parseSavedPrompt).filter((item): item is SavedPrompt => item !== null) : []

// A placeholder without a value stays as typed, so the user sees what is missing before sending.
export const fillPlaceholders = (text: string, values: PlaceholderValues) =>
  text.replace(PLACEHOLDER_PATTERN, (match, name: (typeof PLACEHOLDERS)[number]) => values[name] ?? match)

export const hasPlaceholders = (text: string) => new RegExp(PLACEHOLDER_PATTERN.source).test(text)

export const savedPromptsFor = (prompts: ReadonlyArray<SavedPrompt>, kind: SavedPromptKind, projectId: string | null) =>
  prompts.filter((prompt) => prompt.kind === kind && (prompt.projectId === null || prompt.projectId === projectId))

export const moveSavedPrompt = (prompts: ReadonlyArray<SavedPrompt>, id: string, offset: -1 | 1) => {
  const index = prompts.findIndex((prompt) => prompt.id === id)
  const target = index + offset
  if (index < 0 || target < 0 || target >= prompts.length) return [...prompts]
  const next = [...prompts]
  const [moving] = next.splice(index, 1)
  if (moving) next.splice(target, 0, moving)
  return next
}
