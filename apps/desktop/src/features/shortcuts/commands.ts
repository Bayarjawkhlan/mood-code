import { msg } from '@lingui/core/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { dictateAt, submitComposerAt } from '@/features/composer/utils'
import { useEditor } from '@/features/editor/store'
import { moveIdeSidebar, openIdeWindow } from '@/features/ide-window/utils'
import { useRemote } from '@/features/remote/store'
import { SAVED_PROMPT_COMMANDS } from '@/features/saved-prompts/constants'
import { useSavedPrompts } from '@/features/saved-prompts/store'
import { useSchedules } from '@/features/schedules/store'
import { useSettingsDialog } from '@/features/settings/store'
import { PAGES } from '@/features/shell/constants'
import { useLayout } from '@/features/shell/store'
import { openPage } from '@/features/shell/utils'
import { startDraft, threadsByBucket } from '@/features/sidebar/utils'
import { useSkills } from '@/features/skills/store'
import { useSplits } from '@/features/splits/store'
import { openSplitPicker } from '@/features/splits/utils'
import { stopTurn } from '@/features/threads/utils'
import { openAboutAndCheck } from '@/features/updates/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import { pickProjectFolder, setThreadUnread } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import { ISSUES_URL, THREAD_JUMP_COUNT } from './constants'
import { registerCommands, useShortcuts } from './store'
import type { Command } from './types'
import { keys } from './utils'

const THREAD_SELECTOR = '[data-shortcut-context="thread"]'

const threadRoot = (target: Element | null) =>
  target?.closest(THREAD_SELECTOR) ??
  document.querySelector(`${THREAD_SELECTOR}[data-focused]`) ??
  document.querySelector(THREAD_SELECTOR)

const pageCommands = PAGES.map((page, index): Command => ({
  id: page.command,
  title: page.title,
  category: 'View',
  defaultKeys: keys(`Alt+Meta+Digit${index + 1}`),
  when: 'always',
  run: ({ navigate }) => openPage(page.id, navigate)
}))

const jumpToThread = (position: number): Command => ({
  id: `thread.jump${position}`,
  title: msg`Go to thread ${position}`,
  category: 'Thread',
  defaultKeys: keys(`Meta+Digit${position}`),
  when: 'always',
  unless: 'palette',
  run: ({ navigate }) => {
    const { threads, projectFilter, search } = useWorkspace.getState()
    const thread = threadsByBucket(threads, projectFilter, search, Date.now()).active[position - 1]
    if (thread) void navigate({ to: '/threads/$threadId', params: { threadId: thread.id } })
  }
})

