import type { PrQuery } from '@/lib/ipc'

// `hiddenProjects` holds the ids of projects left out; empty means every project.
export type PrFilters = Omit<PrQuery, 'repos' | 'after'> & { hiddenProjects: Array<string> }

export type ProjectRepo = { repo: string; projectId: string; root: string }

export type PrTab = 'summary' | 'timeline' | 'code'
