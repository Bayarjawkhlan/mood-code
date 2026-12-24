import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useEnvironments } from '@/features/environments/store'
import { remoteProjectGroups } from '@/features/environments/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { setProjectHidden } from '@/features/sidebar/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { isHidden } from '@/features/workspace/hidden'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { localProjects, paletteProjects, pickProjectFolder, setProjectArchived } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { EyeIcon, EyeOffIcon, PlusIcon } from 'lucide-react'
import { useSettingsPage } from '../store'
import { ProjectPage, RemoteProjectPage } from './project-page'

export const ProjectsSection = () => {
  const projectId = useSettingsPage((state) => state.projectId)
  const openProject = useSettingsPage((state) => state.openProject)
  const projects = useWorkspace((state) => state.projects)
  const environments = useEnvironments((state) => state.environments)

  const handleAdd = async () => {
    const project = await pickProjectFolder()
    if (project) openProject(project.id)
  }

  const remote = remoteProjectGroups(projects, environments)
  const active = paletteProjects(localProjects(projects))
  const archived = localProjects(projects).filter((candidate) => candidate.archived === true)
  const selected = projects.find((candidate) => candidate.id === projectId) ?? active[0] ?? null
  return (
    <div className='@container'>
      <div className='grid grid-cols-[minmax(0,1fr)] items-start gap-7 @2xl:grid-cols-[288px_minmax(0,1fr)]'>
        <div className='flex flex-col gap-6'>
          <section className='flex flex-col gap-2'>
            <div className='flex items-center justify-between gap-2'>
              <h3 className='label'>
                <Trans>Order in the rail</Trans>
              </h3>
              <Button variant='outline' size='xs' onClick={() => void handleAdd()}>
                <PlusIcon data-icon='inline-start' />
                <Trans>Add project</Trans>
              </Button>
            </div>
            {active.length === 0 ? (
              <Empty className='rounded-sm border border-line py-10'>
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
              <div className='flex flex-col border-t border-line'>
                {active.map((item) => (
                  <ProjectListRow
                    key={item.id}
                    project={item}
                    isSelected={item.id === selected?.id}
                    onOpen={() => openProject(item.id)}
                  />
                ))}
              </div>
            )}
          </section>
          {remote.map(({ environment: { id, name }, projects: group }) => (
            <section key={id} className='flex flex-col gap-2'>
              <h3 className='label'>
                <Trans>On {name}</Trans>
              </h3>
              <div className='flex flex-col border-t border-line'>
                {group.map((item) => (
                  <ProjectListRow
                    key={item.id}
                    project={item}
                    isSelected={item.id === selected?.id}
                    onOpen={() => openProject(item.id)}
                  />
                ))}
              </div>
            </section>
          ))}
          {archived.length > 0 ? (
            <section className='flex flex-col gap-2'>
              <h3 className='label'>
                <Trans>Archived</Trans> · {archived.length}
              </h3>
              <div className='flex flex-col gap-1.5'>
                {archived.map((item) => (
                  <div
                    key={item.id}
                    className={cn(
                      'flex items-center gap-2.5 rounded-sm border border-dashed border-line2 py-1.5 pr-1.5 pl-2.5',
                      item.id === selected?.id && 'border-solid border-foreground/40'
                    )}
                  >
                    <ProjectAvatar project={item} size='sm' />
                    <button
                      type='button'
                      onClick={() => openProject(item.id)}
                      className='min-w-0 flex-1 truncate rounded-sm text-left text-[13px] text-muted-foreground focus-ring'
                    >
                      {item.name}
                    </button>
                    <Button variant='ghost' size='xs' onClick={() => setProjectArchived(item, false)}>
                      <Trans>Restore</Trans>
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
        {!selected ? null : selected.environmentId === undefined ? (
          <ProjectPage key={selected.id} project={selected} onBack={() => openProject(null)} />
        ) : (
          <RemoteProjectPage key={selected.id} project={selected} />
        )}
      </div>
    </div>
  )
}

type ProjectListRowProps = { project: Project; isSelected: boolean; onOpen: () => void }

const ProjectListRow = ({ project, isSelected, onOpen }: ProjectListRowProps) => {
  const { t } = useLingui()
  const threads = useWorkspace(
    (state) => state.threads.filter((thread) => thread.projectId === project.id && thread.archivedAt === null).length
  )

  const { name } = project
  const hidden = isHidden(project)
  const eyeLabel = hidden ? t`Show ${name} in the sidebar` : t`Hide ${name} from the sidebar`
  return (
    <div
      className={cn('relative flex min-h-9 items-center border-b border-line hover:bg-raise', isSelected && 'bg-raise')}
    >
      <button
        type='button'
        onClick={onOpen}
        aria-current={isSelected ? 'true' : undefined}
        title={project.remotePath ?? project.path}
        className='flex min-h-9 min-w-0 flex-1 items-center gap-2.5 pr-1 pl-2.5 text-left focus-ring focus-visible:ring-inset'
      >
        <ProjectAvatar project={project} size='sm' className={cn(hidden && 'opacity-50')} />
        <span
          className={cn('min-w-0 flex-1 truncate text-[13px]', hidden ? 'text-muted-foreground' : 'text-foreground')}
        >
          {name}
        </span>
        {project.pinned ? (
          <span className='label text-fg2'>
            <Trans>Pinned</Trans>
          </span>
        ) : null}
        <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>
          <Plural value={threads} one='# thread' other='# threads' />
        </span>
      </button>
      <IconTooltip label={hidden ? t`Show in sidebar` : t`Hide from sidebar`}>
        <button
          type='button'
          aria-label={eyeLabel}
          onClick={() => setProjectHidden(project, !hidden)}
          className='mr-1.5 icon-action shrink-0 focus-ring'
        >
          {hidden ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </IconTooltip>
    </div>
  )
}
