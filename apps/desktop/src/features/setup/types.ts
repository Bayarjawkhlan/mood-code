import type { ProjectId } from '@/features/workspace/types'
import type { FolderLanguages } from '@/lib/ipc'
import type { SETUP_STEPS } from './constants'

export type SetupStep = (typeof SETUP_STEPS)[number]['id']

export type SetupSnapshot = {
  isDone: boolean
  step: SetupStep
  // The project added in this setup, where the setup ends.
  projectId: ProjectId | null
  // The ticked language plugins; null until the folder's file names were read or somebody ticked one.
  languages: ReadonlyArray<string> | null
}

export type FolderScan = { folder: string; found: FolderLanguages | null }

export type LanguageState =
  | { kind: 'available' | 'installed' | 'waiting' }
  | { kind: 'downloading'; percent: number }
  | { kind: 'failed'; message: string }
