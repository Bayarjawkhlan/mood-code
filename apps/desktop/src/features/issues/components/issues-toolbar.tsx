import { Trans, useLingui } from '@lingui/react/macro'
import { ArrowDownUpIcon, CheckIcon, FilterIcon, RefreshCwIcon, SearchIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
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
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import type { IssueLabel, IssueSort, IssueStateFilter } from '@/lib/ipc'

import { SORT_OPTIONS, STATE_OPTIONS } from '../constants'
import type { IssueFilters } from '../types'
import { labelStyle } from '../utils'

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
    <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2">
      <InputGroup className="h-8 max-w-md flex-1">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          autoFocus
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={t`Search issues, e.g. crash label:bug`}
          aria-label={t`Search issues`}
          spellCheck={false}
        />
      </InputGroup>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline">
            <ArrowDownUpIcon />
            {sortLabel}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-44">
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
      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline">
            <FilterIcon />
            <Trans>Filters</Trans>
            {activeFilters > 0 ? (
              <Badge variant="secondary" className="h-4 min-w-4 px-1 text-[10px] tabular-nums">
                {activeFilters}
              </Badge>
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-72 flex-col gap-3 p-3">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={filters.state}
            onValueChange={(value) => (value ? onFilters({ state: value as IssueStateFilter }) : null)}
            aria-label={t`State`}
            className="w-full"
          >
            {STATE_OPTIONS.map((option) => (
              <ToggleGroupItem key={option.id} value={option.id} className="flex-1">
                {translate(option.label)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="flex flex-col gap-2">
            <Label className="gap-2 font-normal">
              <Checkbox
                checked={filters.assignedToMe}
                onCheckedChange={(checked) => onFilters({ assignedToMe: checked === true })}
              />
              <Trans>Assigned to me</Trans>
            </Label>
            <Label className="gap-2 font-normal">
              <Checkbox
                checked={filters.createdByMe}
                onCheckedChange={(checked) => onFilters({ createdByMe: checked === true })}
              />
              <Trans>Created by me</Trans>
            </Label>
          </div>
          <Command className="rounded-md border bg-transparent">
            <CommandInput placeholder={t`Filter labels`} />
            <CommandList className="max-h-52">
              <CommandEmpty>{labels === null ? t`Loading labels…` : t`No label matches.`}</CommandEmpty>
              <CommandGroup>
                {(labels ?? []).map((label) => (
                  <CommandItem key={label.name} value={label.name} onSelect={() => handleToggleLabel(label.name)}>
                    <span
                      aria-hidden
                      style={{ backgroundColor: labelStyle(label.color).backgroundColor }}
                      className="size-2.5 shrink-0 rounded-full"
                    />
                    <span className="min-w-0 flex-1 truncate">{label.name}</span>
                    {filters.labels.includes(label.name) ? <CheckIcon className="size-3.5" /> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <IconTooltip label={t`Refresh`}>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t`Refresh issues`}
          disabled={isLoading}
          onClick={onRefresh}
          className="ml-auto"
        >
          <RefreshCwIcon className={isLoading ? 'animate-spin' : undefined} />
        </Button>
      </IconTooltip>
    </div>
  )
}
