import { Plural, useLingui } from '@lingui/react/macro'
import type { RefObject } from 'react'
import { Segmented } from '@/components/segmented'
import { Kbd } from '@/components/ui/kbd'
import { useTranslate } from '@/lib/i18n'
import { SearchIcon } from 'lucide-react'
import { PLUGIN_CATEGORIES, PLUGIN_TABS } from '../constants'
import { usePlugins } from '../store'
import type { PluginFilters } from '../types'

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
  const tabs = PLUGIN_TABS.map((item) => ({
    id: item.id,
    label: item.id === 'installed' ? t`Installed ${installedCount}` : translate(item.label)
  }))
  const categories = [{ id: 'any' as const, label: t`Any kind` }, ...PLUGIN_CATEGORIES]
  return (
    <div className='flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-7 py-2.5'>
      <label className='flex h-7 w-60 items-center gap-2 input-field px-2 text-muted-foreground'>
        <SearchIcon aria-hidden className='size-3.5 shrink-0' />
        <input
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
          className='min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground'
        />
        <Kbd className='bg-transparent font-mono text-[10.5px]'>⌘F</Kbd>
      </label>
      <Segmented label={t`Show`} value={filters.tab} options={tabs} onChange={setTab} />
      <Segmented
        label={t`Category`}
        value={filters.category ?? 'any'}
        options={categories}
        onChange={(value) => setCategory(value === 'any' ? null : value)}
      />
      <div className='flex-1' />
      {isSearching ? (
        <span className='font-mono text-[11.5px] text-muted-foreground tabular-nums'>
          <Plural value={resultCount} one='# result' other='# results' />
        </span>
      ) : null}
    </div>
  )
}
