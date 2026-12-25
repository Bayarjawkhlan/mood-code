import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { offProjectIds, withOffProjects } from '@/features/code-suggestions/utils'
import { revealInFile } from '@/features/editor/buffers'
import { parseSession } from '@/features/editor/session'
import { useEditor } from '@/features/editor/store'
import { openDocuments } from '@/features/editor/tabs'
import { baseName } from '@/features/files/paths'
import { revealInTree } from '@/features/files/utils'
import { sameValue } from '@/features/settings/changed'
import { SETTINGS_SECTIONS } from '@/features/settings/constants'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { useShortcuts } from '@/features/shortcuts/store'
import { applySharedSettings } from '@/features/themes/scheme'
import { useWorkspace } from '@/features/workspace/store'
import type { LocationKey } from '@/features/workspace/types'
import { expectInUse } from '@/features/worktrees/in-use'
import { ipc } from '@/lib/ipc'
import { isAbsolutePath } from '@/lib/parse'
import { ideWindowKey, isIdeWindow } from '@/lib/window'

const openIdeWindowFor = (key: LocationKey) => {
  const project = useWorkspace.getState().projects.find((item) => item.id === key)
  if (project?.environmentId !== undefined) {
    toast.error(t`Not available on remote environments yet`)
    return
  }
  const name = project?.name ?? baseName(key)
  ipc.ideWindowOpen(key, t`${name} — IDE`).catch((error: unknown) => {
    const reason = String(error)
    toast.error(t`Could not open the IDE window`, { description: reason })
  })
}

export const openIdeWindow = () => {
  const key = useWorkspace.getState().activeProjectKey
  if (key === null) toast(t`Open a project to use the IDE window`)
  else openIdeWindowFor(key)
}

// Windows that were open when the app ended, by quitting, updating or crashing; one the user closed stays closed.
export const reopenIdeWindows = async () => {
  if (isIdeWindow) return
  const sessions = await ipc.editorOtherSessions().catch((error: unknown) => {
    console.error('Could not read the IDE windows', error)
    return []
  })
  const { projects } = useWorkspace.getState()
  for (const { key, isOpen, groups } of sessions.map(parseSession)) {
    if (isOpen && key !== null && (isAbsolutePath(key) || projects.some((project) => project.id === key))) {
      const tabs = openDocuments(groups)
      expectInUse(
        key,
        tabs.map((tab) => tab.path)
      )
      openIdeWindowFor(key)
    }
  }
}

export const moveIdeSidebar = () => {
  if (ideWindowKey === null) {
    toast(t`Open an IDE window to move its sidebar`)
    return
  }
  const side = useLayout.getState().ideSidebarSide ?? useSettings.getState().ideSidebarSide
  useLayout.setState({ ideSidebarSide: side === 'left' ? 'right' : 'left' })
}

// The IDE window shows only its own project, whatever thread the saved state last focused.
export const startIdeWindow = () => {
  if (ideWindowKey === null) return
  useWorkspace.setState({ activeProjectKey: ideWindowKey })
  useLayout.setState({ rightSidebarOpen: true })
}

const settingsSnapshot = () => {
  const { update: _update, ...settings } = useSettings.getState()
  return settings
}

// Settings and keybindings changed in any window apply in every window; the main window then saves them.
export const syncAcrossWindows = () => {
  const source = ipc.windowLabel()
  let isApplying = false
  const send = () => {
    if (isApplying) return
    const payload = {
      source,
      settings: settingsSnapshot(),
      overrides: useShortcuts.getState().overrides,
      ...(!isIdeWindow && { suggestionsOff: offProjectIds(useWorkspace.getState().projects) })
    }
    ipc.stateSyncSend(payload).catch((error: unknown) => console.error('Could not share the settings', error))
  }
  const stopSettings = useSettings.subscribe(send)
  const stopShortcuts = useShortcuts.subscribe((state, previous) => {
    if (state.overrides !== previous.overrides) send()
  })
  const stopProjects = useWorkspace.subscribe((state, previous) => {
    if (isIdeWindow || state.projects === previous.projects) return
    if (!sameValue(offProjectIds(state.projects), offProjectIds(previous.projects))) send()
  })
  const stopListening = ipc.onStateSync((payload) => {
    if (payload.source === source) return
    isApplying = true
    try {
      applySharedSettings(payload.settings)
      useShortcuts.setState({ overrides: payload.overrides })
      const { suggestionsOff } = payload
      if (suggestionsOff)
        useWorkspace.setState(({ projects }) => ({ projects: withOffProjects(projects, suggestionsOff) }))
    } finally {
      isApplying = false
    }
    // The main window corrects a theme from an older copy, and the window that sent it has to hear that.
    const { theme, themeFollowsSystem } = useSettings.getState()
    if (theme !== payload.settings.theme || themeFollowsSystem !== payload.settings.themeFollowsSystem) send()
  })
  return () => {
    stopSettings()
    stopShortcuts()
    stopProjects()
    void stopListening.then((stop) => stop())
  }
}

export const watchSettingsRequests = () => {
  const stop = ipc.onOpenSettings((section) => {
    useSettingsPage.getState().open(SETTINGS_SECTIONS.find((item) => item.id === section)?.id)
  })
  return () => void stop.then((unlisten) => unlisten())
}

export const watchRevealRequests = () => {
  const stop = ipc.onIdeReveal(({ path, line, column }) => {
    useLayout.getState().showRightSidebar('files')
    if (line === null) useEditor.getState().openFile(path)
    else revealInFile(path, { line, column: (column ?? 1) - 1, length: 0 })
    revealInTree(path)
  })
  return () => void stop.then((unlisten) => unlisten())
}
