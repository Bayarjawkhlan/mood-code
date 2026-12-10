import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { RefObject } from 'react'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Kbd } from '@/components/ui/kbd'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/lib/i18n'
import { SearchIcon } from 'lucide-react'
import { PLUGIN_CATEGORIES, PLUGIN_TABS } from '../constants'
import { usePlugins } from '../store'
import type { PluginCategoryFilter, PluginFilters, PluginTab } from '../types'

type PluginsToolbarProps = {
  filters: PluginFilters
  installedCount: number
  resultCount: number
  searchRef: RefObject<HTMLInputElement | null>
}

export const PluginsToolbar = ({ filters, installedCount, resultCount, searchRef }: PluginsToolbarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const setTab = usePlugins((state) => state.setTab)
  const setCategory = usePlugins((state) => state.setCategory)
  const setQuery = usePlugins((state) => state.setQuery)

  const isSearching = filters.query.trim() !== ''
  return (
    <div className='flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2'>
      <Tabs value={filters.tab} onValueChange={(value) => setTab(value as PluginTab)}>
        <TabsList>
          {PLUGIN_TABS.map((item) => (
            <TabsTrigger key={item.id} value={item.id}>
              {item.id === 'installed' ? <Trans>Installed ({installedCount})</Trans> : translate(item.label)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <InputGroup className='h-7 w-56'>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          ref={searchRef}
          type='search'
          aria-label={t`Search plugins`}
          placeholder={t`Search plugins`}
          value={filters.query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && filters.query !== '') {
              event.preventDefault()
              setQuery('')
            }
          }}
        />
        <InputGroupAddon align='inline-end'>
          <Kbd>⌘F</Kbd>
        </InputGroupAddon>
      </InputGroup>
      <ToggleGroup
        type='single'
        size='sm'
        variant='outline'
        aria-label={t`Category`}
        value={filters.category ?? ''}
        onValueChange={(value) => setCategory(value === '' ? null : (value as PluginCategoryFilter))}
      >
        {PLUGIN_CATEGORIES.map((item) => (
          <ToggleGroupItem key={item.id} value={item.id} className='h-7 px-2.5 text-xs'>
            {translate(item.label)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className='flex-1' />
      {isSearching ? (
        <span className='text-xs text-muted-foreground tabular-nums'>
          <Plural value={resultCount} one='# result' other='# results' />
        </span>
      ) : null}
    </div>
  )
}
