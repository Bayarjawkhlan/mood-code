import { GlassesIcon, type LucideIcon, SmartphoneIcon, TabletIcon, TvIcon, WatchIcon } from 'lucide-react'

import type { IosMissingReason, SimDeviceKind, SimDeviceState, SimPlatform } from '@/lib/ipc'

export const PLATFORMS = ['ios', 'android'] as const satisfies ReadonlyArray<SimPlatform>

export const PLATFORM_INFO: Record<SimPlatform, { title: string; noun: string; window: string }> = {
  ios: { title: 'iOS simulators', noun: 'simulator', window: 'Simulator' },
  android: { title: 'Android emulators', noun: 'emulator', window: 'its emulator window' }
}

export const KIND_ICON: Record<SimDeviceKind, LucideIcon> = {
  phone: SmartphoneIcon,
  tablet: TabletIcon,
  watch: WatchIcon,
  tv: TvIcon,
  headset: GlassesIcon
}

// Shut down shows no badge: it is the usual state.
export const STATE_LABEL: Record<SimDeviceState, string | null> = {
  shutdown: null,
  booting: 'Booting',
  booted: 'Booted',
  shuttingDown: 'Shutting down',
  unknown: null
}

export const RUNNING_STATES: ReadonlyArray<SimDeviceState> = ['booting', 'booted', 'shuttingDown']

export const IOS_MISSING_TEXT: Record<IosMissingReason, string> = {
  noDeveloperTools: 'Xcode is not installed.',
  commandLineToolsOnly: 'Only Apple’s Command Line Tools are installed, and they have no simulators.',
  broken: 'Xcode’s simctl does not run.'
}

export const LINKS = {
  xcode: 'https://apps.apple.com/app/xcode/id497799835',
  androidStudio: 'https://developer.android.com/studio'
}

// Device Hub (Xcode 27) opens on its last selection and has no documented way to show another device.
export const DEVICE_HUB_HINT = 'Device Hub is open. Pick it under Available in its sidebar to see its screen.'

export const IOS_RUNTIME_INSTALL = 'xcodebuild -downloadPlatform iOS'

// Booting continues after the open command returns; the lists are read again at these delays.
export const REFRESH_AFTER_MS = [4_000, 12_000, 30_000]

export const TRANSITION_STATES: ReadonlyArray<SimDeviceState> = ['booting', 'shuttingDown']

export const TRANSITION_POLL_MS = 3_000
