import { msg } from '@lingui/core/macro'
import type { AgentKind } from '@/lib/ipc'

export const SETUP_PATH = '/setup'

// What an IDE window asks the main window to open; `PAGES` has no entry for it, because it is no tab.
export const SETUP_PAGE = 'setup'

export const SETUP_STEPS = [
  { id: 'look', title: msg`Look` },
  { id: 'agents', title: msg`Agents` },
  { id: 'project', title: msg`First project and languages` },
  { id: 'extras', title: msg`Extras` }
] as const

// Shown before the others also when they are not installed.
export const FIRST_AGENTS: ReadonlyArray<AgentKind> = ['claude', 'codex']

// Offered while there is no project to take the languages from.
export const COMMON_LANGUAGES: ReadonlyArray<string> = ['typescript', 'html-css', 'python', 'rust', 'go']

export const FOLDER_LIMIT_MS = 5000
