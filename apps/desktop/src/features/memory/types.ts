import type { Project, ProjectId } from '@/features/workspace/types'
import type { MemoryNote, MemoryRecentChange } from '@/lib/ipc'
import type { CURATOR_KINDS } from './constants'

export type CuratorKind = (typeof CURATOR_KINDS)[number]

export type MemorySettings = {
  enabled: boolean
  // Null is the default vault, ~/.mood-code/vault.
  vaultDir: string | null
  // A Claude or Codex provider instance id; null is the default Claude instance.
  curatorInstanceId: string | null
  // Empty is the curator's cheap default.
  curatorModel: string
  disabledProjects: Array<ProjectId>
  // When the curator last looked at each thread, so it runs once per idle period.
  checkedAt: Record<string, number>
  // When the Memory page was last opened; agents' changes after it get a dot.
  pageSeenAt: number
}

export type MemorySnapshot = MemorySettings

// `id` is `me`, `notes` or a project folder's slug.
export type FolderId = string

export type VaultView = {
  notes: Array<MemoryNote>
  changes: Array<MemoryRecentChange>
  projects: Record<FolderId, Project>
}

// A project folder whose project was removed from the app has no `project` and shows its slug.
export type FolderNode = { id: FolderId; project: Project | null; notes: Array<MemoryNote> }

export type NoteDraft = { kind: 'new'; folder: FolderId } | { kind: 'edit'; path: string }

// `id` is `project:<project id>` for a project that has no vault folder yet.
export type FolderOption = { id: FolderId; name: string; project: Project | null }
