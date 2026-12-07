import { openUrl } from '@tauri-apps/plugin-opener'

import { dictateAt, submitComposerAt } from '@/features/composer/utils'
import { useEditor } from '@/features/editor/store'
import { stopTurn } from '@/features/sessions/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { sessionsByBucket, startDraft } from '@/features/sidebar/utils'
import { useSplits } from '@/features/splits/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import { pickProjectFolder } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'

import { ISSUES_URL, SESSION_JUMP_COUNT } from './constants'
import { registerCommands, useShortcuts } from './store'
import type { Command } from './types'
import { keys } from './utils'

const SESSION_SELECTOR = '[data-shortcut-context="session"]'

const sessionRoot = (target: Element | null) =>
  target?.closest(SESSION_SELECTOR) ??
  document.querySelector(`${SESSION_SELECTOR}[data-focused]`) ??
  document.querySelector(SESSION_SELECTOR)

const jumpToSession = (position: number): Command => ({
  id: `session.jump${position}`,
  title: `Go to session ${position}`,
  category: 'Session',
  defaultKeys: keys(`Meta+Digit${position}`),
  when: 'always',
  unless: 'palette',
  run: ({ navigate }) => {
    const { sessions, projectFilter, search } = useWorkspace.getState()
    const session = sessionsByBucket(sessions, projectFilter, search, Date.now()).active[position - 1]
    if (session) void navigate({ to: '/sessions/$sessionId', params: { sessionId: session.id } })
  }
})

registerCommands([
  {
    id: 'general.commandPalette',
    title: 'Show all commands',
    category: 'General',
    defaultKeys: keys('Shift+Meta+KeyP'),
    when: 'always',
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
    when: 'always',
    run: () => useSettingsDialog.getState().open()
  },
  {
    id: 'general.addProject',
    title: 'Add project',
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: ({ navigate }) =>
      void pickProjectFolder().then((project) => {
        if (project) startDraft(project.id, navigate)
      })
  },
  {
    id: 'general.closeWindow',
    title: 'Close window',
    category: 'General',
    defaultKeys: keys('Shift+Meta+KeyW'),
    when: 'always',
    run: () => void ipc.windowClose().catch((error: unknown) => console.error('Could not close the window', error))
  },
  {
    id: 'general.keyboardShortcuts',
    title: 'Show keyboard shortcuts',
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => useSettingsDialog.getState().open('keybindings')
  },
  {
    id: 'general.reportIssue',
    title: 'Report an issue',
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => void openUrl(ISSUES_URL).catch((error: unknown) => console.error('Could not open the browser', error))
  },
  {
    id: 'view.toggleRightSidebar',
    title: 'Toggle right sidebar',
    category: 'View',
    defaultKeys: keys('Meta+KeyB'),
    when: 'always',
    run: () => {
      const layout = useLayout.getState()
      if (layout.rightSidebarOpen) layout.toggleRightSidebar()
      else layout.showRightSidebar('files')
    }
  },
  {
    id: 'view.toggleSidebar',
    title: 'Toggle left sidebar',
    category: 'View',
    defaultKeys: keys('Alt+Meta+KeyB'),
    when: 'always',
    run: () => useLayout.getState().toggleSidebar()
  },
  {
    id: 'view.toggleTerminal',
    title: 'Toggle bottom panel',
    category: 'View',
    defaultKeys: keys('Meta+KeyJ'),
    when: 'always',
    run: () => useLayout.getState().toggleTerminal()
  },
  {
    id: 'view.files',
    title: 'Show files',
    category: 'View',
    defaultKeys: keys('Shift+Meta+KeyE'),
    when: 'always',
    run: () => useLayout.getState().showRightSidebar('files')
  },
  {
    id: 'view.sourceControl',
    title: 'Show Git tab',
    category: 'View',
    defaultKeys: keys('Ctrl+Shift+KeyG'),
    when: 'always',
    run: () => useLayout.getState().showRightSidebar('git')
  },
  {
    id: 'view.scripts',
    title: 'Show scripts',
    category: 'View',
    defaultKeys: null,
    when: 'always',
    run: () => useLayout.getState().showRightSidebar('scripts')
  },
  {
    id: 'view.back',
    title: 'Go back',
    category: 'View',
    defaultKeys: keys('Ctrl+Minus'),
    when: 'always',
    run: () => window.history.back()
  },
  {
    id: 'view.forward',
    title: 'Go forward',
    category: 'View',
    defaultKeys: keys('Ctrl+Shift+Minus'),
    when: 'always',
    run: () => window.history.forward()
  },
  {
    id: 'view.zoomIn',
    title: 'Zoom in',
    category: 'View',
    defaultKeys: keys('Meta+Equal'),
    when: 'always',
    run: () => useLayout.getState().zoomBy(1)
  },
  {
    // ⌘+ is typed with Shift on most layouts, so it gets its own binding next to ⌘=.
    id: 'view.zoomInWithShift',
    title: 'Zoom in (⌘+)',
    category: 'View',
    defaultKeys: keys('Shift+Meta+Equal'),
    when: 'always',
    run: () => useLayout.getState().zoomBy(1)
  },
  {
    id: 'view.zoomOut',
    title: 'Zoom out',
    category: 'View',
    defaultKeys: keys('Meta+Minus'),
    when: 'always',
    run: () => useLayout.getState().zoomBy(-1)
  },
  {
    id: 'view.resetZoom',
    title: 'Reset zoom',
    category: 'View',
    defaultKeys: keys('Meta+Digit0'),
    when: 'always',
    run: () => useLayout.getState().resetZoom()
  },
  {
    id: 'session.new',
    title: 'New session',
    category: 'Session',
    defaultKeys: keys('Meta+KeyN'),
    when: 'always',
    unless: 'terminal',
    run: () => useWorkspace.getState().setPaletteOpen(true)
  },
  {
    id: 'session.newWithoutProject',
    title: 'New session without a project',
    category: 'Session',
    defaultKeys: keys('Shift+Meta+KeyN'),
    when: 'always',
    run: ({ navigate }) => {
      const workspace = useWorkspace.getState()
      workspace.setDraftProject(NO_PROJECT)
      workspace.setDraftOpen(true)
      workspace.setPaletteOpen(false)
      void navigate({ to: '/' })
    }
  },
  ...Array.from({ length: SESSION_JUMP_COUNT }, (_, index) => jumpToSession(index + 1)),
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
    when: 'session',
    run: () => {
      const sessionId = useWorkspace.getState().viewingSessionId
      if (sessionId) stopTurn(sessionId)
    }
  },
  {
    id: 'session.closeSplit',
    title: 'Close split',
    category: 'Session',
    defaultKeys: keys('Meta+KeyW'),
    when: 'session',
    run: () => {
      const { splits, focused, close } = useSplits.getState()
      if (splits[focused]) close(focused)
    }
  },
  {
    id: 'session.modelPicker',
    title: 'Choose model',
    category: 'Session',
    defaultKeys: keys('Shift+Meta+KeyM'),
    when: 'session',
    run: ({ target }) => sessionRoot(target)?.querySelector<HTMLElement>('[data-model-picker]')?.click()
  },
  {
    id: 'session.dictate',
    title: 'Start or stop dictation',
    category: 'Session',
    defaultKeys: keys('Shift+Meta+KeyD'),
    when: 'composer',
    run: ({ target }) => dictateAt(target)
  }
])
