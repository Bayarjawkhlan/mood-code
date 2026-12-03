import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'

import { ipc } from './ipc'

const STATE_VERSION = 1

type PersistedState = {
  version: number
  settings: Partial<typeof DEFAULT_SETTINGS>
  workspace: Pick<
    ReturnType<typeof useWorkspace.getState>,
    'projects' | 'sessions' | 'activeProjectId' | 'sidebarView' | 'sessionFilter'
  >
}

const isPersistedState = (value: unknown): value is PersistedState =>
  typeof value === 'object' && value !== null && (value as { version?: unknown }).version === STATE_VERSION

const snapshot = (): PersistedState => {
  const { update: _update, ...settings } = useSettings.getState()
  const { projects, sessions, activeProjectId, sidebarView, sessionFilter } = useWorkspace.getState()
  return { version: STATE_VERSION, settings, workspace: { projects, sessions, activeProjectId, sidebarView, sessionFilter } }
}

export const hydrate = async () => {
  try {
    const stored = await ipc.loadState()
    if (isPersistedState(stored)) {
      useSettings.setState({ ...DEFAULT_SETTINGS, ...stored.settings })
      useWorkspace.setState(stored.workspace)
    }
  } catch (error) {
    console.error('Could not load saved state', error)
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      ipc.saveState(snapshot()).catch((error: unknown) => console.error('Could not save state', error))
    }, 400)
  }
  useSettings.subscribe(save)
  useWorkspace.subscribe((state, previous) => {
    if (state.runningRuns !== previous.runningRuns && state.sessions === previous.sessions) return
    if (state.search !== previous.search && state.sessions === previous.sessions) return
    save()
  })
}
