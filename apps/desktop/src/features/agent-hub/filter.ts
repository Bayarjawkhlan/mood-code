import type { FileGroup, HubAgent, HubAgentId, McpRow, Skill, SkillAgent, SyncCheck } from '@/lib/ipc'
import type { InstructionFilter, SkillFilter } from './types'

// The skill folders each agent reads, as the skills scanner names them.
const SKILL_FOLDERS: Record<HubAgentId, ReadonlyArray<SkillAgent>> = {
  claude: ['claude'],
  codex: ['codex', 'shared'],
  cursor: ['cursor'],
  opencode: ['opencode', 'shared', 'claude'],
  gemini: ['gemini', 'shared'],
  copilot: ['shared'],
  antigravity: [],
  hermes: [],
  openclaw: [],
  qwen: [],
  kiro: []
}

export const skillReaders = (skill: Skill, agents: ReadonlyArray<HubAgent>) =>
  agents.filter((agent) => SKILL_FOLDERS[agent.id].some((folder) => skill.agents.includes(folder)))

const matches = (query: string, ...fields: ReadonlyArray<string>) => {
  const needle = query.trim().toLowerCase()
  return needle === '' || fields.some((field) => field.toLowerCase().includes(needle))
}

export const isCopy = (skill: Skill) => skill.copies.length > 0

export const skillsInFilter = (skills: ReadonlyArray<Skill>, filter: SkillFilter) =>
  skills.filter((skill) => filter === 'all' || (filter === 'copies' ? isCopy(skill) : skill.manualOnly))

export const visibleSkills = (
  skills: ReadonlyArray<Skill>,
  filter: SkillFilter,
  query: string,
  agent: HubAgent | null
) =>
  skillsInFilter(skills, filter).filter(
    (skill) =>
      matches(query, skill.name, skill.description) &&
      (agent === null || SKILL_FOLDERS[agent.id].some((folder) => skill.agents.includes(folder)))
  )

const isGlobal = (group: FileGroup) => group.kind.type !== 'projects'

export const visibleGroups = (
  groups: ReadonlyArray<FileGroup>,
  query: string,
  agent: HubAgentId | null,
  filter: InstructionFilter = 'all'
) =>
  groups
    .filter((group) => filter === 'all' || (filter === 'global') === isGlobal(group))
    .map((group) => ({
      ...group,
      files: group.files.filter(
        (file) =>
          matches(query, file.path, file.project?.name ?? '') &&
          (agent === null ||
            file.readers.includes(agent) ||
            (group.kind.type === 'agent' && group.kind.agent === agent))
      )
    }))
    .filter((group) => group.files.length > 0 || (group.kind.type === 'shared' && agent === null))

export const problemsOf = (sync: SyncCheck | null, agent: HubAgentId | null) =>
  (sync?.problems ?? []).filter((problem) => agent === null || problem.items.some((item) => item.agent === agent))

export const groupFileCount = (groups: ReadonlyArray<FileGroup> | undefined) =>
  (groups ?? []).reduce((total, group) => total + group.files.filter((file) => file.exists).length, 0)

export const visibleServers = (rows: ReadonlyArray<McpRow>, query: string, agent: HubAgentId | null) =>
  rows.filter(
    (row) => matches(query, row.name) && (agent === null || row.entries.some((entry) => entry.agent === agent))
  )

// Agents with an MCP config Agent Hub can write that do not have this server yet.
export const agentsMissing = (row: McpRow, agents: ReadonlyArray<HubAgent>) =>
  agents
    .filter((agent) => agent.mcp !== null && !['hermes', 'openclaw'].includes(agent.id))
    .filter((agent) => !row.entries.some((entry) => entry.agent === agent.id))
    .map((agent) => agent.id)

export const findFile = (groups: ReadonlyArray<FileGroup> | undefined, path: string | undefined) =>
  groups?.flatMap((group) => group.files).find((file) => file.path === path) ?? null
