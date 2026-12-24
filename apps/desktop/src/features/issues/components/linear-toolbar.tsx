import { Trans, useLingui } from '@lingui/react/macro'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/lib/i18n'
import type { LinearStatusFilter } from '@/lib/ipc'
import { DEFAULT_LINEAR_FILTERS, LINEAR_STATUS_OPTIONS } from '../constants'
import type { LinearFilters } from '../types'
import { FiltersPopover, ToolbarFrame } from './toolbar-frame'

type LinearToolbarProps = {
  search: string
  filters: LinearFilters
  isLoading: boolean
  onSearch: (search: string) => void
  onFilters: (patch: Partial<LinearFilters>) => void
  onRefresh: () => void
}

export const LinearToolbar = ({ search, filters, isLoading, onSearch, onFilters, onRefresh }: LinearToolbarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const active =
    (filters.status === DEFAULT_LINEAR_FILTERS.status ? 0 : 1) +
    (filters.assignedToMe ? 1 : 0) +
    (filters.createdByMe ? 1 : 0)
  return (
    <ToolbarFrame
      search={search}
      placeholder={t`Search issues in Linear`}
      isLoading={isLoading}
      onSearch={onSearch}
      onRefresh={onRefresh}
    >
      <FiltersPopover active={active}>
        <ToggleGroup
          type='single'
          variant='outline'
          size='sm'
          value={filters.status}
          onValueChange={(value) => (value ? onFilters({ status: value as LinearStatusFilter }) : null)}
          aria-label={t`State`}
          className='w-full'
        >
          {LINEAR_STATUS_OPTIONS.map((option) => (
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
      </FiltersPopover>
    </ToolbarFrame>
  )
}
