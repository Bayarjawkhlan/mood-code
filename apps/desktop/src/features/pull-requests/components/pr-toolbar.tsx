import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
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
import { useNow } from '@/hooks/use-now'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { PrSort, PrStateFilter, PrView } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowDownUpIcon, FilterIcon, RefreshCwIcon, SearchIcon } from 'lucide-react'
import { DEFAULT_FILTERS, SORT_OPTIONS, STATE_OPTIONS, VIEW_OPTIONS } from '../constants'
import type { PrFilters, ProjectRepo } from '../types'

const AGE_TICK_MS = 10_000

const activeFilterCount = (filters: PrFilters) => {
  const hasStateFilter = filters.view === 'mine' || filters.view === 'reviewRequested'
  return filters.hiddenProjects.length + (hasStateFilter && filters.state !== DEFAULT_FILTERS.state ? 1 : 0)
}

type PrToolbarProps = {
  search: string
  filters: PrFilters
  repos: Array<ProjectRepo>
  isLoading: boolean
  fetchedAt: number | null
  onSearch: (search: string) => void
  onFilters: (patch: Partial<PrFilters>) => void
  onRefresh: () => void
}

export const PrToolbar = ({
  search,
  filters,
  repos,
  isLoading,
  fetchedAt,
  onSearch,
  onFilters,
  onRefresh
}: PrToolbarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()
  const now = useNow(AGE_TICK_MS)

  const activeFilters = activeFilterCount(filters)
  const sortOption = SORT_OPTIONS.find((option) => option.id === filters.sort)
  const sortLabel = sortOption ? translate(sortOption.label) : t`Sort`
  const age = fetchedAt === null ? null : timeAgo(fetchedAt, Math.max(now, fetchedAt))
  return (
    <div className='flex shrink-0 flex-wrap items-center gap-2 px-6 pb-3'>
      <SearchInput search={search} placeholder={t`Search pull requests, or label:bug`} onSearch={onSearch} />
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
      <FiltersPopover filters={filters} repos={repos} onFilters={onFilters}>
        <Button size='sm' variant='outline'>
          <FilterIcon />
          <Trans>Filters</Trans>
          {activeFilters > 0 ? (
            <Badge variant='secondary' className='h-4 min-w-4 px-1 font-mono text-[10px] tabular-nums'>
              {activeFilters}
            </Badge>
          ) : null}
        </Button>
      </FiltersPopover>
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
      <div className='ml-auto flex items-center gap-2'>
        {age === null ? null : (
          <span className='font-mono text-[11px] text-muted-foreground'>{t`updated ${age} · every minute`}</span>
        )}
        <IconTooltip label={t`Refresh`}>
          <Button
            size='icon-sm'
            variant='outline'
            aria-label={t`Refresh pull requests`}
            disabled={isLoading}
            onClick={onRefresh}
          >
            <RefreshCwIcon className={isLoading ? 'animate-spin' : undefined} />
          </Button>
        </IconTooltip>
      </div>
    </div>
  )
}

type PrColumnToolbarProps = {
  search: string
  filters: PrFilters
  repos: Array<ProjectRepo>
  viewLabel: string
  total: number | null
  onSearch: (search: string) => void
  onFilters: (patch: Partial<PrFilters>) => void
  onBack: () => void
}

export const PrColumnToolbar = ({
  search,
  filters,
  repos,
  viewLabel,
  total,
  onSearch,
  onFilters,
  onBack
}: PrColumnToolbarProps) => {
  const { t } = useLingui()

  const activeFilters = activeFilterCount(filters)
  return (
    <div className='flex shrink-0 flex-col gap-2 border-b px-3 py-2.5'>
      <div className='flex items-center gap-2'>
        <IconTooltip label={t`Show the whole list`}>
          <button
            type='button'
            onClick={onBack}
            className='rounded-[3px] text-[13px] font-semibold text-foreground focus-ring hover:underline'
          >
            <Trans>Pull requests</Trans>
          </button>
        </IconTooltip>
        <span className='min-w-0 flex-1 truncate label'>{total === null ? viewLabel : `${viewLabel} · ${total}`}</span>
        <FiltersPopover filters={filters} repos={repos} onFilters={onFilters}>
          <Button
            size='icon-sm'
            variant='ghost'
            aria-label={t`Filters`}
            className={cn(activeFilters > 0 && 'text-signal')}
          >
            <FilterIcon />
          </Button>
        </FiltersPopover>
      </div>
      <SearchInput search={search} placeholder={t`Search, or label:bug`} onSearch={onSearch} isCompact />
    </div>
  )
}

type SearchInputProps = { search: string; placeholder: string; isCompact?: boolean; onSearch: (search: string) => void }

const SearchInput = ({ search, placeholder, isCompact = false, onSearch }: SearchInputProps) => {
  const { t } = useLingui()
  return (
    <InputGroup className={cn('h-8', isCompact ? 'w-full' : 'max-w-sm min-w-56 flex-1')}>
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        autoFocus={!isCompact}
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        placeholder={placeholder}
        aria-label={t`Search pull requests`}
        spellCheck={false}
      />
    </InputGroup>
  )
}

type FiltersPopoverProps = {
  filters: PrFilters
  repos: Array<ProjectRepo>
  onFilters: (patch: Partial<PrFilters>) => void
  children: ReactNode
}

const FiltersPopover = ({ filters, repos, onFilters, children }: FiltersPopoverProps) => {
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
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align='start' className='flex w-80 flex-col gap-0 p-0'>
        <div className='flex flex-col gap-2 border-b p-3'>
          <span className='label'>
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
          <p className='text-xs text-muted-foreground'>
            <Trans>For Mine and Review requested. All open and Closed set it themselves.</Trans>
          </p>
        </div>
        <div className='flex flex-col gap-2 p-3'>
          <span className='flex items-center justify-between'>
            <span className='label'>
              <Trans>Projects</Trans>
            </span>
            <span className='text-[11px] text-muted-foreground'>
              <Trans>with a GitHub remote</Trans>
            </span>
          </span>
          {repoProjects.map((project) => {
            const repo = repos.find((known) => known.projectId === project.id)?.repo
            return (
              <Label key={project.id} className='gap-2 font-normal'>
                <Checkbox
                  checked={!filters.hiddenProjects.includes(project.id)}
                  onCheckedChange={(checked) => handleToggleProject(project.id, checked === true)}
                />
                <ProjectAvatar project={project} size='sm' />
                <span className='min-w-0 flex-1 truncate'>{project.name}</span>
                {repo ? (
                  <span className='max-w-32 truncate font-mono text-[11px] text-muted-foreground'>{repo}</span>
                ) : null}
              </Label>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
