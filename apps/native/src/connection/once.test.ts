import type { Command } from '@mood-code/protocol'
import { ConnectionClosedError, type ProtocolClient, usualTimeout } from '@mood-code/protocol/client'
import { beforeEach, expect, it, vi } from 'vitest'

import { forgetDesktop, initSession, reconnectNow, switchDesktop } from '@/connection/session'
import { DEFAULT_SETTINGS, type DesktopRecord } from '@/connection/storage'
import { useAlerts } from '@/stores/alerts'
import { useConnection } from '@/stores/connection'

import { SLOW_TIMEOUT_MS, requestOnce } from './once'

type Sent = { desktop: string; command: Command; timeoutMs: number | undefined }

const world = vi.hoisted(() => ({
  sent: [] as unknown[],
  closes: {} as Record<string, () => void>,
  answers: {} as Record<string, () => Promise<unknown>>
}))
const sent = world.sent as Sent[]
const acts = () => sent.filter(({ command }) => command.type === 'mergeWorktree')

vi.mock('react-native', () => ({
  Alert: { alert: vi.fn() },
  AppState: { currentState: 'active', addEventListener: () => undefined }
}))
vi.mock('expo-constants', () => ({ default: {} }))
vi.mock('expo-device', () => ({}))
vi.mock('expo-crypto', () => ({}))
vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1 }))
vi.mock('@/lib/random', () => ({ randomBytes: () => new Uint8Array(), randomFraction: () => 0 }))
vi.mock('@/connection/notes', () => ({ keepNotesSaved: () => undefined, openNotes: async () => undefined }))
vi.mock('@/connection/sync', () => ({ attachClient: () => undefined, detachClient: () => undefined }))
vi.mock('@/connection/socket', () => ({
  UnreachableError: class extends Error {},
  guardSocket: (socket: unknown) => socket,
  openFirst: async ([host]: string[]) => ({ socket: host, host })
}))
vi.mock('@/connection/storage', async (original) => ({
  ...(await original<typeof import('@/connection/storage')>()),
  loadDeviceKey: async () => ({}),
  loadDesktops: async () => [],
  loadSettings: async () => DEFAULT_SETTINGS,
  saveDesktop: async () => undefined,
  saveSettings: async () => undefined,
  removeDesktop: async () => undefined,
  removeDeviceKey: async () => undefined
}))
vi.mock('@mood-code/protocol/client', async (original) => ({
  ...(await original<typeof import('@mood-code/protocol/client')>()),
  connect: async (desktop: string) => {
    const client: Partial<ProtocolClient> = {
      request: ((command: Command, options?: { timeoutMs?: number }) => {
        sent.push({ desktop, command, timeoutMs: options?.timeoutMs })
        return world.answers[desktop]?.() ?? Promise.resolve({})
      }) as ProtocolClient['request'],
      onClose: (listener) => {
        world.closes[desktop] = () => listener(1006, '')
        return () => undefined
      },
      close: () => undefined
    }
    return { client, hello: { machineName: desktop, appVersion: '1', capabilities: [] } }
  }
}))

const desktop = (id: string) =>
  ({
    id,
    publicKey: 'AA',
    deviceId: id,
    machineName: id,
    hosts: [id],
    port: 1,
    pairedAt: 0
  }) as unknown as DesktopRecord
const connectedTo = (host: string) =>
  vi.waitFor(() => expect(useConnection.getState().status).toMatchObject({ kind: 'connected', host }))
const lost = () => Promise.reject(new ConnectionClosedError(1006, ''))
const merge = () =>
  requestOnce({
    type: 'mergeWorktree',
    threadId: 't1',
    lookId: 'l1',
    squash: false,
    removeWorktree: true,
    deleteBranch: true
  })

beforeEach(async () => {
  sent.length = 0
  world.answers = {}
  await initSession()
  const settings = { ...DEFAULT_SETTINGS, activeDesktopId: 'mac' }
  useConnection.setState({ desktops: [desktop('mac'), desktop('mini')], settings })
  reconnectNow()
  switchDesktop('mini')
  switchDesktop('mac')
  await connectedTo('mac')
})

it('asks the same computer again with the same id when only the answer got lost', async () => {
  world.answers.mac = () => {
    delete world.answers.mac
    world.closes.mac?.()
    reconnectNow()
    return lost()
  }
  await merge()
  expect(acts().map((act) => act.desktop)).toEqual(['mac', 'mac'])
  expect(acts()[0]?.command).toEqual(acts()[1]?.command)
})

it('never sends an act to the computer that was switched to meanwhile', async () => {
  world.answers.mac = () => {
    switchDesktop('mini')
    return lost()
  }
  await expect(merge()).rejects.toBeInstanceOf(ConnectionClosedError)
  await connectedTo('mini')
  expect(acts().map((act) => act.desktop)).toEqual(['mac'])
})

it('nor to the next one when the first was forgotten or revoked', async () => {
  world.answers.mac = async () => {
    await forgetDesktop('mac', { revoked: true })
    return lost()
  }
  await expect(merge()).rejects.toBeInstanceOf(ConnectionClosedError)
  await connectedTo('mini')
  expect(acts().map((act) => act.desktop)).toEqual(['mac'])
})

it('takes away an Undo that belongs to the computer before', () => {
  useAlerts.setState({ alert: { id: 1, kind: 'success', title: '', message: '', undo: () => undefined } })
  switchDesktop('mini')
  expect(useAlerts.getState().alert).toBeNull()
})

it('never shortens the time the client gives a command', async () => {
  await merge()
  expect(acts()[0]?.timeoutMs).toBe(usualTimeout('mergeWorktree'))
  await requestOnce({ type: 'copyJob', jobId: 'j1' })
  expect(sent.at(-1)?.timeoutMs).toBe(SLOW_TIMEOUT_MS)
})
