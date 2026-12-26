import type { ResultFor } from '@mood-code/protocol'
import { create } from 'zustand'

import { type AppSettings, DEFAULT_SETTINGS, type DesktopRecord } from '@/connection/storage'

type Route = 'lan' | 'tailscale'

export type OfflineProblem = 'unreachable' | 'unpaired' | 'version' | 'fault' | 'closed' | 'notReady'

export type ConnectionStatus =
  | { kind: 'idle' }
  | { kind: 'connecting'; attempt: number }
  | { kind: 'connected'; host: string; route: Route }
  | { kind: 'offline'; problem: OfflineProblem; message: string; retryAt: number | null }

export type PairingPhase =
  | { kind: 'connecting' }
  | { kind: 'waiting' }
  | { kind: 'paired' }
  | { kind: 'failed'; title: string; message: string; retry: 'scan' | 'again' }

type Pairing = { machineName: string; fingerprint: string | null; phase: PairingPhase }

type ConnectionState = {
  ready: boolean
  settings: AppSettings
  desktops: DesktopRecord[]
  status: ConnectionStatus
  hello: ResultFor<'hello'> | null
  pairing: Pairing | null
  notice: string | null
}

export const useConnection = create<ConnectionState>(() => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  desktops: [],
  status: { kind: 'idle' },
  hello: null,
  pairing: null,
  notice: null
}))

export function activeDesktop(state: ConnectionState = useConnection.getState()): DesktopRecord | null {
  return state.desktops.find((desktop) => desktop.id === state.settings.activeDesktopId) ?? null
}

export function useActiveDesktop() {
  return useConnection(activeDesktop)
}

export function useCapability(capability: string) {
  return useConnection((state) => state.hello?.capabilities.includes(capability) ?? false)
}

// The drawer's pages follow the last known hello rather than the live one, so they stay put while the desktop is offline.
export function useKnownCapability(capability: string) {
  return useConnection((state) =>
    (state.hello?.capabilities ?? activeDesktop(state)?.capabilities ?? []).includes(capability)
  )
}
