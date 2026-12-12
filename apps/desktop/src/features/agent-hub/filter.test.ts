import { describe, expect, it } from 'vitest'
import type { FileGroup, HubAgent, McpRow, Skill } from '@/lib/ipc'
import { agentsMissing, skillReaders, visibleGroups, visibleSkills } from './filter'

const agent = (id: HubAgent['id'], mcp: string | null = null): HubAgent => ({
  id,
  tag: id.slice(0, 2).toUpperCase(),
  name: id,
  home: `/h/.${id}`,
  skills: null,
  readsSharedSkills: false,
  instructions: null,
  hooks: false,
  mcp
})

const skill = (name: string, patch: Partial<Skill> = {}): Skill => ({
  id: `/h/.agents/skills/${name}/SKILL.md`,
  name,
  description: `${name} skill`,
  source: { type: 'home' },
  agents: ['shared'],
  updatedAt: 0,
  file: `/h/.agents/skills/${name}/SKILL.md`,
  dir: `/h/.agents/skills/${name}`,
  links: [],
  copies: [],
  manualOnly: false,
  ...patch
})

describe('agent hub filters', () => {
  it('finds which agents read a skill from the folders it is in', () => {
    const agents = [agent('claude'), agent('codex'), agent('cursor')]
    expect(skillReaders(skill('a'), agents).map((reader) => reader.id)).toEqual(['codex'])
    expect(skillReaders(skill('b', { agents: ['shared', 'claude'] }), agents).map((reader) => reader.id)).toEqual([
      'claude',
      'codex'
    ])
  })

  it('filters skills by copies, manual only, search and agent', () => {
    const skills = [skill('alpha', { copies: ['/x'] }), skill('beta', { manualOnly: true }), skill('gamma')]
    expect(visibleSkills(skills, 'copies', '', null).map((one) => one.name)).toEqual(['alpha'])
    expect(visibleSkills(skills, 'manual', '', null).map((one) => one.name)).toEqual(['beta'])
    expect(visibleSkills(skills, 'all', 'GAM', null).map((one) => one.name)).toEqual(['gamma'])
    expect(visibleSkills(skills, 'all', '', agent('claude'))).toEqual([])
  })

  it('keeps global or project groups and files an agent reads', () => {
    const file = (path: string, readers: Array<HubAgent['id']>) => ({
      path,
      exists: true,
      readers,
      project: null,
      pointer: null,
      mcp: null,
      hooks: null,
      hookFormat: null,
      isSource: false
    })
    const groups: Array<FileGroup> = [
      { kind: { type: 'shared' }, folder: '/h/.agents', files: [file('/h/.agents/main.md', ['claude'])] },
      { kind: { type: 'agentHome' }, folder: null, files: [file('/h/.codex/AGENTS.md', ['codex'])] },
      { kind: { type: 'projects' }, folder: null, files: [file('/p/AGENTS.md', ['codex', 'cursor'])] }
    ]
    expect(visibleGroups(groups, '', null, 'projects').map((group) => group.kind.type)).toEqual(['projects'])
    expect(visibleGroups(groups, '', 'codex', 'all').map((group) => group.kind.type)).toEqual(['agentHome', 'projects'])
    expect(visibleGroups(groups, 'codex', null, 'global').map((group) => group.files.length)).toEqual([0, 1])
  })

  it('offers a server only to writable agents that lack it', () => {
    const row: McpRow = {
      name: 'context7',
      state: 'ok',
      entries: [
        {
          agent: 'claude',
          file: '/h/.claude.json',
          server: {
            name: 'context7',
            transport: 'http',
            command: null,
            args: [],
            url: 'https://x',
            env: {},
            headers: {}
          }
        }
      ]
    }
    const agents = [agent('claude', 'a'), agent('cursor', 'b'), agent('hermes', 'c'), agent('kiro')]
    expect(agentsMissing(row, agents)).toEqual(['cursor'])
  })
})
