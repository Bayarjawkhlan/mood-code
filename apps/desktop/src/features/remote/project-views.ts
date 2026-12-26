import type { ProjectDetail, ProjectView } from '@mood-code/protocol'
import { hash } from '@/features/bots/faces'
import { isHidden } from '@/features/workspace/hidden'
import { defaultAccessOf } from '@/features/workspace/project-rules'
import type { Project } from '@/features/workspace/types'
import { projectColor, projectShortName } from '@/features/workspace/utils'
import { environmentNameOf } from './lookup'
import { toModelPick } from './new-thread'

const imageIds = new WeakMap<Project, string>()

// The file keeps its name when the picture changes, so the time it was set is part of the id.
export const projectPictureId = (project: Project) => {
  const { image, imageCheckedAt } = project
  if (!image || project.icon) return null
  const known = imageIds.get(project)
  if (known !== undefined) return known
  const id = `${hash(`${image} ${imageCheckedAt ?? 0}`).toString(36)}-${image.length.toString(36)}`
  imageIds.set(project, id)
  return id
}

export const toProjectView = (project: Project): ProjectView => {
  const pictureId = projectPictureId(project)
  return {
    id: project.id,
    name: project.name,
    path: project.remotePath ?? project.path,
    shortName: projectShortName(project),
    color: projectColor(project).id,
    pinned: project.pinned,
    archived: project.archived === true,
    ...environmentNameOf(project.environmentId),
    ...(isHidden(project) && { hidden: true }),
    ...(project.icon && { icon: project.icon }),
    ...(pictureId !== null && { pictureId })
  }
}

export const toProjectDetail = (project: Project, threads: number): ProjectDetail => ({
  project: toProjectView(project),
  shortName: project.initials ?? null,
  model: project.threadDefaults ? toModelPick(project.threadDefaults) : null,
  access: defaultAccessOf(project),
  worktreeDefault: project.worktreeByDefault !== false,
  threads
})

export const folderPath = (home: string, path: string, name: string) =>
  [home.replace(/\/$/, ''), path, name].filter((part) => part !== '').join('/')
