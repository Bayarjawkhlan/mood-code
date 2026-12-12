import { create } from 'zustand'
import type { FileGroup, HubAgentId, HubAgents, HubSection, McpRow, SyncCheck, SyncPlan } from '@/lib/ipc'
import type { ConfigView, HookView, InstructionFilter, Invalid, OpenFile, SectionId, SkillFilter } from './types'

type HubStore = {
  section: SectionId
  agent: HubAgentId | null
  agents: HubAgents | null
  sync: SyncCheck | null
  isChecking: boolean
  groups: Partial<Record<HubSection, Array<FileGroup>>>
  mcp: Array<McpRow> | null
  open: OpenFile | null
  draft: string
  // The version on disk when it changed under an edited file; the conflict bar shows while it is set.
  diskVersion: string | null
  invalid: Invalid | null
  isSaving: boolean
  // What runs once the user answers Save, Discard or Cancel for an edited file.
  leaving: (() => void) | null
  plan: SyncPlan | null
  query: string
  skillFilter: SkillFilter
  instructionFilter: InstructionFilter
  hookView: HookView
  configView: ConfigView
  server: string | null
  isNewSkillOpen: boolean
  setSection: (section: SectionId) => void
  setAgent: (agent: HubAgentId | null) => void
  setAgents: (agents: HubAgents) => void
  setSync: (sync: SyncCheck) => void
  setChecking: (isChecking: boolean) => void
  setGroups: (section: HubSection, groups: Array<FileGroup>) => void
  setMcp: (mcp: Array<McpRow>) => void
  setOpen: (open: OpenFile | null) => void
  setDraft: (draft: string) => void
  // Replaces the text from outside the editor (a menu or the hooks form), so the editor remounts with it.
  replaceDraft: (draft: string) => void
  setDiskVersion: (diskVersion: string | null) => void
  setInvalid: (invalid: Invalid | null) => void
  setSaving: (isSaving: boolean) => void
  setLeaving: (leaving: (() => void) | null) => void
  setPlan: (plan: SyncPlan | null) => void
  setQuery: (query: string) => void
  setSkillFilter: (skillFilter: SkillFilter) => void
  setInstructionFilter: (instructionFilter: InstructionFilter) => void
  setHookView: (hookView: HookView) => void
  setConfigView: (configView: ConfigView) => void
  setServer: (server: string | null) => void
  setNewSkillOpen: (isNewSkillOpen: boolean) => void
}

export const useHub = create<HubStore>()((set) => ({
  section: 'overview',
  agent: null,
  agents: null,
  sync: null,
  isChecking: false,
  groups: {},
  mcp: null,
  open: null,
  draft: '',
  diskVersion: null,
  invalid: null,
  isSaving: false,
  leaving: null,
  plan: null,
  query: '',
  skillFilter: 'all',
  instructionFilter: 'all',
  hookView: 'form',
  configView: 'files',
  server: null,
  isNewSkillOpen: false,
  setSection: (section) => set({ section, query: '' }),
  setAgent: (agent) => set({ agent }),
  setAgents: (agents) => set({ agents }),
  setSync: (sync) => set({ sync }),
  setChecking: (isChecking) => set({ isChecking }),
  setGroups: (section, groups) => set((state) => ({ groups: { ...state.groups, [section]: groups } })),
  setMcp: (mcp) => set({ mcp }),
  setOpen: (open) => set({ open, draft: open?.text ?? '', diskVersion: null, invalid: null }),
  setDraft: (draft) => set({ draft }),
  replaceDraft: (draft) =>
    set((state) => ({ draft, open: state.open ? { ...state.open, revision: state.open.revision + 1 } : null })),
  setDiskVersion: (diskVersion) => set({ diskVersion }),
  setInvalid: (invalid) => set({ invalid }),
  setSaving: (isSaving) => set({ isSaving }),
  setLeaving: (leaving) => set({ leaving }),
  setPlan: (plan) => set({ plan }),
  setQuery: (query) => set({ query }),
  setSkillFilter: (skillFilter) => set({ skillFilter }),
  setInstructionFilter: (instructionFilter) => set({ instructionFilter }),
  setHookView: (hookView) => set({ hookView }),
  setConfigView: (configView) => set({ configView }),
  setServer: (server) => set({ server }),
  setNewSkillOpen: (isNewSkillOpen) => set({ isNewSkillOpen })
}))

export const isDirty = (state: { open: OpenFile | null; draft: string }) =>
  state.open !== null && state.draft !== state.open.text
