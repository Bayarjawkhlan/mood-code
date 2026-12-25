import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { usePlugins } from '@/features/plugins/store'
import { loadCatalog, refreshStatuses } from '@/features/plugins/utils'
import { SettingsGroupHeading } from '@/features/settings/components/settings-card'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { FolderOpenIcon } from 'lucide-react'
import { COMMON_LANGUAGES } from '../constants'
import { languageState, offeredLanguages } from '../languages'
import { useSetup } from '../store'
import { chooseProject, lookForLanguages, projectOfSetup } from '../utils'
import { LanguageRow } from './language-row'

const NAMED_PROJECTS = 3

export const ProjectStep = () => {
  const { t } = useLingui()
  const projects = useWorkspace((state) => state.projects)
  const projectId = useSetup((state) => state.projectId)
  const scan = useSetup((state) => state.scan)
  const languages = useSetup((state) => state.languages)
  const installing = useSetup((state) => state.installing)
  const catalog = usePlugins((state) => state.catalog)
  const installed = usePlugins((state) => state.installed)
  const statuses = usePlugins((state) => state.statuses)
  const downloads = usePlugins((state) => state.downloads)

  const project = projectOfSetup(projects, projectId)

  useEffect(() => {
    void loadCatalog()
    const setup = useSetup.getState()
    const chosen = projectOfSetup(useWorkspace.getState().projects, setup.projectId)
    if (chosen) void lookForLanguages(chosen)
    // On a new install nobody asked for anything yet, and looking for the tools starts some of them.
    if (setup.isDone || setup.languages !== null) void refreshStatuses([...COMMON_LANGUAGES])
  }, [])

  const handleChoose = () =>
    void chooseProject().catch((error: unknown) =>
      toast.error(t`Could not open the folder picker`, { description: String(error) })
    )

  const others = localProjects(projects).filter((item) => item.archived !== true && item.id !== project?.id)
  const ownScan = project !== null && scan?.folder === project.path ? scan : null
  const found = ownScan?.found ?? null
  const isLooking = project !== null && found === null
  const { plugins, isFromFolder } = offeredLanguages(catalog ?? [], found?.languages ?? [])
  const world = { installed, statuses, downloads, installing }
  const canInstall = plugins.some((plugin) => languageState(plugin, world).kind === 'available')
  const names = others.slice(0, NAMED_PROJECTS).map((item) => item.name)
  const namesText = [...names, ...(others.length > names.length ? ['…'] : [])].join(', ')
  const name = project?.name ?? ''
  return (
    <div className='flex flex-col gap-8'>
      <section className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>Project</Trans>
        </SettingsGroupHeading>
        <div className='flex min-h-16 flex-wrap items-center gap-x-4 gap-y-3 border-b border-line py-3'>
          {project ? <ProjectAvatar project={project} size='lg' /> : null}
          <div className='flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5'>
            <span className='truncate text-[13.5px] font-medium'>
              {project ? project.name : <Trans>No folder chosen</Trans>}
            </span>
            <span className='text-xs leading-4.5 text-muted-foreground'>
              {project ? (
                <span className='wrap-anywhere'>{project.path}</span>
              ) : others.length > 0 ? (
                <Trans>Already added: {namesText}</Trans>
              ) : (
                <Trans>Mood Code reads only the names of its files, to find its languages.</Trans>
              )}
            </span>
          </div>
          <Button variant='outline' onClick={handleChoose}>
            <FolderOpenIcon data-icon='inline-start' />
            {project ? <Trans>Choose another folder…</Trans> : <Trans>Choose a folder…</Trans>}
          </Button>
        </div>
      </section>
      <section className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>Languages</Trans>
        </SettingsGroupHeading>
        <div role='status' className='pt-1 text-[12.5px] leading-5 text-pretty text-muted-foreground'>
          {isLooking ? (
            <span className='flex items-center gap-2'>
              <Spinner className='size-3' />
              <Trans>Looking at the file names in {name}…</Trans>
            </span>
          ) : found === null ? (
            <Trans>Tick what you work with. Nothing is downloaded before you press Install and continue.</Trans>
          ) : ownScan?.isLate ? (
            <Trans>The folder could not be read in time. These are common languages.</Trans>
          ) : !found.readable ? (
            <Trans>Mood Code is not allowed to read this folder. These are common languages.</Trans>
          ) : isFromFolder ? (
            canInstall ? (
              <Trans>Found in {name}. The ticked ones are downloaded when you press Install and continue.</Trans>
            ) : (
              <Trans>Found in {name}.</Trans>
            )
          ) : (
            <Trans>No languages were found in {name}. These are common ones.</Trans>
          )}
          {found !== null && found.readable && !found.complete ? (
            <>
              {' '}
              <Trans>The folder is large, so only a part of it was read.</Trans>
            </>
          ) : null}
        </div>
        {isLooking ? null : (
          <ul className='mt-1 flex flex-col divide-y divide-line border-b border-line'>
            {plugins.map((plugin) => (
              <LanguageRow
                key={plugin.id}
                plugin={plugin}
                state={languageState(plugin, world)}
                isTicked={languages?.includes(plugin.id) ?? false}
              />
            ))}
          </ul>
        )}
        <p className='pt-2 text-xs text-muted-foreground'>
          <Trans>All languages are on the Plugins page.</Trans>
        </p>
      </section>
    </div>
  )
}
