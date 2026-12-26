import { beforeEach, expect, it, vi } from 'vitest'

import { showActions } from '@/lib/action-sheet'
import { askFirst } from '@/lib/ask-first'
import { dropHeldActs } from '@/lib/held-act'
import { useConnection } from '@/stores/connection'

import { confirmIdentity } from './confirm-identity'

type Button = { text: string; onPress?: () => void }

const phone = vi.hoisted(() => ({
  alerts: [] as { title: string; buttons: Button[] }[],
  whileAsked: () => undefined as void
}))

vi.mock('react-native', () => ({
  Alert: {
    alert: (title: string, _message?: string, buttons: Button[] = []) => void phone.alerts.push({ title, buttons })
  },
  AppState: { addEventListener: () => undefined }
}))
vi.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0 },
  getEnrolledLevelAsync: async () => 3,
  authenticateAsync: async () => {
    phone.whileAsked()
    return { success: true }
  }
}))
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }))
vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1 }))
vi.mock('@/lib/random', () => ({ randomBytes: () => new Uint8Array() }))

const press = (text: string) => phone.alerts[0]?.buttons.find((button) => button.text === text)?.onPress?.()

beforeEach(() => {
  phone.alerts.length = 0
  phone.whileAsked = () => undefined
  useConnection.setState(({ settings }) => ({ settings: { ...settings, identityAsk: 'always' } }))
})

it('lets an act go on only while the computer it was shown for is in use', async () => {
  expect(await confirmIdentity('Merge')).toBe(true)
  phone.whileAsked = dropHeldActs
  expect(await confirmIdentity('Merge')).toBe(false)
  expect(phone.alerts.map(({ title }) => title)).toEqual(['Nothing was done'])
})

it('takes a yes as a no when another computer took over during the question', async () => {
  const question = { title: 'Undo the merge?', message: '', yes: 'Undo' }
  const first = askFirst(question)
  press('Undo')
  expect(await first).toBe(true)
  phone.alerts.length = 0
  const second = askFirst(question)
  dropHeldActs()
  press('Undo')
  expect(await second).toBe(false)
  expect(phone.alerts.at(-1)?.title).toBe('Nothing was done')
})

it('does not run what was picked from a list of the computer before', () => {
  const push = vi.fn()
  showActions('Push?', [{ label: 'Push', onPress: push }])
  press('Push')
  expect(push).toHaveBeenCalledOnce()
  dropHeldActs()
  press('Push')
  expect(push).toHaveBeenCalledOnce()
})
