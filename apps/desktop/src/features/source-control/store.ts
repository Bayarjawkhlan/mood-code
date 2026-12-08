import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { create } from 'zustand'
import { useSettingsDialog } from '@/features/settings/store'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { GitTool, ScmProvider, ScmProviderStatus } from '@/lib/ipc'
import { DEFAULT_SCM_PROVIDERS, GIT_MISSING_TEXT, SCM_PROVIDERS } from './constants'
import type { InstallTarget } from './types'

type SourceControlStore = {
  git: GitTool | null
  providers: Partial<Record<ScmProvider, ScmProviderStatus>>
  // The terminal tab running each install, while Mood Code waits for the tool to appear.
  installing: Partial<Record<InstallTarget, string>>
  loadGit: (options?: { force?: boolean }) => Promise<GitTool>
  setProvider: (status: ScmProviderStatus) => void
  setInstalling: (target: InstallTarget, tabId: string | null) => void
}

const BROKEN_PROBE: GitTool = { type: 'missing', reason: 'broken', detail: null, homebrew: false }

let gitProbe: Promise<GitTool> | null = null
let isMissingToldOnce = false

const tellMissing = (git: GitTool) => {
  if (git.type !== 'missing' || isMissingToldOnce) return
  isMissingToldOnce = true
  toast.error(translate(GIT_MISSING_TEXT[git.reason].title), {
    description: t`Mood Code’s git features are off until it works.`,
    action: { label: t`Set up`, onClick: () => useSettingsDialog.getState().open('sourceControl') }
  })
}

export const useSourceControl = create<SourceControlStore>()((set, get) => ({
  git: null,
  providers: {},
  installing: {},
  loadGit: async (options) => {
    const known = get().git
    if (known && !options?.force) return known
    gitProbe ??= ipc
      .gitToolStatus(options?.force ?? false)
      .catch((error: unknown) => {
        console.error('Could not check git', error)
        return BROKEN_PROBE
      })
      .finally(() => {
        gitProbe = null
      })
    const git = await gitProbe
    set({ git })
    tellMissing(git)
    return git
  },
  setProvider: (status) => set((state) => ({ providers: { ...state.providers, [status.provider]: status } })),
  setInstalling: (target, tabId) =>
    set((state) => {
      const { [target]: _previous, ...rest } = state.installing
      return { installing: tabId === null ? rest : { ...rest, [target]: tabId } }
    })
}))

export const parseScmProviders = (raw: unknown): Array<ScmProvider> =>
  Array.isArray(raw) ? SCM_PROVIDERS.filter((provider) => raw.includes(provider)) : [...DEFAULT_SCM_PROVIDERS]
