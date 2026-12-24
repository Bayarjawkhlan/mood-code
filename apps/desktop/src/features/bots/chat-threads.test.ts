import '@/lib/test-page'
import { expect, it } from 'vitest'
import { aPrompt, aThread } from '@/features/orchestration/fixtures'
import { useWorkspace } from '@/features/workspace/store'
import type { Bot } from '@/lib/ipc'
import { syncChats } from './chat-threads'

it('leaves the file snapshots of a chat behind only when the home folder of the bot changes', () => {
  const chat = aThread('chat', {
    projectId: null,
    cwd: '/home/old',
    bot: { botId: 'b1', role: 'chat' },
    items: [{ ...aPrompt('Hi'), fileSnapshot: { kind: 'turn', turn: 1 } }]
  })
  useWorkspace.setState({ threads: [chat] })
  const seen = ['/home/old', '/home/new'].map((homeFolder) => {
    syncChats({ id: 'b1', name: 'Moss', instanceId: 'claude', accessOwner: 'auto', homeFolder } as Bot)
    const [{ cwd, items } = chat] = useWorkspace.getState().threads
    return [cwd, items[0]?.kind === 'user' && items[0].fileSnapshot.kind]
  })
  expect(seen).toEqual([
    ['/home/old', 'turn'],
    ['/home/new', 'none']
  ])
})
