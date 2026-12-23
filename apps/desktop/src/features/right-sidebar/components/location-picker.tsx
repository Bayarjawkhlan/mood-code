import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { StatusRing } from '@/components/status-ring'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { BotAvatar } from '@/features/bots/components/bot-avatar'
import { faceFromName, faceOf } from '@/features/bots/faces'
import { useBots } from '@/features/bots/store'
import { useEnvironments } from '@/features/environments/store'
import { isConnected, remoteProjectGroups } from '@/features/environments/utils'
import { useCheckoutInfo } from '@/features/git/utils'
import { projectItemValue, threadRingState } from '@/features/sidebar/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { locationKeyOf, useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation, LocationKey, Project } from '@/features/workspace/types'
import { localProjects, paletteProjects, pickProjectFolder, useScratchLocation } from '@/features/workspace/utils'
import { useBranches } from '@/features/worktrees/utils'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from 'lucide-react'
import { compactPath, locationMode, projectWorktrees, useHomeFolder } from '../utils'
import type { ProjectWorktree } from '../utils'

const NO_PROJECT_ITEM = 'no project scratch folder'
const MORE_WORKTREES_ITEM = 'more worktrees'

export const LocationPicker = ({ location }: { location: ActiveLocation | null }) => {
  const { t } = useLingui()

  const isPinned = useWorkspace((state) => state.locationPinned)
  const checkout = useCheckoutInfo(location?.root ?? null)

  const [isOpen, setIsOpen] = useState(false)

  const mode = location ? locationMode(location, isPinned) : null
  const branch = location?.branch ?? checkout.branch
  const subtitle =
    mode === 'pinned'
      ? t`Pinned here`
      : mode === 'worktree'
        ? t`Worktree of this thread · follows the active thread`
        : mode === 'projectFolder'
          ? t`Project folder · follows the active thread`
          : t`Pick a project or worktree`
  const projectName = location?.name ?? t`none`
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <button
          type='button'
          aria-label={t`Location: ${projectName}. Change project or worktree`}
          title={location?.project?.remotePath ?? location?.root}
          className='flex min-h-11 w-full min-w-0 items-center gap-2 rounded-[3px] border border-line px-2 py-1.5 text-left focus-ring hover:bg-sidebar-accent aria-expanded:border-line2 aria-expanded:bg-sidebar-accent'
        >
          <ProjectAvatar project={location?.project ?? null} size='md' />
          <span className='flex min-w-0 flex-1 flex-col'>
            <span className='flex min-w-0 items-baseline gap-1.5'>
              <span className='shrink-0 truncate text-[13px] font-medium text-foreground'>
                {location?.name ?? t`Choose a project`}
              </span>
              {branch ? (
                <span className='min-w-0 truncate font-mono text-[11.5px] text-muted-foreground'>{branch}</span>
              ) : null}
            </span>
            <span className='text-[11px] leading-4 text-muted-foreground'>{subtitle}</span>
          </span>
          <ChevronDownIcon className='size-3.5 shrink-0 text-muted-foreground' />
        </button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-(--radix-popover-trigger-width) min-w-72 p-0'>
        <LocationList location={location} onDone={() => setIsOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}

const LocationList = ({ location, onDone }: { location: ActiveLocation | null; onDone: () => void }) => {
  const { t } = useLingui()

  const projects = useWorkspace((state) => state.projects)
  const threads = useWorkspace((state) => state.threads)
  const activeThreadId = useWorkspace((state) => state.viewingThreadId)
  const pinLocation = useWorkspace((state) => state.pinLocation)
  const followThread = useWorkspace((state) => state.followThread)
  const bots = useBots((state) => state.bots)
  const environments = useEnvironments((state) => state.environments)
  const scratchPath = useScratchLocation()
  const home = useHomeFolder()

  const [search, setSearch] = useState('')
  const [isUnfolded, setIsUnfolded] = useState(false)

  const project = location?.project?.environmentId === undefined ? (location?.project ?? null) : null
  const folderBranches = useBranches(project?.path ?? null)

  const activeThread = threads.find((thread) => thread.id === activeThreadId) ?? null
  const activeKey = activeThread ? locationKeyOf(activeThread) : null

  const handleChoose = (key: LocationKey) => {
    if (activeThread && key === activeKey) followThread(activeThread.id)
    else pinLocation(key)
    onDone()
  }

  const handleAddProject = async () => {
    onDone()
    const added = await pickProjectFolder()
    if (added) pinLocation(added.id)
  }

  const worktrees = project ? projectWorktrees(project, threads, activeThreadId) : []
  const isInUse = ({ key }: ProjectWorktree) => key === activeKey || key === location?.key
  const folded = worktrees.filter((worktree) => !isInUse(worktree))
  const isSearching = search.trim() !== ''
  const others = paletteProjects(localProjects(projects)).filter((item) => item.id !== project?.id)
  const isScratch = location !== null && location.project === null

  const projectRow = (item: Project, branch: string | null = null) => (
    <CommandItem
      key={item.id}
      value={projectItemValue(item)}
      keywords={[t`Project folder`]}
      title={item.path}
      data-checked={location?.key === item.id}
      onSelect={() => handleChoose(item.id)}
      className='items-start gap-2'
    >
      <ProjectAvatar project={item} size='sm' className='mt-0.5' />
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='flex min-w-0 items-baseline gap-1.5'>
          <span className={cn('truncate', branch !== null && 'max-w-[60%] shrink-0')}>{item.name}</span>
          {branch === null ? null : (
            <span className='min-w-0 truncate font-mono text-[11px] text-muted-foreground'>{branch}</span>
          )}
        </span>
        <span className='truncate font-mono text-[11px] text-muted-foreground'>{compactPath(item.path, home)}</span>
      </span>
    </CommandItem>
  )

  const worktreeRow = ({ key, path, branch, thread, botId }: ProjectWorktree) => {
    const isActive = thread.id === activeThreadId
    const bot = bots.find((candidate) => candidate.id === botId)
    const botName = bot?.name ?? null
    const { title } = thread
    const note = isActive ? t`this thread` : botName ? `${botName} · ${title}` : title
    return (
      <CommandItem
        key={key}
        value={`${branch} ${title} ${path}`}
        data-checked={location?.key === key}
        onSelect={() => handleChoose(key)}
        className='items-start gap-2 pl-6'
      >
        {botId === null ? (
          <StatusRing state={threadRingState(thread, false)} className='mt-0.5 size-3.5' />
        ) : (
          <BotAvatar face={bot ? faceOf(bot) : faceFromName(title)} className='mt-0.5' />
        )}
        <span className='flex min-w-0 flex-1 flex-col'>
          <span className='flex min-w-0 items-baseline gap-1.5'>
            <span className='min-w-0 truncate font-mono text-[12px]'>{branch}</span>
            <span
              className={cn('truncate text-[11px] text-muted-foreground', isActive ? 'shrink-0' : 'min-w-8 shrink-[2]')}
            >
              {note}
            </span>
          </span>
          <span className='truncate font-mono text-[11px] text-muted-foreground'>{compactPath(path, home)}</span>
        </span>
      </CommandItem>
    )
  }

  return (
    <Command>
      <CommandInput value={search} onValueChange={setSearch} placeholder={t`Switch project or worktree…`} />
      <CommandList className='max-h-96'>
        <CommandEmpty>
          <Trans>No project or worktree matches.</Trans>
        </CommandEmpty>
        {project ? (
          <CommandGroup>
            {projectRow(project, folderBranches?.current ?? null)}
            {worktrees.filter(isInUse).map(worktreeRow)}
            {folded.length > 0 && !isSearching ? (
              <CommandItem
                value={MORE_WORKTREES_ITEM}
                // Keeps the keyboard in the search field after a click.
                onMouseDown={(event) => event.preventDefault()}
                onSelect={() => setIsUnfolded(!isUnfolded)}
                className='gap-2 pl-6 text-[12px] text-muted-foreground'
              >
                <ChevronRightIcon className={cn('size-3.5 transition-transform', isUnfolded && 'rotate-90')} />
                {worktrees.length === folded.length ? (
                  <Plural value={folded.length} one='# worktree' other='# worktrees' />
                ) : (
                  <Plural value={folded.length} one='# more worktree' other='# more worktrees' />
                )}
              </CommandItem>
            ) : null}
            {isUnfolded || isSearching ? folded.map(worktreeRow) : null}
          </CommandGroup>
        ) : null}
        {others.length > 0 ? (
          <CommandGroup heading={project ? t`Other projects` : t`Projects`}>
            {others.map((item) => projectRow(item))}
          </CommandGroup>
        ) : null}
        {remoteProjectGroups(projects, environments).map(({ environment, projects: group }) => (
          <CommandGroup key={environment.id} heading={environment.name}>
            {group.map((item) => (
              <CommandItem
                key={item.id}
                value={`${projectItemValue(item)} ${environment.name}`}
                title={item.remotePath ?? item.path}
                data-checked={location?.key === item.id}
                onSelect={() => handleChoose(item.id)}
                className={cn('gap-2', !isConnected(environment.status) && 'opacity-60')}
              >
                <ProjectAvatar project={item} size='sm' />
                <span className='min-w-0 flex-1 truncate'>{item.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandGroup forceMount className='border-t border-line'>
          <CommandItem
            value={NO_PROJECT_ITEM}
            data-checked={isScratch}
            keywords={[t`No project`]}
            disabled={scratchPath === null}
            title={scratchPath ?? t`Start a thread without a project first`}
            onSelect={() => scratchPath && handleChoose(scratchPath)}
            className='gap-2'
          >
            <ProjectAvatar project={null} size='sm' />
            <span className='min-w-0 flex-1 truncate'>
              <Trans>No project</Trans>
            </span>
          </CommandItem>
          <CommandItem
            value='add project folder'
            keywords={[t`Add project…`]}
            onSelect={() => void handleAddProject()}
            className='gap-2'
          >
            <PlusIcon className='text-muted-foreground' />
            <Trans>Add project…</Trans>
          </CommandItem>
        </CommandGroup>
      </CommandList>
      <p className='border-t border-line px-3 py-2 text-[11px] leading-4 text-muted-foreground'>
        <Trans>Pick another and the sidebar stays there. Git on a thread brings it back to that thread.</Trans>
      </p>
    </Command>
  )
}
