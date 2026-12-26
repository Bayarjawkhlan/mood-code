import { msg, t } from '@lingui/core/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { leaveFullPage } from '@/features/shell/utils'
import { registerCommands } from '@/features/shortcuts/store'
import { commandTabKey, openCommandTab } from '@/features/terminal/utils'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { SimDevice, SimPlatform, SimulatorTools } from '@/lib/ipc'
import {
  DEVICE_HUB_HINT,
  IOS_RUNTIME_INSTALL,
  PLATFORMS,
  REFRESH_AFTER_MS,
  RUNNING_STATES,
  TRANSITION_POLL_MS,
  TRANSITION_STATES
} from './constants'
import { useSimulators } from './store'
import type { DeviceAction, DeviceKey, RuntimeGroup } from './types'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const deviceKey = (device: SimDevice): DeviceKey => `${device.platform}:${device.id}`

export const isRunning = (device: SimDevice) => RUNNING_STATES.includes(device.state)

export const isPlatformShown = (tools: SimulatorTools | null, platform: SimPlatform) =>
  platform === 'android' || tools?.ios.type !== 'unsupported'

const isReady = (tools: SimulatorTools | null, platform: SimPlatform) =>
  platform === 'ios' ? tools?.ios.type === 'ready' : tools?.android.type === 'ready'

export const canDriveDevices = (tools: SimulatorTools) => isReady(tools, 'ios') || isReady(tools, 'android')

const latestLoad: Record<SimPlatform, number> = { ios: 0, android: 0 }
let transitionTimer: number | null = null

// A cold-booting emulator stays Booting well past the refreshes after an action, so keep looking until it settles.
const pollWhileChanging = (devices: Array<SimDevice>) => {
  if (transitionTimer !== null || !devices.some((device) => TRANSITION_STATES.includes(device.state))) return
  transitionTimer = window.setTimeout(() => {
    transitionTimer = null
    void refreshDevices()
  }, TRANSITION_POLL_MS)
}

const loadDevices = async (platform: SimPlatform) => {
  const { tools, lists, setList } = useSimulators.getState()
  if (!isReady(tools, platform)) {
    setList(platform, { type: 'unavailable' })
    return
  }
  const load = ++latestLoad[platform]
  if (lists[platform].type !== 'ready') setList(platform, { type: 'loading' })
  try {
    const devices = await ipc.simulatorDevices(platform)
    if (load !== latestLoad[platform]) return
    setList(platform, { type: 'ready', devices })
    pollWhileChanging(devices)
  } catch (error) {
    if (load === latestLoad[platform]) setList(platform, { type: 'error', message: errorText(error) })
  }
}

const refreshDevices = () => Promise.all(PLATFORMS.map(loadDevices))

let loading: Promise<void> | null = null

export const loadSimulators = () => {
  loading ??= ipc
    .simulatorTools()
    .then((tools) => useSimulators.getState().setTools(tools))
    .catch((error: unknown) => console.error('Could not check the simulator tools', error))
    .then(refreshDevices)
    .then(() => undefined)
    .finally(() => {
      loading = null
    })
  return loading
}

let refreshTimers: Array<number> = []

const refreshSoon = () => {
  for (const timer of refreshTimers) window.clearTimeout(timer)
  void refreshDevices()
  refreshTimers = REFRESH_AFTER_MS.map((delay) => window.setTimeout(() => void refreshDevices(), delay))
}

export const isBusy = (device: SimDevice) => useSimulators.getState().busy[deviceKey(device)] !== undefined

const withBusy = async <T>(device: SimDevice, action: DeviceAction, run: () => Promise<T>) => {
  const key = deviceKey(device)
  useSimulators.getState().setBusy(key, action)
  try {
    return await run()
  } finally {
    useSimulators.getState().setBusy(key, null)
    refreshSoon()
  }
}

export const bootDevice = (device: SimDevice) =>
  withBusy(device, 'opening', () => {
    const coldBoot = device.platform === 'android' && useSettings.getState().simulatorColdBoot
    return ipc.simulatorOpen(device.platform, device.id, coldBoot)
  })

