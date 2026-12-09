import { describe, expect, it } from 'vitest'
import type { Skill, SkillSource } from '@/lib/ipc'
import { activeFilterCount, agentCounts, projectCounts, shortPath, splitFrontMatter, visibleSkills } from './filter'
import type { SkillFilters } from './types'

const skill = (name: string, source: SkillSource, agents: Skill['agents'], description = ''): Skill => ({
  id: `/s/${name}/SKILL.md`,
  name,
  description,
  source,
  agents,
  updatedAt: 0,
  file: `/s/${name}/SKILL.md`,
  dir: `/s/${name}`,
  links: [],
  copies: []
})

const web: SkillSource = { type: 'project', projectId: 'p1', projectName: 'web' }
const api: SkillSource = { type: 'project', projectId: 'p2', projectName: 'api' }

const SKILLS = [
  skill('ardia', { type: 'home' }, ['claude', 'shared'], 'Drive the browser'),
  skill('expo-router', { type: 'plugin', pluginName: 'expo' }, ['claude']),
  skill('check', web, ['claude', 'shared'], 'Run the checks'),
  skill('deploy', api, ['codex'])
]

const ALL: SkillFilters = { tab: 'all', agent: null, projectId: null, query: '' }

const names = (skills: ReadonlyArray<Skill>) => skills.map((item) => item.name)

describe('visibleSkills', () => {
  it('shows project skills only under All', () => {
    expect(names(visibleSkills(SKILLS, ALL))).toEqual(['ardia', 'expo-router', 'check', 'deploy'])
    expect(names(visibleSkills(SKILLS, { ...ALL, tab: 'home' }))).toEqual(['ardia'])
    expect(names(visibleSkills(SKILLS, { ...ALL, tab: 'plugin' }))).toEqual(['expo-router'])
  })

  it('combines the agent, the project and a case-insensitive search on name and description', () => {
    expect(names(visibleSkills(SKILLS, { ...ALL, agent: 'shared' }))).toEqual(['ardia', 'check'])
    expect(names(visibleSkills(SKILLS, { ...ALL, projectId: 'p1' }))).toEqual(['check'])
    expect(names(visibleSkills(SKILLS, { ...ALL, query: 'BROWSER' }))).toEqual(['ardia'])
    expect(names(visibleSkills(SKILLS, { ...ALL, query: 'dep', agent: 'claude' }))).toEqual([])
  })
})

describe('counts', () => {
  it('counts each agent with the other filters applied', () => {
    const counts = agentCounts(SKILLS, { ...ALL, agent: 'codex', tab: 'all' })
    expect(counts.get('claude')).toBe(3)
    expect(counts.get('codex')).toBe(1)
    expect(agentCounts(SKILLS, { ...ALL, tab: 'home' }).get('codex')).toBeUndefined()
  })

  it('lists projects with project skills, sorted by name', () => {
    expect(projectCounts(SKILLS, ALL)).toEqual([
      { projectId: 'p2', projectName: 'api', count: 1 },
      { projectId: 'p1', projectName: 'web', count: 1 }
    ])
  })

  it('counts active filters', () => {
    expect(activeFilterCount(ALL)).toBe(0)
    expect(activeFilterCount({ agent: 'claude', projectId: 'p1' })).toBe(2)
  })
})

describe('splitFrontMatter', () => {
  it('separates the front matter from the body', () => {
    expect(splitFrontMatter('---\nname: pdf\ndescription: x\n---\n# PDF\n')).toEqual({
      frontMatter: 'name: pdf\ndescription: x',
      body: '# PDF\n'
    })
    expect(splitFrontMatter('# No front matter')).toEqual({ frontMatter: null, body: '# No front matter' })
  })
})

describe('shortPath', () => {
  it('replaces the home folder with ~', () => {
    expect(shortPath('/Users/me/.agents/skills', '/Users/me')).toBe('~/.agents/skills')
    expect(shortPath('/Users/meme/x', '/Users/me')).toBe('/Users/meme/x')
  })
})
