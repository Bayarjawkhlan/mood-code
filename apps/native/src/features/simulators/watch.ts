import type { SimulatorView } from '@mood-code/protocol'

import type { SimulatorEvent } from '@/connection/sync'
import type { Size } from '@/features/simulators/geometry'

const OLD_AFTER_MS = 5000

export type Picture = Size & { uri: string }

// Only the last picture is held: each one is a whole screen, and two come every second.
export type Watch = { picture: Picture | null; heardAt: number | null } & (
  | { phase: 'starting' | 'live' }
  | { phase: 'ended'; reason: 'shutDown' | 'failed'; message: string | null }
)

export const NOT_WATCHED: Watch = { phase: 'starting', picture: null, heardAt: null }

type WatchAction =
  | { type: 'start' }
  | { type: 'refused'; message: string }
  | { type: 'event'; event: SimulatorEvent; deviceId: string; now: number }

export function watchStep(watch: Watch, action: WatchAction): Watch {
  const { picture, heardAt } = watch
  switch (action.type) {
    case 'start':
      return { phase: 'starting', picture, heardAt: null }
    case 'refused':
      return { phase: 'ended', reason: 'failed', message: action.message, picture, heardAt }
    case 'event': {
      const { event, deviceId, now } = action
      // The last events of a device can still come after another one is watched.
      if (event.deviceId !== deviceId || watch.phase === 'ended') return watch
      switch (event.type) {
        case 'simulatorPicture': {
          const { width, height } = event
          return {
            phase: 'live',
            picture: { uri: `data:image/jpeg;base64,${event.picture}`, width, height },
            heardAt: now
          }
        }
        case 'simulatorUnchanged':
          return picture ? { phase: 'live', picture, heardAt: now } : watch
        case 'simulatorWatchEnded':
          return { phase: 'ended', reason: event.reason, message: event.message ?? null, picture, heardAt }
      }
    }
  }
}

export function silentSeconds(heardAt: number | null, now: number): number | null {
  if (heardAt === null || now - heardAt < OLD_AFTER_MS) return null
  return Math.floor((now - heardAt) / 1000)
}

const ORDER: Record<SimulatorView['state'], number> = {
  booted: 0,
  booting: 1,
  shuttingDown: 2,
  shutdown: 3,
  unknown: 4
}

export function runningFirst(devices: readonly SimulatorView[]) {
  return devices.slice().sort((a, b) => ORDER[a.state] - ORDER[b.state])
}

export function deviceOfThread(devices: readonly SimulatorView[], threadId: string) {
  return devices.find((device) => device.usedBy?.some((user) => user.threadId === threadId))
}
