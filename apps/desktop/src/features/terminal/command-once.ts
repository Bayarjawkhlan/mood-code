import { useTerminals } from './store'
import type { PaneActivity } from './types'

const running = new Map<string, string>()

type Open = (onActivity: (activity: PaneActivity) => void) => string

// Shows the tab a command already runs in instead of running it a second time. A shell without Mood Code's integration
// never says that the command ended, so there its tab counts until it is closed.
export const openCommandOnce = (key: string, open: Open): string => {
  const shown = running.get(key)
  const { tabs, revealTab } = useTerminals.getState()
  if (shown !== undefined && tabs.some((tab) => tab.id === shown)) {
    revealTab(shown)
    return shown
  }
  let hasRun = false
  const tabId = open((activity) => {
    if (activity === 'running') hasRun = true
    else if ((activity === 'exited' || hasRun) && running.get(key) === tabId) running.delete(key)
  })
  running.set(key, tabId)
  return tabId
}
