import type { NO_PROJECT } from '@/features/workspace/constants'
import type { ProjectId } from '@/features/workspace/types'

// `source:id`, unique across the CLIs.
export type SessionKey = string

export type ProjectPick = ProjectId | typeof NO_PROJECT

export type TextPart = { text: string; isMatch: boolean }
