import '@/lib/page-stub'
import { expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import { watchSystemScheme } from '@/features/themes/scheme'
import type * as Ipc from '@/lib/ipc'
import type { StateSync } from '@/lib/ipc'
import { syncAcrossWindows } from './utils'

const wire = vi.hoisted(() => ({
  sent: [] as Array<{ settings: { theme: string } }>,
  receive: null as ((payload: StateSync) => void) | null
}))

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof Ipc>()
  const known: Record<string, unknown> = {
    windowLabel: () => 'main',
    homeDir: () => Promise.resolve('/home'),
    stateSyncSend: (payload: StateSync) => Promise.resolve(wire.sent.push(payload)),
    onStateSync: (handler: (payload: StateSync) => void) => {
      wire.receive = handler
      return Promise.resolve(() => undefined)
    }
  }
  const ipc = new Proxy({}, { get: (_target, name: string) => known[name] ?? (() => Promise.resolve(null)) })
  return { ...actual, ipc }
})

// The page stub's system is light.
it('answers a window that sent an older theme, and stays quiet about any other change', () => {
  const settings = { ...DEFAULT_SETTINGS, theme: 'ocean-light', themeFollowsSystem: true }
  useSettings.setState(settings)
  watchSystemScheme()
  syncAcrossWindows()
  wire.receive?.({ source: 'ide-1', overrides: {}, settings: { ...settings, themeOther: 'theme' } })
  expect(wire.sent).toEqual([])
  wire.receive?.({ source: 'ide-1', overrides: {}, settings: { ...settings, theme: 'ocean-dark' } })
  expect(wire.sent.map((payload) => payload.settings.theme)).toEqual(['ocean-light'])
  expect(useSettings.getState().themeFollowsSystem).toBe(true)
})
