import { Trans, useLingui } from '@lingui/react/macro'
import type { KeyboardEvent, ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { FilterIcon, RefreshCwIcon, SearchIcon } from 'lucide-react'
import { ISSUES_PANEL, ISSUE_ROW } from '../constants'

type ToolbarFrameProps = {
  search: string
  placeholder: string
  isLoading: boolean
  onSearch: (search: string) => void
  onRefresh: () => void
  children: ReactNode
}

export const ToolbarFrame = ({ search, placeholder, isLoading, onSearch, onRefresh, children }: ToolbarFrameProps) => {
  const { t } = useLingui()

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowDown' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.currentTarget.closest(`[${ISSUES_PANEL}]`)?.querySelector<HTMLElement>(`[${ISSUE_ROW}]`)?.focus()
  }

  return (
    <div className='flex shrink-0 items-center gap-2 border-b px-4 py-2'>
      <InputGroup className='h-8 max-w-md flex-1'>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          autoFocus
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label={t`Search issues`}
          spellCheck={false}
        />
      </InputGroup>
      {children}
      <IconTooltip label={t`Refresh`}>
        <Button
          size='icon-sm'
          variant='ghost'
          aria-label={t`Refresh issues`}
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

export const FiltersPopover = ({ active, children }: { active: number; children: ReactNode }) => (
  <Popover>
    <PopoverTrigger asChild>
      <Button size='sm' variant='outline'>
        <FilterIcon />
        <Trans>Filters</Trans>
        {active > 0 ? (
          <Badge variant='secondary' className='h-4 min-w-4 px-1 text-[10px] tabular-nums'>
            {active}
          </Badge>
        ) : null}
      </Button>
    </PopoverTrigger>
    <PopoverContent align='start' className='flex w-72 flex-col gap-3 p-3'>
      {children}
    </PopoverContent>
  </Popover>
)