registerCommands([
  {
    id: 'general.commandPalette',
    title: msg`Show all commands`,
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
    title: msg`Open settings`,
    category: 'General',
    defaultKeys: keys('Meta+Comma'),
    when: 'always',
    run: () => useSettingsDialog.getState().open()
  },
  {
    id: 'general.addProject',
    title: msg`Add project`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: ({ navigate }) =>
      void pickProjectFolder().then((project) => {
        if (project) startDraft(project.id, navigate)
      })
  },
  {
    id: 'schedules.new',
    title: msg`New schedule`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: ({ navigate }) => {
      openPage('schedules', navigate)
      useSchedules.getState().setCreateOpen(true)
    }
  },
  {
    id: 'skills.installFromLink',
    title: msg`Install skill from link`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: ({ navigate }) => {
      openPage('skills', navigate)
      useSkills.getState().setInstallOpen(true)
    }
  },
  {
    id: 'remote.phoneAccess',
    title: msg`Show phone access`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => useRemote.getState().setAccessMenuOpen(true)
  },
  {
    id: 'general.closeWindow',
    title: msg`Close window`,
    category: 'General',
    defaultKeys: keys('Shift+Meta+KeyW'),
    when: 'always',
    run: () => void ipc.windowClose().catch((error: unknown) => console.error('Could not close the window', error))
  },
  {
    id: 'general.keyboardShortcuts',
    title: msg`Show keyboard shortcuts`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => useSettingsDialog.getState().open('keybindings')
  },
  {
    id: 'general.checkForUpdates',
    title: msg`Check for updates`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: openAboutAndCheck
  },
  {
    id: 'general.reportIssue',
    title: msg`Report an issue`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => void openUrl(ISSUES_URL).catch((error: unknown) => console.error('Could not open the browser', error))
  },
  {
    id: 'view.toggleRightSidebar',
    title: msg`Toggle right sidebar`,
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
    title: msg`Toggle left sidebar`,
    category: 'View',
    defaultKeys: keys('Alt+Meta+KeyB'),
    when: 'always',
    run: () => useLayout.getState().toggleSidebar()
  },
  ...pageCommands,
  {
    id: 'view.openIdeWindow',
    title: msg`Open IDE window`,
    category: 'View',
    defaultKeys: keys('Ctrl+Meta+KeyE'),
    when: 'always',
    run: () => openIdeWindow()
  },
  {
    id: 'view.moveSidebar',
    title: msg`Move IDE sidebar to the other side`,
    category: 'View',
    defaultKeys: keys('Ctrl+Meta+KeyB'),
    when: 'always',
    run: () => moveIdeSidebar()
  },
  {
    id: 'view.toggleTerminal',
    title: msg`Toggle bottom panel`,
    category: 'View',
    defaultKeys: keys('Meta+KeyJ'),
    when: 'always',
    run: () => useLayout.getState().toggleTerminal()
  },
  {
    id: 'view.files',
    title: msg`Show files`,
    category: 'View',
    defaultKeys: keys('Shift+Meta+KeyE'),
    when: 'always',
    run: () => useLayout.getState().showRightSidebar('files')
  },
  {
    id: 'view.sourceControl',
    title: msg`Show Git tab`,
    category: 'View',
    defaultKeys: keys('Ctrl+Shift+KeyG'),
    when: 'always',
    run: () => useLayout.getState().showRightSidebar('git')
  },
  {
    id: 'view.scripts',
    title: msg`Show scripts`,
    category: 'View',
    defaultKeys: null,
    when: 'always',
    run: () => useLayout.getState().showRightSidebar('scripts')
  },
  {
    id: 'view.back',
    title: msg`Go back`,
    category: 'View',
    defaultKeys: keys('Ctrl+Minus'),
    when: 'always',
    run: () => window.history.back()
  },
  {
    id: 'view.forward',
    title: msg`Go forward`,
    category: 'View',
    defaultKeys: keys('Ctrl+Shift+Minus'),
    when: 'always',
    run: () => window.history.forward()
  },
  {
    id: 'view.zoomIn',
    title: msg`Zoom in`,
    category: 'View',
    defaultKeys: keys('Meta+Equal'),
    when: 'always',
    run: () => useLayout.getState().zoomBy(1)
  },
  {
    // ⌘+ is typed with Shift on most layouts, so it gets its own binding next to ⌘=.
    id: 'view.zoomInWithShift',
    title: msg`Zoom in (⌘+)`,
    category: 'View',
    defaultKeys: keys('Shift+Meta+Equal'),
    when: 'always',
    run: () => useLayout.getState().zoomBy(1)
  },
  {
    id: 'view.zoomOut',
    title: msg`Zoom out`,
    category: 'View',
    defaultKeys: keys('Meta+Minus'),
    when: 'always',
    run: () => useLayout.getState().zoomBy(-1)
  },
  {
    id: 'view.resetZoom',
    title: msg`Reset zoom`,
    category: 'View',
    defaultKeys: keys('Meta+Digit0'),
    when: 'always',
    run: () => useLayout.getState().resetZoom()
  },
  {
    id: 'thread.new',
    title: msg`New thread`,
    category: 'Thread',
    defaultKeys: keys('Meta+KeyN'),
    when: 'always',
    unless: 'terminal',
    run: () => useWorkspace.getState().setPaletteOpen(true)
  },
  {
    id: 'thread.newWithoutProject',
    title: msg`New thread without a project`,
    category: 'Thread',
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
  ...Array.from({ length: THREAD_JUMP_COUNT }, (_, index) => jumpToThread(index + 1)),
  {
    id: 'thread.send',
    title: msg`Send message`,
    category: 'Thread',
    defaultKeys: keys('Meta+Enter'),
    when: 'composer',
    run: ({ target }) => submitComposerAt(target)
  },
  {
    id: 'thread.stop',
    title: msg`Stop the current turn`,
    category: 'Thread',
    defaultKeys: keys('Meta+Period'),
    when: 'thread',
    run: () => {
      const threadId = useWorkspace.getState().viewingThreadId
      if (threadId) stopTurn(threadId)
    }
  },
  {
    id: 'thread.openInSplit',
    title: msg`Open thread in new split`,
    category: 'Thread',
    defaultKeys: null,
    when: 'always',
    run: openSplitPicker
  },
  {
    id: 'thread.closeSplit',
    title: msg`Close split`,
    category: 'Thread',
    defaultKeys: keys('Meta+KeyW'),
    when: 'thread',
    run: () => {
      const { splits, focused, close } = useSplits.getState()
      if (splits[focused]) close(focused)
    }
  },
  {
    id: 'thread.modelPicker',
    title: msg`Choose model`,
    category: 'Thread',
    defaultKeys: keys('Shift+Meta+KeyM'),
    when: 'thread',
    run: ({ target }) => threadRoot(target)?.querySelector<HTMLElement>('[data-model-picker]')?.click()
  },
  {
    id: 'thread.markUnread',
    title: msg`Mark as unread`,
    category: 'Thread',
    defaultKeys: null,
    when: 'always',
    run: () => {
      const threadId = useWorkspace.getState().viewingThreadId
      if (threadId) setThreadUnread(threadId, true)
    }
  },
  {
    id: 'thread.markRead',
    title: msg`Mark as read`,
    category: 'Thread',
    defaultKeys: null,
    when: 'always',
    run: () => {
      const threadId = useWorkspace.getState().viewingThreadId
      if (threadId) setThreadUnread(threadId, false)
    }
  },
  {
    id: 'thread.dictate',
    title: msg`Start or stop dictation`,
    category: 'Thread',
    defaultKeys: keys('Shift+Meta+KeyD'),
    when: 'composer',
    run: ({ target }) => dictateAt(target)
  },
  {
    id: SAVED_PROMPT_COMMANDS.prompt,
    title: msg`Run saved prompt…`,
    category: 'Thread',
    defaultKeys: null,
    when: 'always',
    run: () => useSavedPrompts.getState().openPicker('prompt')
  },
  {
    id: SAVED_PROMPT_COMMANDS.command,
    title: msg`Run saved command…`,
    category: 'Terminal',
    defaultKeys: null,
    when: 'always',
    run: () => useSavedPrompts.getState().openPicker('command')
  }
])
