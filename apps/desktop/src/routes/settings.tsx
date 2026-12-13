import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { PageLinkCard } from '@/features/settings/components/page-link-card'
import { SettingsHeader } from '@/features/settings/components/settings-header'
import { SettingsNav } from '@/features/settings/components/settings-nav'
import { SettingsSectionBody } from '@/features/settings/components/settings-section-body'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import type { SettingsSection } from '@/features/settings/types'
import {
  getSection,
  isSectionDefault,
  restoreSectionDefaults,
  searchPageLinks,
  searchRows
} from '@/features/settings/utils'
import { useTranslate } from '@/lib/i18n'
import { RotateCcwIcon } from 'lucide-react'

export const Route = createFileRoute('/settings')({ component: Page })

function Page() {
  const { t } = useLingui()
  const translate = useTranslate()
  const section = useSettingsPage((state) => state.section)
  const searchRequest = useSettingsPage((state) => state.searchRequest)
  const open = useSettingsPage((state) => state.open)
  const isDefault = useSettings((state) => isSectionDefault(state, section))

  const searchRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (searchRequest > 0) searchRef.current?.focus()
  }, [searchRequest])

  const handleSelect = (next: SettingsSection) => {
    setQuery('')
    open(next)
  }

  const isSearching = query.trim().length > 0
  const matches = isSearching ? searchRows(query) : []
  const links = isSearching ? searchPageLinks(query) : []
  const matchedSections = isSearching ? new Set(matches.map((match) => match.section.id)) : null
  const current = getSection(section)
  const trimmed = query.trim()
  return (
    <div className='flex h-full min-w-0 bg-background text-[13px]'>
      <SettingsNav
        section={section}
        query={query}
        matchedSections={matchedSections}
        searchRef={searchRef}
        onQueryChange={setQuery}
        onSelect={handleSelect}
      />
      <div key={isSearching ? 'search' : section} className='min-h-0 min-w-0 flex-1 overflow-y-auto'>
        <div className='flex max-w-[1000px] flex-col gap-8 px-10 pt-7 pb-16'>
          {isSearching ? (
            <>
              <SettingsHeader title={t`Search`} description={<Trans>Settings that match “{trimmed}”.</Trans>} />
              {links.map((link) => (
                <PageLinkCard key={link.id} link={link} />
              ))}
              {matches.length > 0 || links.length > 0 ? (
                matches.map((match) => (
                  <section key={match.section.id} className='flex flex-col gap-3'>
                    <button
                      type='button'
                      onClick={() => handleSelect(match.section.id)}
                      className='self-start rounded-sm text-[15px] font-semibold text-foreground focus-ring hover:underline'
                    >
                      {translate(match.section.label)}
                    </button>
                    <SettingsSectionBody section={match.section} rows={match.isWhole ? undefined : match.rows} />
                  </section>
                ))
              ) : (
                <Empty className='py-16'>
                  <EmptyHeader>
                    <EmptyTitle className='text-[13px]'>
                      <Trans>No settings match “{trimmed}”</Trans>
                    </EmptyTitle>
                    <EmptyDescription className='text-xs'>
                      <Trans>Try a shorter or different word.</Trans>
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
            </>
          ) : (
            <>
              <SettingsHeader
                title={translate(current.label)}
                description={translate(current.description)}
                action={
                  current.rows.length === 0 ? null : (
                    <Button
                      variant='ghost'
                      size='sm'
                      disabled={isDefault}
                      onClick={() => restoreSectionDefaults(section)}
                      className='text-[13px] text-muted-foreground'
                    >
                      <RotateCcwIcon data-icon='inline-start' />
                      <Trans>Restore defaults</Trans>
                    </Button>
                  )
                }
              />
              <SettingsSectionBody section={current} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
