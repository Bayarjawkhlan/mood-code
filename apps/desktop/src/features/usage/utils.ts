import { msg } from '@lingui/core/macro'
import { useSettingsDialog } from '@/features/settings/store'
import { registerCommands } from '@/features/shortcuts/store'
import { ipc } from '@/lib/ipc'
import type { AgentKind, UsageRange } from '@/lib/ipc'
import { useUsageDashboard } from './store'

let latestRequest = 0

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// `refresh` re-reads new or changed log files; a range or filter change only regroups the last scan.
export const loadDashboard = async (refresh: boolean) => {
  const { range, provider, load, setLoad, setRefreshing } = useUsageDashboard.getState()
  const request = ++latestRequest
  if (load.type === 'ready') setRefreshing(true)
  else setLoad({ type: 'loading' })
  try {
    const dashboard = await ipc.usageDashboard(range, provider, refresh)
    if (request === latestRequest) setLoad({ type: 'ready', dashboard })
  } catch (error) {
    if (request === latestRequest) setLoad({ type: 'error', message: errorText(error) })
  } finally {
    if (request === latestRequest) setRefreshing(false)
  }
}

export const openUsageDashboard = () => {
  useSettingsDialog.getState().close()
  useUsageDashboard.getState().setOpen(true)
  void loadDashboard(true)
}

export const closeUsageDashboard = () => useUsageDashboard.getState().setOpen(false)

export const changeRange = (range: UsageRange) => {
  useUsageDashboard.getState().setRange(range)
  void loadDashboard(false)
}

export const changeProvider = (provider: AgentKind | null) => {
  useUsageDashboard.getState().setProvider(provider)
  void loadDashboard(false)
}

registerCommands([
  {
    id: 'usage.openDashboard',
    title: msg`Open usage dashboard`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: openUsageDashboard
  }
])
