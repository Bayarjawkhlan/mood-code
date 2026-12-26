import type { CommandOf, FolderView, Outcome, ProjectChange } from '@mood-code/protocol'
import { MAX_FOLDER_PATH_CHARS, MAX_PROJECT_NAME_CHARS } from '@mood-code/protocol'
import { parseRemoteKey } from '@/features/environments/mirror'
import { useEnvironments } from '@/features/environments/store'
import { addRemoteProject, relayToEnvironment } from '@/features/environments/utils'
import { useProviders } from '@/features/models/store'
import { pickerModels } from '@/features/models/utils'
import { setProjectHidden } from '@/features/sidebar/utils'
import { choiceProvider, isRunning, newThreadChoice } from '@/features/threads/utils'
import { PROJECT_COLORS, PROJECT_ICONS } from '@/features/workspace/constants'
import {
  cleanProjectName,
  defaultsWithAccess,
  defaultsWithModel,
  removeProjectQuestion
} from '@/features/workspace/project-rules'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import {
  addProjectAt,
  chooseProjectIcon,
  cleanInitials,
  removeProject,
  removeProjectImage,
  setProjectArchived
} from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import { loadCatalogs } from './choice'
import { nextChoice } from './choice-views'
import { isLocal } from './desktop'
import { lookShelf } from './looks'
import { errorText, failure, noProject, ok } from './lookup'
import { folderPath, projectPictureId, toProjectDetail, toProjectView } from './project-views'
import { thumbnailShelf } from './thumbnails'

type ProjectCommand = CommandOf<
  | 'getProject'
  | 'getProjectPicture'
  | 'listFolders'
  | 'addProject'
  | 'changeProject'
  | 'previewProjectRemoval'
  | 'removeProject'
>

const PICTURE_PX = 128

const anyProject = (projectId: string) =>
  useWorkspace.getState().projects.find((candidate) => candidate.id === projectId)

const threadsIn = (projectId: string) =>
  useWorkspace.getState().threads.filter((thread) => thread.projectId === projectId)

const detailOf = async (project: Project) => {
  const here = toProjectDetail(project, threadsIn(project.id).length)
  const key = isLocal(project) ? null : parseRemoteKey(project.id)
  if (!key) return here
  const outcome = await relayToEnvironment(key.environmentId, { type: 'getProject', projectId: key.id })
  // An environment that is away or on an older version still has its project shown and hidden here.
  if (outcome.status !== 'ok' || outcome.result.type !== 'getProject') return here
  return { ...outcome.result.project, project: here.project, threads: here.threads }
}

// `createImageBitmap` cannot read an SVG, which many project icons are.
const smallIcon = async (dataUrl: string) => {
  const image = new Image()
  image.src = dataUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = PICTURE_PX
  canvas.height = PICTURE_PX
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No 2D canvas')
  const [width, height] = [image.naturalWidth || PICTURE_PX, image.naturalHeight || PICTURE_PX]
  const scale = PICTURE_PX / Math.max(width, height)
  context.drawImage(
    image,
    (PICTURE_PX - width * scale) / 2,
    (PICTURE_PX - height * scale) / 2,
    width * scale,
    height * scale
  )
  return canvas.toDataURL('image/png')
}

const thumbnailOf = thumbnailShelf(smallIcon)

const getPicture = async (project: Project): Promise<Outcome> => {
  const pictureId = projectPictureId(project)
  const { image } = project
  if (pictureId === null || image === null || !isLocal(project)) {
    return failure('invalidState', 'This project has no picture.')
  }
  const picture = await thumbnailOf(project.id, pictureId, () =>
    image.startsWith('data:') ? Promise.resolve(image) : ipc.readProjectIcon(project.id)
  )
  if (!picture) return failure('internal', 'The picture could not be read.')
  const { mediaType, dataBase64 } = picture
  return ok({ type: 'getProjectPicture', pictureId, picture: { mediaType, dataBase64 } })
}

const withProjects = (
  folders: ReadonlyArray<FolderView>,
  home: string,
  path: string,
  environmentId: string | undefined
): Array<FolderView> => {
  const known = new Map(
    useWorkspace
      .getState()
      .projects.filter((project) => project.environmentId === environmentId)
      .map((project) => [project.remotePath ?? project.path, project.id])
  )
  return folders.map((folder) => {
    const projectId = known.get(folderPath(home, path, folder.name))
    return projectId === undefined ? folder : { ...folder, projectId }
  })
}

const noEnvironment = () => failure('notFound', 'That computer is not connected to this one.')

const isEnvironment = (environmentId: string) =>
  useEnvironments.getState().environments.some((environment) => environment.id === environmentId)

const pathRefusal = (path: string) =>
  path.length > MAX_FOLDER_PATH_CHARS || path.includes('\0') ? failure('badRequest', 'That path is not valid.') : null

const listFolders = async ({ path, environmentId }: CommandOf<'listFolders'>): Promise<Outcome> => {
  const refusal = pathRefusal(path)
  if (refusal) return refusal
  if (environmentId === undefined) {
    const outcome = await ipc.remoteProjectChoices(path)
    if (outcome.status !== 'ok' || outcome.result.type !== 'listFolders') return outcome
    const { result } = outcome
    return ok({ ...result, folders: withProjects(result.folders, result.home, result.path, undefined) })
  }
  if (!isEnvironment(environmentId)) return noEnvironment()
  const outcome = await relayToEnvironment(environmentId, { type: 'desktopFolderList', path })
  if (outcome.status !== 'ok') return outcome
  if (outcome.result.type !== 'desktopFolderList') {
    return failure('internal', 'The other computer did not list its folders.')
  }
  const { home, folders, path: shown } = outcome.result
  const named = folders.map((name) => ({ name }))
  return ok({
    type: 'listFolders',
    home,
    path: shown,
    folders: withProjects(named, home, shown, environmentId),
    truncated: false
  })
}

