import '@/lib/page-stub'
import { beforeEach, expect, it, vi } from 'vitest'
import { signInInTerminal } from '@/features/models/store'
import { useSourceControl } from '@/features/source-control/store'
import { signInProvider } from '@/features/source-control/utils'
import type { ProviderInstance, ScmProviderStatus } from '@/lib/ipc'
import { useTerminals } from './store'
import type { PaneActivity } from './types'

const opened = vi.hoisted(() => [] as Array<(activity: PaneActivity) => void>)

vi.mock('./utils', async () => {
  const { useTerminals: terminals } = await import('./store')
  return {
    commandTabKey: () => null,
    openCommandTab: (title: string, _cwd: null, _key: null, _input: string, onActivity: (a: PaneActivity) => void) => {
      opened.push(onActivity)
      const tabId = `tab-${opened.length}`
      terminals
        .getState()
        .addTab({ id: tabId, commandTitle: title, customTitle: null, paneIds: [], activePaneId: '' }, null)
      return { tabId, paneId: '' }
    }
  }
})

const codex = { id: 'codex', kind: 'codex', displayName: 'Codex' } as ProviderInstance

beforeEach(() => {
  opened.length = 0
  useTerminals.setState({ tabs: [], activeTabId: null })
  useSourceControl.setState({
    providers: { github: { provider: 'github', signIn: 'gh auth login' } as ScmProviderStatus }
  })
})

it.each([
  ['an agent', () => signInInTerminal(codex, 'codex login')],
  ['GitHub', () => signInProvider('github')]
])('signs in to %s once, and again only after the command ended', (_name, signIn) => {
  expect([signIn(), signIn()]).toEqual(['tab-1', 'tab-1'])
  opened[0]?.('idle')
  opened[0]?.('running')
  expect(signIn()).toBe('tab-1')
  opened[0]?.('idle')
  expect(signIn()).toBe('tab-2')
  useTerminals.setState({ tabs: [] })
  expect(signIn()).toBe('tab-3')
  opened[2]?.('exited')
})
