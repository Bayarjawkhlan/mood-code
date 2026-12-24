import type { Project, ProjectId } from '@/features/workspace/types'
import type { MemoryGraph, MemoryNote, MemoryRecentChange } from '@/lib/ipc'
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
  // Projects whose memory no other project may read or ask about.
  privateProjects: Array<ProjectId>
  // Where the projects of both lists really are, removed ones too: one added again has a new id.
  closedPaths: Record<ProjectId, string>
  // When the curator last looked at each thread, so it runs once per idle period.
  checkedAt: Record<string, number>
  // Projects whose first soul was written, already there or tried, so one the owner deletes does not come back.
  soulsDrafted: Array<ProjectId>
  // When the Memory page was last opened; agents' changes after it get a dot.
  pageSeenAt: number
  view: MemoryView
  graph: GraphSettings
  positions: GraphPositions
  noteGraphSteps: number
  folded: Array<NoteSection>
}

export type MemorySnapshot = MemorySettings

// `id` is `me`, `notes` or a project folder's slug.
export type FolderId = string

export type VaultView = {
  notes: Array<MemoryNote>
  changes: Array<MemoryRecentChange>
  projects: Record<FolderId, Project>
  graph: MemoryGraph
}

// A project folder whose project was removed from the app has no `project` and shows its slug.
export type FolderNode = { id: FolderId; project: Project | null; notes: Array<MemoryNote> }

export type NoteDraft = { kind: 'new'; folder: FolderId } | { kind: 'edit'; path: string }

// `id` is `project:<project id>` for a project that has no vault folder yet.
export type FolderOption = { id: FolderId; name: string; project: Project | null }

export type MemoryView = 'notes' | 'graph'

export type NoteSection = 'graph' | 'linkedFrom' | 'related'

export type GraphSettings = {
  search: string
  hiddenFolders: Array<FolderId>
  tags: boolean
  related: boolean
  indexes: boolean
  orphans: boolean
  missing: boolean
  textSize: number
  dotSize: number
  lineSize: number
  centre: number
  push: number
  pull: number
  length: number
}

// Note path → where its dot was left.
export type GraphPositions = Record<string, readonly [number, number]>

// `id` is a note's path, a missing note's path, or `#tag`. `weight` is what its lines add up to.
export type GraphNode = {
  id: string
  kind: 'note' | 'missing' | 'tag'
  title: string
  label: string
  folder: FolderId
  updatedAt: number
  weight: number
  isSoul?: true
}

// `part` is no line in any file: the note only belongs to the project of that soul.
export type GraphEdge = { from: string; to: string; kind: 'link' | 'related' | 'part' }

export type VisibleGraph = { nodes: Array<GraphNode>; edges: Array<GraphEdge> }

export type GraphColor = { token: string } | { light: string; dark: string }

export type Rgb = readonly [number, number, number]

export type Point = { x: number; y: number }

// Screen = graph × zoom + (x, y).
export type GraphView = Point & { zoom: number }

export type Box = { left: number; top: number; width: number; height: number }

// A title goes under its dot, or at `topAbove` when something is in the way.
export type LabelBox = Box & { id: string; topAbove: number; priority: number; always: boolean; isOverNotes?: boolean }
