import type { SkillAgent } from '@/lib/ipc'
import type { SKILL_TABS } from './constants'

export type SkillTab = (typeof SKILL_TABS)[number]['id']

export type SkillFilters = {
  tab: SkillTab
  agent: SkillAgent | null
  projectId: string | null
  query: string
}

export type ProjectCount = { projectId: string; projectName: string; count: number }
