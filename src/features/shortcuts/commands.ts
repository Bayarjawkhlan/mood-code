import { submitComposerAt } from '@/features/composer/utils'
import { useEditor } from '@/features/editor/store'
import { stopTurn } from '@/features/sessions/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'

import { registerCommands, useShortcuts } from './store'
import { keys } from './utils'

registerCommands([
  {
    id: 'general.commandPalette',
    title: 'Show all commands',
    category: 'General',
    defaultKeys: keys('Shift+Meta+KeyP'),
    run: () => {
      useEditor.getState().setQuickOpen(false)
      const { paletteOpen, setPaletteOpen } = useShortcuts.getState()
      setPaletteOpen(!paletteOpen)
    }
  },
  {
    id: 'general.settings',
    title: 'Open settings',
    category: 'General',
    defaultKeys: keys('Meta+Comma'),
    run: () => useSettingsDialog.getState().open()
  },
  {
    id: 'view.toggleSidebar',
    title: 'Toggle left sidebar',
    category: 'View',
    defaultKeys: keys('Alt+Meta+KeyB'),
    run: () => useLayout.getState().toggleSidebar()
  },
  {
    id: 'view.toggleRightSidebar',
    title: 'Toggle right sidebar',
    category: 'View',
    defaultKeys: keys('Meta+KeyB'),
    run: () => {
      const layout = useLayout.getState()
      if (layout.rightSidebarOpen) layout.toggleRightSidebar()
      else layout.showRightSidebar('files')
    }
  },
  {
    id: 'view.toggleTerminal',
    title: 'Toggle bottom panel',
    category: 'View',
    defaultKeys: keys('Meta+KeyJ'),
    run: () => useLayout.getState().toggleTerminal()
  },
  {
    id: 'view.files',
    title: 'Show files',
    category: 'View',
    defaultKeys: keys('Shift+Meta+KeyE'),
    run: () => useLayout.getState().showRightSidebar('files')
  },
  {
    id: 'view.sourceControl',
    title: 'Show source control',
    category: 'View',
    defaultKeys: keys('Shift+Meta+KeyG'),
    run: () => useLayout.getState().showRightSidebar('git')
  },
  {
    id: 'view.zoomIn',
    title: 'Zoom in',
    category: 'View',
    defaultKeys: keys('Meta+Equal'),
    run: () => useLayout.getState().zoomBy(1)
  },
  {
    // ⌘+ is typed with Shift on most layouts, so it gets its own binding next to ⌘=.
    id: 'view.zoomInWithShift',
    title: 'Zoom in (⌘+)',
    category: 'View',
    defaultKeys: keys('Shift+Meta+Equal'),
    run: () => useLayout.getState().zoomBy(1)
  },
  {
    id: 'view.zoomOut',
    title: 'Zoom out',
    category: 'View',
    defaultKeys: keys('Meta+Minus'),
    run: () => useLayout.getState().zoomBy(-1)
  },
  {
    id: 'view.resetZoom',
    title: 'Reset zoom',
    category: 'View',
    defaultKeys: keys('Meta+Digit0'),
    run: () => useLayout.getState().resetZoom()
  },
  {
    id: 'session.new',
    title: 'New session',
    category: 'Session',
    defaultKeys: keys('Meta+KeyN'),
    run: () => useWorkspace.getState().setPaletteOpen(true)
  },
  {
    id: 'session.newWithoutProject',
    title: 'New session without a project',
    category: 'Session',
    defaultKeys: keys('Alt+Meta+KeyN'),
    run: ({ navigate }) => {
      const workspace = useWorkspace.getState()
      workspace.setDraftProject(NO_PROJECT)
      workspace.setDraftOpen(true)
      workspace.setPaletteOpen(false)
      void navigate({ to: '/' })
    }
  },
  {
    id: 'session.send',
    title: 'Send message',
    category: 'Session',
    defaultKeys: keys('Meta+Enter'),
    when: 'composer',
    run: ({ target }) => submitComposerAt(target)
  },
  {
    id: 'session.stop',
    title: 'Stop the current turn',
    category: 'Session',
    defaultKeys: keys('Meta+Period'),
    run: () => {
      const sessionId = useWorkspace.getState().viewingSessionId
      if (sessionId) stopTurn(sessionId)
    }
  }
])
