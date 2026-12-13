import type { Project, ProjectChoice } from '@/features/workspace/types'

export const matchesQuery = (project: Pick<Project, 'name' | 'path' | 'remotePath'>, query: string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [project.name, project.remotePath ?? project.path].some((text) => text.toLowerCase().includes(needle))
}

// ↑↓ stop at the ends; a selection the filter hid starts again from the first choice.
export const moveChoice = (choices: ReadonlyArray<ProjectChoice>, current: ProjectChoice, step: 1 | -1) => {
  const index = choices.indexOf(current)
  if (index === -1) return choices[0] ?? current
  return choices[Math.min(Math.max(index + step, 0), choices.length - 1)] ?? current
}
