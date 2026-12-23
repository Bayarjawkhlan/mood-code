import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useSettings } from '@/features/settings/store'
import { PageHeader } from '@/features/shell/components/page-header'
import { IconButton, IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import {
  ChevronDownIcon,
  CoffeeIcon,
  EllipsisIcon,
  LayersIcon,
  ListIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  SquareKanbanIcon,
  XIcon
} from 'lucide-react'
import { useJobDialogs } from '../dialogs'
import { openIssuePicker } from '../issues'
import { useJobs } from '../store'
import { useOnBattery } from '../use-battery'
import { defaultProjectId, openNewJob } from '../utils'
import { FactorySwitch } from './factory-switch'
import { ProjectSelect } from './project-select'

type JobsHeaderProps = { running: number; needsYou: number }

export const JobsHeader = ({ running, needsYou }: JobsHeaderProps) => {
  const { t } = useLingui()
  const total = useJobs((state) => state.jobs.length)
  const layout = useJobs((state) => state.layout)
  const setLayout = useJobs((state) => state.setLayout)
  const search = useJobs((state) => state.search)
  const setSearch = useJobs((state) => state.setSearch)
  const projectFilter = useJobs((state) => state.projectFilter)
  const setProjectFilter = useJobs((state) => state.setProjectFilter)
  const showsThreads = useJobs((state) => state.showsThreads)
  const setShowsThreads = useJobs((state) => state.setShowsThreads)
  const breakdownState = useJobs(({ breakdown }) =>
    breakdown === null ? 'none' : breakdown.jobs === null && breakdown.problem === null ? 'waiting' : 'ready'
  )
  const setBreakingDown = useJobDialogs((state) => state.setBreakingDown)
  const setRecipesOpen = useJobDialogs((state) => state.setRecipesOpen)
  const setInsightOpen = useJobDialogs((state) => state.setInsightOpen)
  const setCheckFor = useJobDialogs((state) => state.setCheckFor)
  const setLandAsk = useJobDialogs((state) => state.setLandAsk)
  const projects = useWorkspace((state) => state.projects)

  const keepAwake = useSettings((state) => state.keepAwake)
  const update = useSettings((state) => state.update)
  const isOnBattery = useOnBattery(keepAwake)

  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))

  const checkProjectId = defaultProjectId()
  const project = projects.find((candidate) => candidate.id === projectFilter) ?? null
  const ownProject = projects.find((candidate) => candidate.id === checkProjectId)
  return (
    <PageHeader className='flex-wrap gap-x-3 gap-y-2 px-5'>
      <div className='flex min-w-36 flex-1 flex-col'>
        <h1 className='text-lg leading-6 font-semibold text-foreground'>
          <Trans>Jobs</Trans>
        </h1>
        <p className='truncate font-mono text-[11.5px] text-muted-foreground'>
          <Plural value={total} one='# job' other='# jobs' />
          {needsYou === 0 ? null : (
            <>
              {' · '}
              <span className='text-warn'>
                <Plural value={needsYou} one='# needs you' other='# need you' />
              </span>
            </>
          )}
          {' · '}
          <Plural value={running} one='# running' other='# running' />
          {keepAwake ? (
            <>
              {' · '}
              {isOnBattery ? (
                <span
                  className='text-warn'
                  title={t`It still sleeps when its lid is closed, and an empty battery stops everything.`}
                >
                  <Trans>stays awake on battery</Trans>
                </span>
              ) : (
                <Trans>stays awake</Trans>
              )}
            </>
          ) : null}
        </p>
      </div>
      <div className='flex min-w-0 items-center gap-1.5'>
        <label className='flex h-7 w-28 min-w-0 items-center gap-1.5 input-field px-2 focus-within:w-48 motion-safe:transition-[width]'>
          <SearchIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
          <input
            value={search}
            aria-label={t`Search jobs`}
            placeholder={t`Search`}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || search === '') return
              event.preventDefault()
              setSearch('')
            }}
            className='min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground'
          />
          {search === '' ? null : (
            <button type='button' aria-label={t`Clear search`} onClick={() => setSearch('')} className='focus-ring'>
              <XIcon className='size-3 text-muted-foreground' />
            </button>
          )}
        </label>
        <ProjectSelect
          value={projectFilter}
          onChange={setProjectFilter}
          all={{ label: t`All projects`, onSelect: () => setProjectFilter(null) }}
          trigger={
            <Button variant='outline' size='sm' aria-label={t`Project filter`} className='max-w-40'>
              {project ? <ProjectAvatar project={project} size='sm' /> : <LayersIcon />}
              <span className='truncate'>{project?.name ?? t`All projects`}</span>
              <ChevronDownIcon data-icon='inline-end' />
            </Button>
          }
        />
        <IconButton
          label={layout === 'board' ? t`Show as a list` : t`Show as a board`}
          onClick={() => setLayout(layout === 'board' ? 'list' : 'board')}
        >
          {layout === 'board' ? <ListIcon /> : <SquareKanbanIcon />}
        </IconButton>
        <DropdownMenu>
          <IconTooltip label={t`More`}>
            <DropdownMenuTrigger asChild>
              <Button variant='ghost' size='icon-sm' aria-label={t`More`} className='text-muted-foreground'>
                <EllipsisIcon />
              </Button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align='end' className='min-w-60'>
            <DropdownMenuCheckboxItem checked={showsThreads} onCheckedChange={setShowsThreads}>
              <Trans>Show every thread</Trans>
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            {isGithubOn && ownProject ? (
              <DropdownMenuItem onSelect={() => void openIssuePicker(ownProject)}>
                <Trans>Add from the issues of {ownProject.name}…</Trans>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={() => setRecipesOpen(true)}>
              <Trans>Recipes…</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={checkProjectId === null} onSelect={() => setCheckFor(checkProjectId)}>
              <Trans>Check commands…</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={checkProjectId === null}
              onSelect={() => checkProjectId !== null && setLandAsk({ kind: 'rules', projectId: checkProjectId })}
            >
              <Trans>When a job is finished…</Trans>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setInsightOpen(true)}>
              <Trans>How the jobs went…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton
          label={t`Keep this Mac awake while agents work or a job is planned within 12 hours`}
          aria-pressed={keepAwake}
          onClick={() => update({ keepAwake: !keepAwake })}
          isActive={keepAwake}
        >
          {keepAwake ? <CoffeeIcon /> : <MoonIcon />}
        </IconButton>
        <FactorySwitch />
        <Button size='sm' variant='outline' onClick={() => setBreakingDown(true)}>
          {breakdownState === 'waiting' ? (
            <StatusRing state='working' className='size-3' />
          ) : breakdownState === 'ready' ? (
            <span role='img' aria-label={t`A list is ready to look at`} className='size-1.5 rounded-full bg-warn' />
          ) : null}
          <Trans>Break down…</Trans>
        </Button>
        <Button size='sm' onClick={() => openNewJob()}>
          <PlusIcon data-icon='inline-start' />
          <Trans>New job</Trans>
        </Button>
      </div>
    </PageHeader>
  )
}