export const openDevice = async (device: SimDevice) => {
  if (isBusy(device)) return
  const { name } = device
  const toastId = toast.loading(t`Opening ${name}…`)
  try {
    const outcome = await bootDevice(device)
    switch (outcome) {
      case 'alreadyRunning':
        toast(t`${name} is already running`, { id: toastId, description: t`Its emulator window is open.` })
        break
      case 'openedInDeviceHub':
        toast.success(t`${name} is booted`, { id: toastId, description: translate(DEVICE_HUB_HINT) })
        break
      case 'opened':
        toast.success(t`${name} is open`, {
          id: toastId,
          description:
            device.platform === 'ios'
              ? t`In Simulator. Booting can take a moment.`
              : t`In its emulator window. Booting can take a moment.`
        })
    }
  } catch (error) {
    toast.error(t`Could not open ${name}`, { id: toastId, description: errorText(error) })
  }
}

export const stopDevice = (device: SimDevice) =>
  withBusy(device, 'shuttingDown', () => ipc.simulatorShutdown(device.platform, device.id))

export const shutDownDevice = async (device: SimDevice) => {
  if (isBusy(device)) return
  const { name } = device
  try {
    await stopDevice(device)
  } catch (error) {
    toast.error(t`Could not shut down ${name}`, { description: errorText(error) })
  }
}

export const eraseDevice = async (device: SimDevice) => {
  if (isBusy(device)) return
  const { name } = device
  try {
    await withBusy(device, 'erasing', () => ipc.simulatorErase(device.id))
    toast.success(t`${name} is erased`)
  } catch (error) {
    toast.error(t`Could not erase ${name}`, { description: errorText(error) })
  }
}

export const groupDevices = (devices: Array<SimDevice>, platform: SimPlatform): Array<RuntimeGroup> => {
  const running = devices.filter(isRunning)
  const rest = devices.filter((device) => !isRunning(device))
  const groups: Array<RuntimeGroup> = []
  if (platform === 'android') {
    if (rest.length > 0) groups.push({ key: 'all', title: null, devices: rest, isOpen: true, isRunning: false })
  } else {
    const families = new Set<string>()
    for (const device of rest) {
      const { runtime } = device
      const key = runtime ?? 'other'
      const group = groups.find((item) => item.key === key)
      if (group) {
        group.devices.push(device)
        continue
      }
      const family = key.split(' ')[0] ?? key
      groups.push({
        key,
        title: runtime ?? msg`Other`,
        devices: [device],
        isOpen: !families.has(family),
        isRunning: false
      })
      families.add(family)
    }
  }
  return running.length > 0
    ? [{ key: 'running', title: msg`Running`, devices: running, isOpen: true, isRunning: true }, ...groups]
    : groups
}

const runInTerminal = (title: string, command: string) => {
  let sawRunning = false
  openCommandTab(title, null, commandTabKey(), `${command}\r`, (activity) => {
    if (activity === 'running') sawRunning = true
    if (activity === 'exited' || (activity === 'idle' && sawRunning)) void loadSimulators()
  })
  useLayout.getState().setTerminalOpen(true)
  leaveFullPage()
  useSimulators.getState().setPickerOpen(false)
}

export const installAndroidStudio = (command: string) => runInTerminal(t`Install Android Studio`, command)

export const installIosRuntime = () => runInTerminal(t`Get iOS runtime`, IOS_RUNTIME_INSTALL)

export const openLink = (url: string) =>
  openUrl(url).catch((error: unknown) => toast.error(t`Could not open the page`, { description: errorText(error) }))

export const openSimulatorPicker = () => {
  useSimulators.getState().setPickerOpen(true)
  void loadSimulators()
}

export const openSimulatorSettings = () => {
  useSimulators.getState().setPickerOpen(false)
  useSettingsPage.getState().open('simulators')
}

registerCommands([
  {
    id: 'simulators.open',
    title: msg`Open simulator…`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: openSimulatorPicker
  }
])
