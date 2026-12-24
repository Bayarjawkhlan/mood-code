import type { ProjectId } from '@/features/workspace/types'
import type { FolderLanguages } from '@/lib/ipc'
import type { SETUP_STEPS } from './constants'

export type SetupStep = (typeof SETUP_STEPS)[number]['id']

export type SetupSnapshot = {
  isDone: boolean
  // Left without finishing or skipping it. It then waits in the sidebar instead of opening at the next start.
  isLeft: boolean
  step: SetupStep
  // The project added in this setup, where the setup ends.
  projectId: ProjectId | null
  // Every folder picked here. Any other project says that somebody already works in the app.
  pickedIds: ReadonlyArray<string>
  // The ticked language plugins; null until the folder's file names were read or somebody ticked one.
  languages: ReadonlyArray<string> | null
  // Language plugins whose install was asked for and has not ended, also over a restart.
  installing: ReadonlyArray<string>
}

export type FolderScan = { folder: string; found: FolderLanguages; isLate: boolean }

export type LanguageState =
  | { kind: 'available' | 'installed' | 'waiting' | 'unknown' }
  | { kind: 'downloading'; percent: number }
  | { kind: 'failed'; message: string }
