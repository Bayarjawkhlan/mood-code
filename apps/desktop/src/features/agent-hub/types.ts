import type { HubFormat } from '@/lib/ipc'
import type { HOOK_VIEWS, INSTRUCTION_FILTERS, SECTIONS } from './constants'

export type SectionId = (typeof SECTIONS)[number]['id']

export type InstructionFilter = (typeof INSTRUCTION_FILTERS)[number]['id']

export type HookView = (typeof HOOK_VIEWS)[number]['id']

export type SkillFilter = 'all' | 'copies' | 'manual'

export type ConfigView = 'files' | 'mcp'

export type OpenFile = {
  path: string
  // The text on disk when it was loaded or last saved; the editor's draft is compared against it.
  text: string
  version: string
  format: HubFormat
  exists: boolean
  // Bumped on every load so the editor remounts with the new text.
  revision: number
}

export type Invalid = { message: string; line: number | null }
