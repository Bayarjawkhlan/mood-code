import { create } from 'zustand'
import type { PluginProblem, PluginReview, UserPlugin } from '@/lib/ipc'

export type LinkRequest = { pluginName: string; url: string; host: string }

export type RunResult = {
  title: string
  code: number | null
  stdout: string
  stderr: string
}

// `title` names what was checked; no items means nothing is wrong.
export type ProblemList = { title: string; items: Array<PluginProblem> }

type UserPluginsStore = {
  // Null until the first load, so nothing the plugins add is taken away while the app starts.
  plugins: Array<UserPlugin> | null
  // What tools put in their status items, by `plugin/item`.
  statusTexts: Record<string, string>
  isCreating: boolean
  isLinkOpen: boolean
  review: PluginReview | null
  detailId: string | null
  removeId: string | null
  linkRequest: LinkRequest | null
  runResult: RunResult | null
  problems: ProblemList | null
  setPlugins: (plugins: Array<UserPlugin>) => void
  setStatusText: (key: string, text: string) => void
  setCreating: (isCreating: boolean) => void
  setLinkOpen: (isLinkOpen: boolean) => void
  setReview: (review: PluginReview | null) => void
  openDetail: (detailId: string | null) => void
  openRemove: (removeId: string | null) => void
  // False while another link waits: a question the user is reading must not change.
  askForLink: (linkRequest: LinkRequest) => boolean
  closeLink: () => void
  showRun: (runResult: RunResult | null) => void
  showProblems: (problems: ProblemList | null) => void
}

export const useUserPlugins = create<UserPluginsStore>()((set, get) => ({
  plugins: null,
  statusTexts: {},
  isCreating: false,
  isLinkOpen: false,
  review: null,
  detailId: null,
  removeId: null,
  linkRequest: null,
  runResult: null,
  problems: null,
  setPlugins: (plugins) =>
    set((state) => {
      const live = new Set(plugins.filter((plugin) => plugin.enabled && plugin.health === 'ready').map(({ id }) => id))
      return {
        plugins,
        statusTexts: Object.fromEntries(
          Object.entries(state.statusTexts).filter(([key]) => live.has(key.slice(0, key.indexOf('/'))))
        )
      }
    }),
  setStatusText: (key, text) => set((state) => ({ statusTexts: { ...state.statusTexts, [key]: text } })),
  setCreating: (isCreating) => set({ isCreating }),
  setLinkOpen: (isLinkOpen) => set({ isLinkOpen }),
  setReview: (review) => set({ review }),
  openDetail: (detailId) => set({ detailId }),
  openRemove: (removeId) => set({ removeId }),
  askForLink: (linkRequest) => {
    if (get().linkRequest !== null) return false
    set({ linkRequest })
    return true
  },
  closeLink: () => set({ linkRequest: null }),
  showRun: (runResult) => set({ runResult }),
  showProblems: (problems) => set({ problems })
}))
