import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettingsPage } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { leaveFullPage } from '@/features/shell/utils'
import { commandTabKey, openCommandTab } from '@/features/terminal/utils'
import { threadChoice } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import type { CliUpdate, ProviderInstance } from '@/lib/ipc'
import { CLI_UPDATE_DAILY_MAX_AGE_S, CLI_UPDATE_START_MAX_AGE_S, CLI_UPDATE_TICK_MS } from './constants'
import { useProviders } from './store'
import { runWhenIdle, runningOnBinary, updateFamily } from './update-rules'
import { errorMessage } from './utils'

export const checkCliUpdates = async (ids: Array<string> | null, maxAgeSecs: number) => {
  try {
    const isChanged = await ipc.cliUpdatesCheck(ids, maxAgeSecs)
    if (isChanged) await useProviders.getState().detect(ids ?? undefined, { quiet: true })
  } catch (error) {
    console.error('Could not check for agent CLI updates', error)
  }
}

export const watchCliUpdates = () => {
  void checkCliUpdates(null, CLI_UPDATE_START_MAX_AGE_S)
  const timer = window.setInterval(() => void checkCliUpdates(null, CLI_UPDATE_DAILY_MAX_AGE_S), CLI_UPDATE_TICK_MS)
  return () => window.clearInterval(timer)
}

const sameBinaryIds = (binary: string) =>
  Object.values(useProviders.getState().statuses)
    .filter((status) => status.binary === binary)
    .map((status) => status.id)

const runningThreadsFor = (binary: string) => {
  const { statuses } = useProviders.getState()
  return runningOnBinary(useWorkspace.getState().threads, (thread) => threadChoice(thread).instanceId, statuses, binary)
}

export const skipCliUpdate = async (instance: ProviderInstance, version: string | null) => {
  try {
    await ipc.cliUpdateSkip(instance.kind, version)
    const { instances, detect } = useProviders.getState()
    const family = updateFamily(instance.kind)
    const ids = instances.filter((item) => updateFamily(item.kind) === family).map((item) => item.id)
    await detect(ids, { quiet: true })
  } catch (error) {
    toast.error(t`Could not save the skipped version`, { description: errorMessage(error) })
  }
}

const reportUpdate = async (instance: ProviderInstance, binary: string) => {
  const statuses = await useProviders.getState().detect(sameBinaryIds(binary))
  const status = statuses.find((item) => item.id === instance.id)
  const { displayName } = instance
  const version = status?.version ?? ''
  const action = { label: t`Open Providers`, onClick: () => useSettingsPage.getState().open('accounts') }
  if (status?.update) toast.error(t`${displayName} is still on version ${version}`, { action })
  else toast.success(t`${displayName} is now on version ${version}`, { action })
}

// The version is read again once the shell is back at its prompt; the exit code says nothing reliable.
export const runCliUpdate = (instance: ProviderInstance, update: CliUpdate, binary: string) => {
  const { displayName } = instance
  let hasRun = false
  let isReported = false
  openCommandTab(t`Update · ${displayName}`, null, commandTabKey(), `${update.command}\r`, (activity) => {
    if (activity === 'running') hasRun = true
    if (isReported || !((activity === 'idle' && hasRun) || activity === 'exited')) return
    isReported = true
    void reportUpdate(instance, binary).catch((error: unknown) => console.error('Could not check the update', error))
  })
  useLayout.getState().setTerminalOpen(true)
  leaveFullPage()
}

const setWaiting = (binary: string, isWaiting: boolean) =>
  useProviders.setState(({ waitingUpdates }) => ({
    waitingUpdates: isWaiting ? [...waitingUpdates, binary] : waitingUpdates.filter((item) => item !== binary)
  }))

export const runCliUpdateWhenIdle = (instance: ProviderInstance, update: CliUpdate, binary: string) => {
  const outcome = runWhenIdle({
    isArmed: () => useProviders.getState().waitingUpdates.includes(binary),
    setArmed: (isArmed) => setWaiting(binary, isArmed),
    isBusy: () => runningThreadsFor(binary).length > 0,
    subscribe: (listener) => useWorkspace.subscribe(listener),
    run: () => runCliUpdate(instance, update, binary)
  })
  const { displayName } = instance
  if (outcome === 'armed') toast(t`${displayName} updates when its running threads finish`)
}
