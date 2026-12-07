import { create } from 'zustand'

import type { CustomFormatter, FormatterTool } from '@/lib/ipc'

import { FORMATTER_TOOLS } from './constants'
import type { DownloadState, FormatterSnapshot, MissingTool } from './types'

type FormatterStore = FormatterSnapshot & {
  missing: Record<string, Array<MissingTool>>
  downloads: Partial<Record<FormatterTool, DownloadState>>
  // Bumped when a tool is installed or removed, so open views read its status again.
  changes: number
  decline: (projectId: string, tool: FormatterTool) => void
  resetDeclined: (projectId: string, tool: FormatterTool | null) => void
  reportMissing: (root: string, missing: MissingTool) => void
  clearMissing: (tool: FormatterTool) => void
  setDownload: (tool: FormatterTool, state: DownloadState | null) => void
  markChanged: () => void
}

export const useFormatter = create<FormatterStore>()((set) => ({
  declined: {},
  missing: {},
  downloads: {},
  changes: 0,
  decline: (projectId, tool) =>
    set((state) => {
      const tools = state.declined[projectId] ?? []
      return tools.includes(tool) ? state : { declined: { ...state.declined, [projectId]: [...tools, tool] } }
    }),
  resetDeclined: (projectId, tool) =>
    set((state) => {
      const { [projectId]: tools = [], ...rest } = state.declined
      const kept = tool === null ? [] : tools.filter((item) => item !== tool)
      return { declined: kept.length > 0 ? { ...rest, [projectId]: kept } : rest }
    }),
  reportMissing: (root, missing) =>
    set((state) => {
      const tools = state.missing[root] ?? []
      if (tools.some((item) => item.tool === missing.tool)) return state
      return { missing: { ...state.missing, [root]: [...tools, missing] } }
    }),
  clearMissing: (tool) =>
    set((state) => ({
      missing: Object.fromEntries(
        Object.entries(state.missing).map(([root, tools]) => [root, tools.filter((item) => item.tool !== tool)])
      )
    })),
  setDownload: (tool, download) =>
    set((state) => {
      const { [tool]: _previous, ...rest } = state.downloads
      return { downloads: download === null ? rest : { ...rest, [tool]: download } }
    }),
  markChanged: () => set((state) => ({ changes: state.changes + 1 }))
}))

export const formatterSnapshot = (): FormatterSnapshot => ({ declined: useFormatter.getState().declined })

export const parseFormatterTools = (raw: unknown): Array<FormatterTool> =>
  Array.isArray(raw) ? FORMATTER_TOOLS.filter((tool) => raw.includes(tool)) : []

const parseCustomFormatter = (raw: unknown): CustomFormatter | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, name, fileTypes, command, enabled } = raw as Record<string, unknown>
  if (typeof id !== 'string' || typeof name !== 'string' || typeof command !== 'string') return null
  const types = Array.isArray(fileTypes) ? fileTypes.filter((type): type is string => typeof type === 'string') : []
  return { id, name, fileTypes: types, command, enabled: enabled !== false }
}

export const parseCustomFormatters = (raw: unknown): Array<CustomFormatter> =>
  Array.isArray(raw)
    ? raw.map(parseCustomFormatter).filter((formatter): formatter is CustomFormatter => formatter !== null)
    : []

export const hydrateFormatter = (data: unknown) => {
  if (typeof data !== 'object' || data === null || !('declined' in data)) return
  const { declined } = data
  if (typeof declined !== 'object' || declined === null || Array.isArray(declined)) return
  const parsed: FormatterSnapshot['declined'] = {}
  for (const [projectId, tools] of Object.entries(declined)) {
    const known = parseFormatterTools(tools)
    if (known.length > 0) parsed[projectId] = known
  }
  useFormatter.setState({ declined: parsed })
}
