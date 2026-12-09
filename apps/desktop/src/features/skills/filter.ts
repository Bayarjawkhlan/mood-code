import type { Skill, SkillAgent } from '@/lib/ipc'
import type { ProjectCount, SkillFilters, SkillTab } from './types'

const inTab = (skill: Skill, tab: SkillTab) => {
  switch (tab) {
    case 'all':
      return true
    case 'home':
      return skill.source.type === 'home'
    case 'plugin':
      return skill.source.type === 'plugin'
  }
}

const matchesQuery = (skill: Skill, query: string) => {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return skill.name.toLowerCase().includes(needle) || skill.description.toLowerCase().includes(needle)
}

const inProject = (skill: Skill, projectId: string | null) =>
  projectId === null || (skill.source.type === 'project' && skill.source.projectId === projectId)

const hasAgent = (skill: Skill, agent: SkillAgent | null) => agent === null || skill.agents.includes(agent)

export const visibleSkills = (skills: ReadonlyArray<Skill>, filters: SkillFilters) =>
  skills.filter(
    (skill) =>
      inTab(skill, filters.tab) &&
      inProject(skill, filters.projectId) &&
      hasAgent(skill, filters.agent) &&
      matchesQuery(skill, filters.query)
  )

// Each section counts what its own choice would show, with the other filters still applied.
export const agentCounts = (skills: ReadonlyArray<Skill>, filters: SkillFilters) => {
  const counts = new Map<SkillAgent, number>()
  for (const skill of visibleSkills(skills, { ...filters, agent: null })) {
    for (const agent of skill.agents) counts.set(agent, (counts.get(agent) ?? 0) + 1)
  }
  return counts
}

export const projectCounts = (skills: ReadonlyArray<Skill>, filters: SkillFilters): Array<ProjectCount> => {
  const counts = new Map<string, ProjectCount>()
  for (const skill of visibleSkills(skills, { ...filters, projectId: null })) {
    if (skill.source.type !== 'project') continue
    const { projectId, projectName } = skill.source
    const current = counts.get(projectId)
    counts.set(projectId, { projectId, projectName, count: (current?.count ?? 0) + 1 })
  }
  return [...counts.values()].sort((a, b) => a.projectName.localeCompare(b.projectName))
}

export const activeFilterCount = (filters: Pick<SkillFilters, 'agent' | 'projectId'>) =>
  (filters.agent === null ? 0 : 1) + (filters.projectId === null ? 0 : 1)

export const splitFrontMatter = (text: string) => {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) return { frontMatter: null, body: text }
  return { frontMatter: match[1] ?? '', body: text.slice(match[0].length) }
}

export const shortPath = (path: string, home: string) =>
  home !== '' && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path
