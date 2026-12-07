import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'

import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { registerCommands } from '@/features/shortcuts/store'
import { commandTabKey, openCommandTab } from '@/features/terminal/utils'
import { ipc, type SimDevice, type SimPlatform, type SimulatorTools } from '@/lib/ipc'

import {
  DEVICE_HUB_HINT,
  IOS_RUNTIME_INSTALL,
  PLATFORM_INFO,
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

export const loadDevices = async (platform: SimPlatform) => {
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

const withBusy = async (device: SimDevice, action: DeviceAction, run: () => Promise<void>) => {
  const key = deviceKey(device)
  const { busy, setBusy } = useSimulators.getState()
  if (busy[key]) return
  setBusy(key, action)
  try {
    await run()
  } finally {
    useSimulators.getState().setBusy(key, null)
    refreshSoon()
  }
}

export const openDevice = (device: SimDevice) =>
  withBusy(device, 'opening', async () => {
    const toastId = toast.loading(`Opening ${device.name}…`)
    try {
      const coldBoot = device.platform === 'android' && useSettings.getState().simulatorColdBoot
      const outcome = await ipc.simulatorOpen(device.platform, device.id, coldBoot)
      switch (outcome) {
        case 'alreadyRunning':
          toast(`${device.name} is already running`, { id: toastId, description: 'Its emulator window is open.' })
          break
        case 'openedInDeviceHub':
          toast.success(`${device.name} is booted`, { id: toastId, description: DEVICE_HUB_HINT })
          break
        case 'opened':
          toast.success(`${device.name} is open`, {
            id: toastId,
            description: `In ${PLATFORM_INFO[device.platform].window}. Booting can take a moment.`
          })
      }
    } catch (error) {
      toast.error(`Could not open ${device.name}`, { id: toastId, description: errorText(error) })
    }
  })

export const shutDownDevice = (device: SimDevice) =>
  withBusy(device, 'shuttingDown', async () => {
    try {
      await ipc.simulatorShutdown(device.platform, device.id)
    } catch (error) {
      toast.error(`Could not shut down ${device.name}`, { description: errorText(error) })
    }
  })

export const eraseDevice = (device: SimDevice) =>
  withBusy(device, 'erasing', async () => {
    try {
      await ipc.simulatorErase(device.id)
      toast.success(`${device.name} is erased`)
    } catch (error) {
      toast.error(`Could not erase ${device.name}`, { description: errorText(error) })
    }
  })

export const groupDevices = (devices: Array<SimDevice>, platform: SimPlatform): Array<RuntimeGroup> => {
  const running = devices.filter(isRunning)
  const rest = devices.filter((device) => !isRunning(device))
  const groups: Array<RuntimeGroup> = []
  if (platform === 'android') {
    if (rest.length > 0) groups.push({ title: null, devices: rest, isOpen: true })
  } else {
    const families = new Set<string>()
    for (const device of rest) {
      const title = device.runtime ?? 'Other'
      const group = groups.find((item) => item.title === title)
      if (group) {
        group.devices.push(device)
        continue
      }
      const family = title.split(' ')[0] ?? title
      groups.push({ title, devices: [device], isOpen: !families.has(family) })
      families.add(family)
    }
  }
  return running.length > 0 ? [{ title: 'Running', devices: running, isOpen: true }, ...groups] : groups
}

const runInTerminal = (title: string, command: string) => {
  let sawRunning = false
  openCommandTab(title, null, commandTabKey(), `${command}\r`, (activity) => {
    if (activity === 'running') sawRunning = true
    if (activity === 'exited' || (activity === 'idle' && sawRunning)) void loadSimulators()
  })
  useLayout.getState().setTerminalOpen(true)
  useSettingsDialog.getState().close()
  useSimulators.getState().setPickerOpen(false)
}

export const installAndroidStudio = (command: string) => runInTerminal('Install Android Studio', command)

export const installIosRuntime = () => runInTerminal('Get iOS runtime', IOS_RUNTIME_INSTALL)

export const openLink = (url: string) =>
  openUrl(url).catch((error: unknown) => toast.error('Could not open the page', { description: errorText(error) }))

export const openSimulatorPicker = () => {
  useSimulators.getState().setPickerOpen(true)
  void loadSimulators()
}

export const openSimulatorSettings = () => {
  useSimulators.getState().setPickerOpen(false)
  useSettingsDialog.getState().open('simulators')
}

registerCommands([
  {
    id: 'simulators.open',
    title: 'Open simulator…',
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: openSimulatorPicker
  }
])
