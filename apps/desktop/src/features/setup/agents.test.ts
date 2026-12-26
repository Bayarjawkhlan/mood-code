import '@/lib/page-stub'
import { expect, it } from 'vitest'
import type { AgentKind, ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { firstAgents, isInstallCommand, readyInstead } from './agents'

const agent = (kind: AgentKind) => ({ id: `${kind}:default`, kind, displayName: kind }) as ProviderInstance
const agents = [agent('claude'), agent('codex'), agent('gemini'), agent('grok')] as const
const [claude, codex, gemini, grok] = agents

const statuses = (states: Partial<Record<AgentKind, ProviderInstanceStatus['state']>>) =>
  Object.fromEntries(
    Object.entries(states).map(([kind, state]) => [`${kind}:default`, { state } as ProviderInstanceStatus])
  )

it('runs only an install hint that is a command, never a sentence', () => {
  const commands = [
    'npm i -g @openai/codex',
    'curl -fsSL https://claude.ai/install.sh | bash',
    'uv tool install kimi-cli'
  ]
  expect(commands.filter((hint) => !isInstallCommand(hint))).toEqual([])
  const sentences = ['Install Muse Code from Meta, then run `muse login`', "Install mcode from MiniMax Code's docs", '']
  expect(sentences.filter(isInstallCommand)).toEqual([])
})

it('puts the agents on this computer and the two best known ones first', () => {
  expect(firstAgents(agents, {})).toEqual([claude, codex])
  const found = statuses({ claude: 'notInstalled', gemini: 'notSignedIn', grok: 'notInstalled' })
  expect(firstAgents(agents, found)).toEqual([claude, codex, gemini])
})

it('lists an agent that is off only when its program is on this computer', () => {
  const off = (binary: string | null) => ({ state: 'disabled', binary }) as ProviderInstanceStatus
  const found = { 'gemini:default': off('/usr/local/bin/gemini'), 'grok:default': off(null) }
  expect(firstAgents(agents, found)).toEqual([claude, codex, gemini])

  const ollama = agent('ollama')
  const throughClaude = (setup: 'notInstalled' | 'notRunning') =>
    firstAgents([ollama], {
      [ollama.id]: { ...off('/usr/local/bin/claude'), ollama: { setup } } as ProviderInstanceStatus
    })
  expect(throughClaude('notInstalled')).toEqual([])
  expect(throughClaude('notRunning')).toEqual([ollama])
})

it('names a ready agent only when the default one is known not to be', () => {
  expect(readyInstead(claude, agents, {})).toBeNull()
  expect(readyInstead(claude, agents, statuses({ claude: 'authenticated', grok: 'authenticated' }))).toBeNull()
  expect(readyInstead(claude, agents, statuses({ claude: 'notInstalled', grok: 'authenticated' }))).toBe(grok)
  expect(readyInstead(claude, agents, statuses({ claude: 'notInstalled', codex: 'notSignedIn' }))).toBeNull()
})
