import { Trans } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { CustomFormatterList } from '@/features/formatter/components/custom-formatter-list'
import { PluginCard } from '@/features/plugins/components/plugin-card'
import { PluginDetailDialog } from '@/features/plugins/components/plugin-detail-dialog'
import { PluginsHeader } from '@/features/plugins/components/plugins-header'
import { PluginsToolbar } from '@/features/plugins/components/plugins-toolbar'
import { RemovePluginDialog } from '@/features/plugins/components/remove-plugin-dialog'
import { SUGGESTION_LIMIT } from '@/features/plugins/constants'
import { suggestedPlugins, updateCount, visiblePlugins } from '@/features/plugins/filter'
import { usePlugins } from '@/features/plugins/store'
import { loadCatalog, refreshStatuses, scanLanguages, watchFindKey } from '@/features/plugins/utils'
import { CreatePluginPage } from '@/features/user-plugins/components/create-plugin-page'
import { UserPluginCard } from '@/features/user-plugins/components/user-plugin-card'
import { matchesPluginQuery } from '@/features/user-plugins/contributions'
import { useUserPlugins } from '@/features/user-plugins/store'
import { useWorkspace } from '@/features/workspace/store'
import { PuzzleIcon } from 'lucide-react'

export const Route = createFileRoute('/plugins')({ component: Page })

function Page() {
  const catalog = usePlugins((state) => state.catalog)
  const installed = usePlugins((state) => state.installed)
  const statuses = usePlugins((state) => state.statuses)
  const languages = usePlugins((state) => state.languages)
  const tab = usePlugins((state) => state.tab)
  const category = usePlugins((state) => state.category)
  const query = usePlugins((state) => state.query)
  const detailId = usePlugins((state) => state.detailId)
  const removeId = usePlugins((state) => state.removeId)
  const openDetail = usePlugins((state) => state.openDetail)
  const openRemove = usePlugins((state) => state.openRemove)
  const setTab = usePlugins((state) => state.setTab)
  const setCategory = usePlugins((state) => state.setCategory)
  const setQuery = usePlugins((state) => state.setQuery)
  const userPlugins = useUserPlugins((state) => state.plugins)
  const isCreating = useUserPlugins((state) => state.isCreating)
  const projects = useWorkspace((state) => state.projects)

  const searchRef = useRef<HTMLInputElement>(null)
  const [isRefreshing, setRefreshing] = useState(false)

  const handleRefresh = () => {
    setRefreshing(true)
    void Promise.all([refreshStatuses(), scanLanguages()]).finally(() => setRefreshing(false))
  }

  useEffect(() => {
    void loadCatalog().then(() => refreshStatuses())
  }, [])

  useEffect(() => {
    void scanLanguages()
  }, [projects])

  useEffect(() => watchFindKey(() => searchRef.current), [])

  const filters = { tab, category, query }
  const shown = catalog ? visiblePlugins(catalog, installed, filters) : []
  const suggested =
    catalog && tab !== 'installed' && category !== 'iconThemes' && category !== 'custom' && query.trim() === ''
      ? suggestedPlugins(catalog, languages, installed, SUGGESTION_LIMIT)
      : []
  const suggestedIds = new Set(suggested.map((plugin) => plugin.id))
  const others = shown.filter((plugin) => !suggestedIds.has(plugin.id))
  const detail = catalog?.find((plugin) => plugin.id === detailId) ?? null
  const removing = catalog?.find((plugin) => plugin.id === removeId) ?? null
  const installedCount = catalog?.filter((plugin) => plugin.id in installed).length ?? 0
  const updates = catalog ? updateCount(catalog, installed, statuses) : 0
  const yours =
    tab === 'notInstalled' || (category !== null && category !== 'iconThemes')
      ? []
      : (userPlugins ?? []).filter(
          (plugin) =>
            matchesPluginQuery(plugin, query) &&
            (category === null || (plugin.manifest?.contributes.iconThemes.length ?? 0) > 0)
        )
  if (isCreating) return <CreatePluginPage />
  return (
    <div className='flex h-full min-w-0 flex-col'>
      <PluginsHeader
        count={catalog ? catalog.length + (userPlugins?.length ?? 0) : null}
        updates={updates}
        isRefreshing={isRefreshing}
        onRefresh={handleRefresh}
      />
      <PluginsToolbar
        filters={filters}
        installedCount={installedCount + (userPlugins?.length ?? 0)}
        resultCount={shown.length + yours.length}
        searchRef={searchRef}
      />
      {catalog === null ? (
        <div className='flex flex-1 items-center justify-center'>
          <Spinner />
        </div>
      ) : category === 'custom' ? (
        <div className='min-h-0 flex-1 overflow-y-auto px-7 py-5'>
          <CustomFormatterList />
        </div>
      ) : shown.length > 0 || yours.length > 0 ? (
        <div className='flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto pt-5 pb-8'>
          {yours.length > 0 ? (
            <section className='flex flex-col gap-2'>
              <h2 className='px-7 label'>
                <Trans>Your plugins</Trans>
              </h2>
              <ul className='flex flex-col border-t border-line'>
                {yours.map((plugin) => (
                  <UserPluginCard key={plugin.id} plugin={plugin} />
                ))}
              </ul>
            </section>
          ) : null}
          {suggested.length > 0 ? (
            <section className='flex flex-col gap-2'>
              <h2 className='px-7 label'>
                <Trans>Suggested for your projects</Trans>
              </h2>
              <ul className='flex flex-col border-t border-line'>
                {suggested.map((plugin) => (
                  <PluginCard key={plugin.id} plugin={plugin} />
                ))}
              </ul>
            </section>
          ) : null}
          <section className='flex flex-col gap-2'>
            {(suggested.length > 0 || yours.length > 0) && others.length > 0 ? (
              <h2 className='px-7 label'>
                <Trans>All plugins</Trans>
              </h2>
            ) : null}
            <ul className='flex flex-col border-t border-line'>
              {others.map((plugin) => (
                <PluginCard key={plugin.id} plugin={plugin} />
              ))}
            </ul>
          </section>
        </div>
      ) : (
        <Empty className='min-h-0 flex-1'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <PuzzleIcon />
            </EmptyMedia>
            <EmptyTitle>
              <Trans>No plugins match</Trans>
            </EmptyTitle>
            <EmptyDescription>
              <Trans>Try another tab, or clear the search and category.</Trans>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant='secondary'
              size='sm'
              onClick={() => {
                setTab('all')
                setCategory(null)
                setQuery('')
              }}
            >
              <Trans>Clear search and filters</Trans>
            </Button>
          </EmptyContent>
        </Empty>
      )}
      {detail ? <PluginDetailDialog key={detail.id} plugin={detail} onClose={() => openDetail(null)} /> : null}
      {removing ? <RemovePluginDialog plugin={removing} onClose={() => openRemove(null)} /> : null}
    </div>
  )
}
