import type { ProjectId } from '@/features/workspace/types'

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
  // When the curator last looked at each session, so it runs once per idle period.
  checkedAt: Record<string, number>
}

export type MemorySnapshot = MemorySettings
