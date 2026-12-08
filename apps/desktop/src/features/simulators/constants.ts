import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { IosMissingReason, SimDeviceKind, SimDeviceState, SimPlatform } from '@/lib/ipc'
import { GlassesIcon, SmartphoneIcon, TabletIcon, TvIcon, WatchIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { SimulatorAction } from './tool-call'

export const PLATFORMS = ['ios', 'android'] as const satisfies ReadonlyArray<SimPlatform>

export const PLATFORM_INFO: Record<SimPlatform, { title: MessageDescriptor }> = {
  ios: { title: msg`iOS simulators` },
  android: { title: msg`Android emulators` }
}

export const KIND_ICON: Record<SimDeviceKind, LucideIcon> = {
  phone: SmartphoneIcon,
  tablet: TabletIcon,
  watch: WatchIcon,
  tv: TvIcon,
  headset: GlassesIcon
}

// Shut down shows no badge: it is the usual state.
export const STATE_LABEL: Record<SimDeviceState, MessageDescriptor | null> = {
  shutdown: null,
  booting: msg`Booting`,
  booted: msg`Booted`,
  shuttingDown: msg`Shutting down`,
  unknown: null
}

export const RUNNING_STATES: ReadonlyArray<SimDeviceState> = ['booting', 'booted', 'shuttingDown']

export const IOS_MISSING_TEXT: Record<IosMissingReason, MessageDescriptor> = {
  noDeveloperTools: msg`Xcode is not installed.`,
  commandLineToolsOnly: msg`Only Apple’s Command Line Tools are installed, and they have no simulators.`,
  broken: msg`Xcode’s simctl does not run.`
}

export const LINKS = {
  xcode: 'https://apps.apple.com/app/xcode/id497799835',
  androidStudio: 'https://developer.android.com/studio'
}

// Device Hub (Xcode 27) opens on its last selection and has no documented way to show another device.
export const DEVICE_HUB_HINT = msg`Device Hub is open. Pick it under Available in its sidebar to see its screen.`

export const IOS_RUNTIME_INSTALL = 'xcodebuild -downloadPlatform iOS'

// Booting continues after the open command returns; the lists are read again at these delays.
export const REFRESH_AFTER_MS = [4_000, 12_000, 30_000]

export const TRANSITION_STATES: ReadonlyArray<SimDeviceState> = ['booting', 'shuttingDown']

export const TRANSITION_POLL_MS = 3_000

export const SIMULATOR_ACTION_LABEL: Record<SimulatorAction, MessageDescriptor> = {
  list: msg`List simulators`,
  boot: msg`Boot simulator`,
  install_app: msg`Install app`,
  launch_app: msg`Launch app`,
  open_url: msg`Open URL`,
  snapshot: msg`Read screen`,
  tap: msg`Tap`,
  type: msg`Type`,
  swipe: msg`Swipe`,
  press: msg`Press key`,
  screenshot: msg`Screenshot`,
  shutdown: msg`Shut down simulator`
}
