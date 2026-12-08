import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { localProjects, paletteProjects, pickProjectFolder, setProjectArchived } from '@/features/workspace/utils'
import { ArchiveRestoreIcon, ChevronRightIcon, FolderPlusIcon, PinIcon } from 'lucide-react'
import { useSettingsDialog } from '../store'
import { ProjectPage } from './project-page'

export const ProjectsSection = () => {
  const projectId = useSettingsDialog((state) => state.projectId)
  const openProject = useSettingsDialog((state) => state.openProject)
  const projects = useWorkspace((state) => state.projects)

  const handleAdd = async () => {
    const project = await pickProjectFolder()
    if (project) openProject(project.id)
  }

  const project = projects.find((candidate) => candidate.id === projectId)
  if (project) return <ProjectPage project={project} onBack={() => openProject(null)} />

  const active = paletteProjects(localProjects(projects))
  const archived = localProjects(projects).filter((candidate) => candidate.archived === true)
  return (
    <div className='flex flex-col gap-6'>
      <div className='flex flex-col gap-2'>
        <div className='flex items-center justify-between px-4'>
          <p className='text-xs text-muted-foreground'>
            <Trans>Name, icon, new thread defaults and scripts, per project.</Trans>
          </p>
          <Button variant='outline' size='sm' onClick={() => void handleAdd()}>
            <FolderPlusIcon data-icon='inline-start' />
            <Trans>Add project…</Trans>
          </Button>
        </div>
        {active.length === 0 ? (
          <Empty className='rounded-lg border py-10'>
            <EmptyHeader>
              <EmptyTitle className='text-[13px]'>
                <Trans>No projects yet</Trans>
              </EmptyTitle>
              <EmptyDescription className='text-xs'>
                <Trans>Add a folder to start threads in it.</Trans>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className='divide-y rounded-lg border bg-card'>
            {active.map((item) => (
              <ProjectListRow key={item.id} project={item} onOpen={() => openProject(item.id)} />
            ))}
          </div>
        )}
      </div>
      {archived.length > 0 ? (
        <div className='flex flex-col gap-2'>
          <h3 className='px-4 text-xs font-medium text-muted-foreground'>
            <Trans>Archived</Trans>
          </h3>
          <div className='divide-y rounded-lg border bg-card'>
            {archived.map((item) => (
              <div key={item.id} className='flex min-h-12 items-center gap-3 px-4 py-2'>
                <ProjectAvatar project={item} size='md' />
                <button
                  type='button'
                  onClick={() => openProject(item.id)}
                  className='flex min-w-0 flex-1 flex-col items-start rounded-sm text-left focus-ring'
                >
                  <span className='truncate text-[13px] text-muted-foreground'>{item.name}</span>
                  <span className='max-w-full truncate text-xs text-muted-foreground/70'>{item.path}</span>
                </button>
                <Button variant='ghost' size='sm' onClick={() => setProjectArchived(item, false)}>
                  <ArchiveRestoreIcon data-icon='inline-start' />
                  <Trans>Restore</Trans>
                </Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

type ProjectListRowProps = { project: Project; onOpen: () => void }

const ProjectListRow = ({ project, onOpen }: ProjectListRowProps) => {
  const { t } = useLingui()

  return (
    <button
      type='button'
      onClick={onOpen}
      className='flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left focus-ring first:rounded-t-lg last:rounded-b-lg hover:bg-accent/50 focus-visible:ring-inset'
    >
      <ProjectAvatar project={project} size='md' />
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate text-[13px] text-foreground'>{project.name}</span>
        <span className='truncate text-xs text-muted-foreground'>{project.path}</span>
      </span>
      {project.pinned ? (
        <PinIcon aria-label={t`Pinned`} className='size-3.5 fill-current text-muted-foreground' />
      ) : null}
      <ChevronRightIcon className='size-4 text-muted-foreground' />
    </button>
  )
}
