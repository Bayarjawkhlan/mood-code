import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { AccessNotches } from '@/components/access-notches'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useEnvironments } from '@/features/environments/store'
import { revealInFinder } from '@/features/files/utils'
import { ProjectMemoryGroup } from '@/features/memory/components/project-memory-group'
import { ModelPicker } from '@/features/models/components/model-picker'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { ProjectScriptsSection } from '@/features/scripts/components/project-scripts-section'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { setProjectHidden } from '@/features/sidebar/utils'
import { ClearHistoryButton } from '@/features/terminal/components/clear-history-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { RemoveProjectDialog } from '@/features/workspace/components/remove-project-dialog'
import { PROJECT_COLORS, PROJECT_ICONS } from '@/features/workspace/constants'
import { isHidden } from '@/features/workspace/hidden'
import { cleanProjectName, defaultsWithAccess, defaultsWithModel } from '@/features/workspace/project-rules'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import {
  changeProjectImage,
  chooseProjectIcon,
  cleanInitials,
  detectProjectIcon,
  projectColor,
  projectInitials,
  projectTileStyle,
  removeProjectImage,
  setProjectArchived
} from '@/features/workspace/utils'
import { ProjectWorktreesGroup } from '@/features/worktrees/components/project-worktrees-group'
import { useTranslate } from '@/lib/i18n'
import type { Access } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CheckIcon, FolderOpenIcon, ImageIcon, ScanSearchIcon, ShapesIcon, XIcon } from 'lucide-react'
import { ACCESS_OPTIONS } from '../constants'
import { useSettings } from '../store'
import { SettingsGroupHeading, SettingsRowFrame } from './settings-card'

type ProjectPageProps = { project: Project; onBack: () => void }

const ProjectTitle = ({ project }: { project: Project }) => (
  <div className='flex items-center gap-3'>
    <ProjectAvatar project={project} size='lg' />
    <div className='flex min-w-0 flex-col'>
      <span className='truncate text-[17px] font-semibold text-foreground'>{project.name}</span>
      <span className='truncate font-mono text-xs text-muted-foreground'>{project.remotePath ?? project.path}</span>
    </div>
  </div>
)

const ShowInSidebarRow = ({ id, project }: { id: string; project: Project }) => {
  const { t } = useLingui()

  return (
    <SettingsRowFrame
      id={id}
      title={t`Show in sidebar`}
      description={t`Off moves it to Hidden projects at the bottom of the sidebar. Its threads and agents keep running.`}
    >
      <Switch
        id={id}
        aria-describedby={`${id}-description`}
        checked={!isHidden(project)}
        onCheckedChange={(shown) => setProjectHidden(project, !shown)}
      />
    </SettingsRowFrame>
  )
}

// The rest of a remote project's settings belong to its own computer.
export const RemoteProjectPage = ({ project }: { project: Project }) => {
  const { t } = useLingui()
  const environments = useEnvironments((state) => state.environments)

  const computer = environments.find((environment) => environment.id === project.environmentId)?.name
  return (
    <div className='flex min-w-0 flex-col gap-8'>
      <ProjectTitle project={project} />
      <Group title={t`Project`}>
        <ShowInSidebarRow id='project-show' project={project} />
      </Group>
      <p className='text-xs text-muted-foreground'>
        {computer ? (
          <Trans>Change its other settings in Mood Code on {computer}.</Trans>
        ) : (
          <Trans>Change its other settings in Mood Code on that computer.</Trans>
        )}
      </p>
    </div>
  )
}

