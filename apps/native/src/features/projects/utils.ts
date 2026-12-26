import type { ProjectView } from '@mood-code/protocol'

export const isHidden = (project: Pick<ProjectView, 'hidden' | 'archived'>) =>
  project.archived || project.hidden === true
