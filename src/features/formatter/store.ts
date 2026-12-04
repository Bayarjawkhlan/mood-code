import { create } from 'zustand'

import type { FormatterTool } from '@/lib/ipc'

import type { FormatterSnapshot } from './types'

type FormatterStore = FormatterSnapshot & {
  decline: (projectId: string, tool: FormatterTool) => void
}

export const useFormatter = create<FormatterStore>()((set) => ({
  declined: {},
  decline: (projectId, tool) =>
    set((state) => {
      const tools = state.declined[projectId] ?? []
      return tools.includes(tool) ? state : { declined: { ...state.declined, [projectId]: [...tools, tool] } }
    })
}))

const TOOLS: ReadonlyArray<FormatterTool> = ['ruff', 'gofmt', 'rustfmt']

export const formatterSnapshot = (): FormatterSnapshot => ({ declined: useFormatter.getState().declined })

export const hydrateFormatter = (data: unknown) => {
  if (typeof data !== 'object' || data === null || !('declined' in data)) return
  const { declined } = data
  if (typeof declined !== 'object' || declined === null || Array.isArray(declined)) return
  const parsed: FormatterSnapshot['declined'] = {}
  for (const [projectId, tools] of Object.entries(declined)) {
    if (!Array.isArray(tools)) continue
    const known = TOOLS.filter((tool) => tools.includes(tool))
    if (known.length > 0) parsed[projectId] = known
  }
  useFormatter.setState({ declined: parsed })
}
