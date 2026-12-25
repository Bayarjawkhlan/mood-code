import type { ComposerCommandView, FileMatch, ThreadActions } from '@mood-code/protocol'

import { mockPaths } from '@/dev/mock-files'

export const MOCK_COMMANDS: ComposerCommandView[] = [
  { name: 'review', description: 'Review the current diff for bugs', kind: 'command', argumentHint: '[base branch]' },
  { name: 'init', description: 'Write an AGENTS.md for this project', kind: 'command', argumentHint: null },
  { name: 'compact', description: 'Shorten the conversation to free context', kind: 'command', argumentHint: null },
  {
    name: 'bug-report',
    description: 'Puts a bug report template in the message',
    kind: 'command',
    argumentHint: null,
    inserts: true
  },
  { name: 'develop', description: 'Build a feature from an approved spec', kind: 'skill', argumentHint: null },
  {
    name: 'architect',
    description: 'Choose between approaches and write a build spec, with a question for every open decision',
    kind: 'skill',
    argumentHint: null
  },
  { name: 'test', description: 'Write a test suite for the last change', kind: 'skill', argumentHint: '[file]' },
  {
    name: 'expo:building-native-ui',
    description: 'Build native-feeling Expo screens',
    kind: 'skill',
    argumentHint: null
  }
]

export const BUG_REPORT = `What happens:

What should happen:

Steps:
1. `

export function searchPaths(query: string, limit: number): { files: FileMatch[]; hasMore: boolean } {
  const needle = query.toLowerCase()
  const found = mockPaths().filter(({ path }) => path.toLowerCase().includes(needle))
  const files = found.slice(0, limit).map(({ path, kind }): FileMatch => {
    const shown = kind === 'directory' ? `${path}/` : path
    return { path, kind, mention: /\s/.test(shown) ? `@"${shown}"` : `@${shown}` }
  })
  return { files, hasMore: found.length > limit }
}

export const MOCK_SUGGESTIONS = ['Yes, write the release workflow', 'Show me the diff first']

export const LATE_SUGGESTION = 'Add a test for file:// links that contain spaces and umlauts, then run the whole suite'

export function threadActionsOf(agent: string, isRun: boolean): ThreadActions {
  return {
    rename: true,
    pin: !isRun,
    fork: true,
    forkFromPrompt: true,
    rewind: agent === 'claude' ? 'chat' : 'filesOnly'
  }
}

const MODEL_COMMANDS = new Set(['model', 'permissions', 'config'])

export function refusedSlash(text: string): string | null {
  const name = /^\s*\/(\S*)/.exec(text)?.[1]
  if (name === undefined) return null
  if (MODEL_COMMANDS.has(name))
    return `/${name} is not available from a phone. Change the model and the access level in their own menus.`
  const command = MOCK_COMMANDS.find((candidate) => candidate.name === name)
  if (!command) return `/${name} is not a command here.`
  return command.inserts ? `/${name} puts its text in the message instead of being sent.` : null
}
