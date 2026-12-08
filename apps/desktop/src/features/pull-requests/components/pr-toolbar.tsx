import { Trans, useLingui } from '@lingui/react/macro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import type { PrSort, PrStateFilter, PrView } from '@/lib/ipc'
import { ArrowDownUpIcon, FilterIcon, RefreshCwIcon, SearchIcon } from 'lucide-react'
import { DEFAULT_FILTERS, SORT_OPTIONS, STATE_OPTIONS, VIEW_OPTIONS } from '../constants'
import type { PrFilters, ProjectRepo } from '../types'

type PrToolbarProps = {
  search: string
  filters: PrFilters
  repos: Array<ProjectRepo>
  isLoading: boolean
  onSearch: (search: string) => void
  onFilters: (patch: Partial<PrFilters>) => void
  onRefresh: () => void
}

export const PrToolbar = ({ search, filters, repos, isLoading, onSearch, onFilters, onRefresh }: PrToolbarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const projects = useWorkspace((state) => state.projects)

  const handleToggleProject = (projectId: string, isShown: boolean) =>
    onFilters({
      hiddenProjects: isShown
        ? filters.hiddenProjects.filter((id) => id !== projectId)
        : [...filters.hiddenProjects, projectId]
    })

  const projectIds = [...new Set(repos.map((repo) => repo.projectId))]
  const repoProjects = projects.filter((project) => projectIds.includes(project.id))
  const hasStateFilter = filters.view === 'mine' || filters.view === 'reviewRequested'
  const activeFilters =
    filters.hiddenProjects.length + (hasStateFilter && filters.state !== DEFAULT_FILTERS.state ? 1 : 0)
  const sortOption = SORT_OPTIONS.find((option) => option.id === filters.sort)
  const sortLabel = sortOption ? translate(sortOption.label) : t`Sort`
  return (
    <div className='flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2'>
      <InputGroup className='h-8 max-w-md min-w-56 flex-1'>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          autoFocus
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={t`Search pull requests, or label:bug`}
          aria-label={t`Search pull requests`}
          spellCheck={false}
        />
      </InputGroup>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size='sm' variant='outline'>
            <ArrowDownUpIcon />
            {sortLabel}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='start' className='min-w-44'>
          <DropdownMenuRadioGroup value={filters.sort} onValueChange={(value) => onFilters({ sort: value as PrSort })}>
            {SORT_OPTIONS.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id}>
                {translate(option.label)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Popover>
        <PopoverTrigger asChild>
          <Button size='sm' variant='outline'>
            <FilterIcon />
            <Trans>Filters</Trans>
            {activeFilters > 0 ? (
              <Badge variant='secondary' className='h-4 min-w-4 px-1 text-[10px] tabular-nums'>
                {activeFilters}
              </Badge>
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align='start' className='flex w-72 flex-col gap-3 p-3'>
          <div className='flex flex-col gap-1.5'>
            <span className='text-xs font-medium text-muted-foreground'>
              <Trans>State</Trans>
            </span>
            <ToggleGroup
              type='single'
              variant='outline'
              size='sm'
              value={filters.state}
              disabled={!hasStateFilter}
              onValueChange={(value) => (value ? onFilters({ state: value as PrStateFilter }) : null)}
              aria-label={t`State`}
              className='w-full'
            >
              {STATE_OPTIONS.map((option) => (
                <ToggleGroupItem key={option.id} value={option.id} className='flex-1 px-1 text-xs'>
                  {translate(option.label)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <div className='flex flex-col gap-2'>
            <span className='text-xs font-medium text-muted-foreground'>
              <Trans>Projects</Trans>
            </span>
            {repoProjects.map((project) => (
              <Label key={project.id} className='gap-2 font-normal'>
                <Checkbox
                  checked={!filters.hiddenProjects.includes(project.id)}
                  onCheckedChange={(checked) => handleToggleProject(project.id, checked === true)}
                />
                <ProjectAvatar project={project} size='sm' />
                <span className='min-w-0 truncate'>{project.name}</span>
              </Label>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <ToggleGroup
        type='single'
        variant='outline'
        size='sm'
        value={filters.view}
        onValueChange={(value) => (value ? onFilters({ view: value as PrView }) : null)}
        aria-label={t`Views`}
      >
        {VIEW_OPTIONS.map((option) => (
          <ToggleGroupItem key={option.id} value={option.id} className='px-2.5 text-xs'>
            {translate(option.label)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <IconTooltip label={t`Refresh`}>
        <Button
          size='icon-sm'
          variant='ghost'
          aria-label={t`Refresh pull requests`}
          disabled={isLoading}
          onClick={onRefresh}
          className='ml-auto'
        >
          <RefreshCwIcon className={isLoading ? 'animate-spin' : undefined} />
        </Button>
      </IconTooltip>
    </div>
  )
}
