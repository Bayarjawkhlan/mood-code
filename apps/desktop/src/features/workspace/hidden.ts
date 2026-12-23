import type { Project } from './types'

export const parseHiddenAt = (raw: unknown): Pick<Project, 'hiddenAt'> =>
  typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? { hiddenAt: raw } : {}

export const isHidden = (project: Pick<Project, 'hiddenAt'>) => project.hiddenAt !== undefined

export const hiddenProjects = (projects: ReadonlyArray<Project>) =>
  projects
    .filter((project) => isHidden(project) && project.archived !== true)
    .toSorted((a, b) => a.name.localeCompare(b.name))
