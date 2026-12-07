import type { Label } from '@/lib/i18n'
import type { SimDevice, SimPlatform } from '@/lib/ipc'

export type DeviceKey = `${SimPlatform}:${string}`

// `unavailable`: the platform's tool is missing or the platform is not offered on this OS.
export type DeviceList =
  | { type: 'loading' }
  | { type: 'unavailable' }
  | { type: 'ready'; devices: Array<SimDevice> }
  | { type: 'error'; message: string }

export type DeviceAction = 'opening' | 'shuttingDown' | 'erasing'

// A null title is Android's one untitled list.
export type RuntimeGroup = {
  key: string
  title: Label | null
  devices: Array<SimDevice>
  isOpen: boolean
  isRunning: boolean
}