export const ProjectPage = ({ project, onBack }: ProjectPageProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const updateProject = useWorkspace((state) => state.updateProject)
  const lastChoice = useProviders((state) => state.lastChoice)
  const defaultAccess = useSettings((state) => state.access)

  const [isRemoving, setIsRemoving] = useState(false)

  // The picker also saves its pick as the global last choice; a project default must leave that alone.
  const handleModelChange = (choice: ModelChoice) => {
    useProviders.setState({ lastChoice })
    updateProject(project.id, { threadDefaults: defaultsWithModel(project, choice) })
  }

  const handleAccessChange = (value: string) => {
    const access = ACCESS_OPTIONS.find((option) => option.id === value)?.id
    if (access) updateProject(project.id, { threadDefaults: defaultsWithAccess(project, access) })
  }

  const defaults = project.threadDefaults ?? null
  const hasEnvironments = useEnvironments((state) => state.environments.length > 0)
  const access: Access = defaults?.access ?? defaultAccess
  const hasImage = project.image !== null || (project.icon ?? null) !== null
  const id = (name: string) => `project-${name}`
  return (
    <div className='flex min-w-0 flex-col gap-8'>
      <ProjectTitle project={project} />

      <Group title={t`Project`}>
        <ShowInSidebarRow id={id('show')} project={project} />
        <SettingsRowFrame id={id('name')} title={t`Name`} description={t`Shown in the thread list and the pickers.`}>
          <ProjectNameInput key={project.id} id={id('name')} project={project} />
        </SettingsRowFrame>
        <SettingsRowFrame
          id={id('initials')}
          title={t`Short name`}
          description={
            hasImage
              ? t`One to three letters, shown when the project has no image or icon.`
              : t`One to three letters on the project’s tile. Clear it to use the name’s initials.`
          }
        >
          <ProjectInitialsInput key={project.id} id={id('initials')} project={project} />
        </SettingsRowFrame>
        <SettingsRowFrame
          id={id('color')}
          title={t`Colour`}
          description={
            hasImage ? t`The tile’s colour when the project has no image.` : t`The colour of the project’s tile.`
          }
        >
          <ProjectColorSwatches id={id('color')} project={project} />
        </SettingsRowFrame>
        <SettingsRowFrame
          id={id('icon')}
          title={t`Icon`}
          description={t`A favicon, app icon or logo found in the folder, or one you pick; else the short name.`}
        >
          <ProjectIconControl id={id('icon')} project={project} />
        </SettingsRowFrame>
        <SettingsRowFrame id={id('pin')} title={t`Pin`} description={t`Keep it at the top of the project pickers.`}>
          <Switch
            id={id('pin')}
            aria-describedby={`${id('pin')}-description`}
            checked={project.pinned}
            onCheckedChange={(pinned) => updateProject(project.id, { pinned })}
          />
        </SettingsRowFrame>
        <SettingsRowFrame
          id={id('archive')}
          title={t`Archive`}
          description={t`Hide it from the pickers and the thread list filter. Its threads are kept.`}
        >
          <Switch
            id={id('archive')}
            aria-describedby={`${id('archive')}-description`}
            checked={project.archived === true}
            onCheckedChange={(archived) => setProjectArchived(project, archived)}
          />
        </SettingsRowFrame>
      </Group>

      <Group title={t`New threads`}>
        <SettingsRowFrame
          id={id('model')}
          title={t`Agent and model`}
          description={defaults ? t`New threads in this project start here.` : t`Follows the last model you picked.`}
        >
          <div className='flex items-center gap-1'>
            {defaults ? (
              <Button
                variant='ghost'
                size='xs'
                onClick={() => updateProject(project.id, { threadDefaults: null })}
                className='text-muted-foreground'
              >
                <Trans>Reset</Trans>
              </Button>
            ) : null}
            <ModelPicker value={defaults} onChange={handleModelChange} className='border' />
          </div>
        </SettingsRowFrame>
        <SettingsRowFrame
          id={id('access')}
          title={t`Access level`}
          description={
            defaults ? t`How much a new thread’s agent may do without asking.` : t`Follows Settings → Agents.`
          }
        >
          <Select value={access} onValueChange={handleAccessChange}>
            <SelectTrigger
              id={id('access')}
              aria-describedby={`${id('access')}-description`}
              className='w-44 text-[13px]'
            >
              <SelectValue>
                <span className='flex items-center gap-2'>
                  <AccessNotches
                    level={Math.max(
                      0,
                      ACCESS_OPTIONS.findIndex((option) => option.id === access)
                    )}
                  />
                  {translate(ACCESS_OPTIONS.find((option) => option.id === access)?.label ?? '')}
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent position='popper' align='end' className='w-72'>
              <SelectGroup>
                {ACCESS_OPTIONS.map((option) => (
                  <SelectItem key={option.id} value={option.id} className='py-1.5'>
                    <span className='flex flex-col items-start gap-0.5'>
                      <span className='text-[13px]'>{translate(option.label)}</span>
                      <span className='text-xs text-muted-foreground'>{translate(option.description)}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsRowFrame>
        {hasEnvironments && project.environmentId === undefined ? (
          <SettingsRowFrame
            id={id('env-files')}
            title={t`Send .env files to environments`}
            description={t`When a thread runs on another computer, its copy of the project includes .env files.`}
          >
            <Switch
              id={id('env-files')}
              aria-describedby={`${id('env-files')}-description`}
              checked={project.syncEnvFiles === true}
              onCheckedChange={(syncEnvFiles) => updateProject(project.id, { syncEnvFiles })}
            />
          </SettingsRowFrame>
        ) : null}
      </Group>

      <Group title={t`AI suggestions`}>
        <SettingsRowFrame
          id={id('suggestions')}
          title={t`Suggest code in this project`}
          description={t`Off, no code from this project’s files or its worktrees is sent for suggestions in the editor.`}
        >
          <Switch
            id={id('suggestions')}
            aria-describedby={`${id('suggestions')}-description`}
            checked={project.codeSuggestions !== false}
            onCheckedChange={(codeSuggestions) => updateProject(project.id, { codeSuggestions })}
          />
        </SettingsRowFrame>
      </Group>

      <ProjectMemoryGroup project={project} />

      {project.environmentId === undefined ? <ProjectWorktreesGroup project={project} /> : null}

      <section className='flex flex-col gap-2'>
        <h3 className='label'>
          <Trans>Scripts</Trans>
        </h3>
        <ProjectScriptsSection projectId={project.id} />
      </section>

      <Group title={t`Folder`}>
        <SettingsRowFrame
          id={id('folder')}
          title={t`Location`}
          description={<span className='font-mono'>{project.path}</span>}
        >
          <Button
            id={id('folder')}
            aria-describedby={`${id('folder')}-description`}
            variant='outline'
            size='sm'
            onClick={() => revealInFinder(project.path)}
          >
            <FolderOpenIcon data-icon='inline-start' />
            <Trans>Reveal in Finder</Trans>
          </Button>
        </SettingsRowFrame>
        <SettingsRowFrame
          id={id('history')}
          title={t`Clear terminal history`}
          description={t`Forget the commands run in Mood Code’s terminals in this project.`}
        >
          <ClearHistoryButton
            id={id('history')}
            describedBy={`${id('history')}-description`}
            scope={project.path}
            projectName={project.name}
          />
        </SettingsRowFrame>
      </Group>

      <Group title={t`Danger zone`}>
        <SettingsRowFrame
          id={id('remove')}
          title={t`Remove project`}
          description={t`Removes the project and its threads from Mood Code. The folder and its files stay on disk.`}
        >
          <Button
            id={id('remove')}
            aria-describedby={`${id('remove')}-description`}
            variant='destructive'
            size='sm'
            onClick={() => setIsRemoving(true)}
          >
            <Trans>Remove…</Trans>
          </Button>
        </SettingsRowFrame>
      </Group>

      <RemoveProjectDialog
        project={isRemoving ? project : null}
        onClose={() => setIsRemoving(false)}
        onRemoved={onBack}
      />
    </div>
  )
}

type GroupProps = { title: string; children: ReactNode }

const Group = ({ title, children }: GroupProps) => (
  <section className='flex flex-col'>
    <SettingsGroupHeading>{title}</SettingsGroupHeading>
    <div className='settings-rows'>{children}</div>
  </section>
)

type ProjectNameInputProps = { id: string; project: Project }

const ProjectNameInput = ({ id, project }: ProjectNameInputProps) => {
  const updateProject = useWorkspace((state) => state.updateProject)

  const [name, setName] = useState(project.name)

  const handleCommit = () => {
    const next = cleanProjectName(name)
    if (next !== null && next !== project.name) updateProject(project.id, { name: next })
    else setName(project.name)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') event.currentTarget.blur()
    if (event.key === 'Escape' && name !== project.name) {
      event.preventDefault()
      event.stopPropagation()
      setName(project.name)
    }
  }

  return (
    <Input
      id={id}
      aria-describedby={`${id}-description`}
      value={name}
      onChange={(event) => setName(event.target.value)}
      onBlur={handleCommit}
      onKeyDown={handleKeyDown}
      spellCheck={false}
      autoComplete='off'
      className='w-52 md:text-[13px]'
    />
  )
}

type ProjectInitialsInputProps = { id: string; project: Project }

const ProjectInitialsInput = ({ id, project }: ProjectInitialsInputProps) => {
  const updateProject = useWorkspace((state) => state.updateProject)

  const [text, setText] = useState(project.initials ?? '')
  const [focusedValue, setFocusedValue] = useState<string | null>(null)

  const save = (value: string) => {
    setText(value)
    updateProject(project.id, { initials: value === '' ? null : value })
  }

  const isEdited = focusedValue !== null && text !== focusedValue

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => save(cleanInitials(event.target.value))

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') event.currentTarget.blur()
    if (event.key === 'Escape' && isEdited) {
      event.preventDefault()
      event.stopPropagation()
      save(focusedValue ?? '')
    }
  }

  return (
    <div className='flex items-center gap-2'>
      <ProjectAvatar project={project} size='lg' showInitials />
      <Input
        id={id}
        aria-describedby={`${id}-description`}
        value={text}
        placeholder={projectInitials(project.name)}
        onChange={handleChange}
        onFocus={() => setFocusedValue(text)}
        onBlur={() => setFocusedValue(null)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
        autoComplete='off'
        className='w-20 text-center md:text-[13px]'
      />
    </div>
  )
}

type ProjectColorSwatchesProps = { id: string; project: Project }

const ProjectColorSwatches = ({ id, project }: ProjectColorSwatchesProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const updateProject = useWorkspace((state) => state.updateProject)

  const current = projectColor(project).id
  return (
    <div
      id={id}
      role='radiogroup'
      aria-label={t`Colour`}
      aria-describedby={`${id}-description`}
      className='grid grid-cols-6 gap-1.5'
    >
      {PROJECT_COLORS.map((color) => (
        <IconTooltip key={color.id} label={translate(color.label)}>
          <button
            type='button'
            role='radio'
            aria-checked={current === color.id}
            aria-label={translate(color.label)}
            onClick={() => updateProject(project.id, { color: color.id })}
            style={projectTileStyle(color)}
            className={cn(
              'flex size-6 items-center justify-center rounded-md focus-ring',
              current === color.id && 'ring-2 ring-foreground/70 ring-offset-2 ring-offset-card'
            )}
          >
            {current === color.id ? <CheckIcon className='size-3.5' strokeWidth={3} /> : null}
          </button>
        </IconTooltip>
      ))}
    </div>
  )
}

type ProjectIconControlProps = { id: string; project: Project }

const ProjectIconControl = ({ id, project }: ProjectIconControlProps) => {
  const translate = useTranslate()
  const [isPicking, setIsPicking] = useState(false)

  const handlePick = (icon: (typeof PROJECT_ICONS)[number]['id']) => {
    chooseProjectIcon(project, icon)
    setIsPicking(false)
  }

  const hasImage = project.image !== null || (project.icon ?? null) !== null
  return (
    <div id={id} aria-describedby={`${id}-description`} className='flex flex-wrap items-center justify-end gap-1'>
      <Button variant='ghost' size='sm' onClick={() => void detectProjectIcon(project)}>
        <ScanSearchIcon data-icon='inline-start' />
        <Trans>Detect icon again</Trans>
      </Button>
      <Popover open={isPicking} onOpenChange={setIsPicking}>
        <PopoverTrigger asChild>
          <Button variant='ghost' size='sm'>
            <ShapesIcon data-icon='inline-start' />
            <Trans>Choose icon</Trans>
          </Button>
        </PopoverTrigger>
        <PopoverContent align='end' className='grid w-auto grid-cols-4 gap-1 p-2'>
          {PROJECT_ICONS.map((option) => {
            const Icon = option.icon
            return (
              <IconTooltip key={option.id} label={translate(option.label)}>
                <button
                  type='button'
                  aria-label={translate(option.label)}
                  aria-pressed={project.icon === option.id}
                  onClick={() => handlePick(option.id)}
                  className={cn(
                    'flex size-9 items-center justify-center rounded-md text-muted-foreground focus-ring hover:bg-accent hover:text-foreground',
                    project.icon === option.id && 'bg-accent text-foreground'
                  )}
                >
                  <Icon className='size-4' />
                </button>
              </IconTooltip>
            )
          })}
        </PopoverContent>
      </Popover>
      <Button variant='ghost' size='sm' onClick={() => void changeProjectImage(project)}>
        <ImageIcon data-icon='inline-start' />
        <Trans>Choose file…</Trans>
      </Button>
      {hasImage ? (
        <Button variant='ghost' size='sm' onClick={() => void removeProjectImage(project)}>
          <XIcon data-icon='inline-start' />
          <Trans>Remove</Trans>
        </Button>
      ) : null}
    </div>
  )
}
