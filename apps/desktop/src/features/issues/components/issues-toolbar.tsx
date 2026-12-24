import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/lib/i18n'
import type { IssueLabel, IssueSort, IssueStateFilter } from '@/lib/ipc'
import { ArrowDownUpIcon, CheckIcon } from 'lucide-react'
import { SORT_OPTIONS, STATE_OPTIONS } from '../constants'
import type { IssueFilters } from '../types'
import { labelStyle } from '../utils'
import { FiltersPopover, ToolbarFrame } from './toolbar-frame'

type IssuesToolbarProps = {
  search: string
  filters: IssueFilters
  labels: Array<IssueLabel> | null
  isLoading: boolean
  onSearch: (search: string) => void
  onFilters: (patch: Partial<IssueFilters>) => void
  onRefresh: () => void
}

export const IssuesToolbar = ({
  search,
  filters,
  labels,
  isLoading,
  onSearch,
  onFilters,
  onRefresh
}: IssuesToolbarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const handleToggleLabel = (name: string) =>
    onFilters({
      labels: filters.labels.includes(name)
        ? filters.labels.filter((label) => label !== name)
        : [...filters.labels, name]
    })

  const activeFilters =
    (filters.state === 'open' ? 0 : 1) +
    (filters.assignedToMe ? 1 : 0) +
    (filters.createdByMe ? 1 : 0) +
    filters.labels.length
  const sortOption = SORT_OPTIONS.find((option) => option.id === filters.sort)
  const sortLabel = sortOption ? translate(sortOption.label) : t`Sort`
  return (
    <ToolbarFrame
      search={search}
      placeholder={t`Search issues, e.g. crash label:bug`}
      isLoading={isLoading}
      onSearch={onSearch}
      onRefresh={onRefresh}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size='sm' variant='outline'>
            <ArrowDownUpIcon />
            {sortLabel}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='start' className='min-w-44'>
          <DropdownMenuRadioGroup
            value={filters.sort}
            onValueChange={(value) => onFilters({ sort: value as IssueSort })}
          >
            {SORT_OPTIONS.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id}>
                {translate(option.label)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <FiltersPopover active={activeFilters}>
        <ToggleGroup
          type='single'
          variant='outline'
          size='sm'
          value={filters.state}
          onValueChange={(value) => (value ? onFilters({ state: value as IssueStateFilter }) : null)}
          aria-label={t`State`}
          className='w-full'
        >
          {STATE_OPTIONS.map((option) => (
            <ToggleGroupItem key={option.id} value={option.id} className='flex-1'>
              {translate(option.label)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className='flex flex-col gap-2'>
          <Label className='gap-2 font-normal'>
            <Checkbox
              checked={filters.assignedToMe}
              onCheckedChange={(checked) => onFilters({ assignedToMe: checked === true })}
            />
            <Trans>Assigned to me</Trans>
          </Label>
          <Label className='gap-2 font-normal'>
            <Checkbox
              checked={filters.createdByMe}
              onCheckedChange={(checked) => onFilters({ createdByMe: checked === true })}
            />
            <Trans>Created by me</Trans>
          </Label>
        </div>
        <Command className='rounded-md border bg-transparent'>
          <CommandInput placeholder={t`Filter labels`} />
          <CommandList className='max-h-52'>
            <CommandEmpty>{labels === null ? t`Loading labels…` : t`No label matches.`}</CommandEmpty>
            <CommandGroup>
              {(labels ?? []).map((label) => (
                <CommandItem key={label.name} value={label.name} onSelect={() => handleToggleLabel(label.name)}>
                  <span
                    aria-hidden
                    style={{ backgroundColor: labelStyle(label.color).backgroundColor }}
                    className='size-2.5 shrink-0 rounded-full'
                  />
                  <span className='min-w-0 flex-1 truncate'>{label.name}</span>
                  {filters.labels.includes(label.name) ? <CheckIcon className='size-3.5' /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </FiltersPopover>
    </ToolbarFrame>
  )
}