const addProject = async ({ path, environmentId }: CommandOf<'addProject'>): Promise<Outcome> => {
  const refusal = pathRefusal(path)
  if (refusal) return refusal
  const before = new Set(useWorkspace.getState().projects.map((project) => project.id))
  const added = (project: Project) =>
    ok({ type: 'addProject', project: toProjectView(project), isNew: !before.has(project.id) })
  if (environmentId === undefined) {
    let folder: string
    try {
      folder = await ipc.remoteProjectFolder(path)
    } catch (error) {
      return failure('badRequest', errorText(error))
    }
    return added(addProjectAt(folder))
  }
  if (!isEnvironment(environmentId)) return noEnvironment()
  const project = await addRemoteProject(environmentId, path)
  return typeof project === 'string' ? failure('invalidState', project) : added(project)
}

const changeModel = async (
  project: Project,
  model: Extract<ProjectChange, { type: 'model' }>['model']
): Promise<Outcome | null> => {
  await loadCatalogs([model.providerId])
  const { instances, catalogs } = useProviders.getState()
  const current = project.threadDefaults ?? newThreadChoice()
  const next = nextChoice(
    current,
    { model },
    {
      agent: choiceProvider(current),
      instances: instances.filter((instance) => instance.enabled),
      modelsOf: (instance) => pickerModels(instance, catalogs[instance.id]),
      catalogOf: (instance) => catalogs[instance.id],
      canChangeAccess: true,
      noAccount: 'That account is not available on this computer.'
    }
  )
  if (!next.ok) return failure(next.code, next.message)
  useWorkspace.getState().updateProject(project.id, { threadDefaults: defaultsWithModel(project, next.choice) })
  return null
}

const applyChange = async (project: Project, change: ProjectChange): Promise<Outcome | null> => {
  const update = (patch: Partial<Omit<Project, 'id' | 'path'>>) => {
    useWorkspace.getState().updateProject(project.id, patch)
    return null
  }
  switch (change.type) {
    case 'name': {
      const name = cleanProjectName(change.name)
      if (name === null) return failure('badRequest', 'A project needs a name.')
      if (name.length > MAX_PROJECT_NAME_CHARS) {
        return failure('badRequest', `A name can have at most ${MAX_PROJECT_NAME_CHARS} characters.`)
      }
      return update({ name })
    }
    case 'shortName': {
      const initials = cleanInitials((change.shortName ?? '').slice(0, MAX_PROJECT_NAME_CHARS))
      return update({ initials: initials === '' ? null : initials })
    }
    case 'color': {
      const color = PROJECT_COLORS.find((candidate) => candidate.id === change.color)?.id
      return color ? update({ color }) : failure('badRequest', 'There is no such colour.')
    }
    case 'icon': {
      if (change.icon === null) {
        await removeProjectImage(project)
        return null
      }
      const icon = PROJECT_ICONS.find((candidate) => candidate.id === change.icon)?.id
      if (!icon) return failure('badRequest', 'There is no such icon.')
      chooseProjectIcon(project, icon)
      return null
    }
    case 'pinned':
      return update({ pinned: change.pinned })
    case 'hidden':
      setProjectHidden(project, change.hidden)
      return null
    case 'archived':
      setProjectArchived(project, change.archived)
      return null
    case 'model':
      return changeModel(project, change.model)
    case 'access':
      return update({ threadDefaults: defaultsWithAccess(project, change.access) })
    case 'followLast':
      return update({ threadDefaults: null })
    case 'worktreeDefault':
      return update({ worktreeByDefault: change.on ? undefined : false })
  }
}

const elsewhere = () =>
  failure('invalidState', 'This project belongs to another computer. Change it in Mood Code there.')

const removals = lookShelf()

const removalFacts = (project: Project) => {
  const threads = threadsIn(project.id)
  return {
    ...removeProjectQuestion(project, threads.length),
    threads: threads.length,
    running: threads.filter(isRunning).length
  }
}

const removalLook = (project: Project) => {
  const facts = removalFacts(project)
  return { id: removals.put(project.id, JSON.stringify(facts)), ...facts }
}

const remove = ({ lookId }: CommandOf<'removeProject'>, project: Project): Outcome => {
  if (removals.find(lookId, project.id) !== JSON.stringify(removalFacts(project))) {
    return ok({ type: 'removeProject', done: false, look: removalLook(project) })
  }
  removeProject(project)
  return ok({ type: 'removeProject', done: true, look: null })
}

export const handleProjectCommand = async (command: ProjectCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'listFolders':
      return listFolders(command)
    case 'addProject':
      return addProject(command)
  }
  const project = anyProject(command.projectId)
  if (!project) return noProject(command.projectId)
  switch (command.type) {
    case 'getProject':
      return ok({ type: 'getProject', project: await detailOf(project) })
    case 'getProjectPicture':
      return getPicture(project)
    case 'changeProject': {
      if (!isLocal(project) && command.change.type !== 'hidden') return elsewhere()
      const refusal = await applyChange(project, command.change)
      if (refusal) return refusal
      const changed = anyProject(project.id)
      return changed ? ok({ type: 'changeProject', project: await detailOf(changed) }) : noProject(project.id)
    }
    case 'previewProjectRemoval':
      return isLocal(project) ? ok({ type: 'previewProjectRemoval', look: removalLook(project) }) : elsewhere()
    case 'removeProject':
      return isLocal(project) ? remove(command, project) : elsewhere()
  }
}
