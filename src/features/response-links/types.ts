import type { LocationKey } from '@/features/workspace/types'
import type { ResolvedPath } from '@/lib/ipc'

import type { SHELL_LANGUAGES } from './constants'

// `line` and `column` are 1-based, as written after the path.
export type PathRef = { raw: string; line: number | null; column: number | null }

export type PathScope = { root: string | null; key: LocationKey | null }

export type PathCheck = { root: string | null; raw: string; result: ResolvedPath | null | undefined }

export type ShellLanguage = (typeof SHELL_LANGUAGES)[number]
