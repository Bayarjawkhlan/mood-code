import { useLingui } from '@lingui/react/macro'
import { SearchIcon } from 'lucide-react'

import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Kbd } from '@/components/ui/kbd'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'

import type { SettingsSection } from '../types'
import { navGroups } from '../utils'

type SettingsNavProps = {
  section: SettingsSection
  query: string
  matchedSections: ReadonlySet<SettingsSection> | null
  searchRef: React.RefObject<HTMLInputElement | null>
  onQueryChange: (query: string) => void
  onSelect: (section: SettingsSection) => void
}

export const SettingsNav = ({
  section,
  query,
  matchedSections,
  searchRef,
  onQueryChange,
  onSelect
}: SettingsNavProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  return (
    <nav aria-label={t`Settings sections`} className="flex min-h-0 flex-col gap-3 border-r bg-sidebar p-2">
      <InputGroup className="h-8 bg-transparent dark:bg-input/30">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          ref={searchRef}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t`Search`}
          aria-label={t`Search settings`}
          spellCheck={false}
          autoComplete="off"
          className="md:text-[13px]"
        />
        {query ? null : (
          <InputGroupAddon align="inline-end">
            <Kbd>/</Kbd>
          </InputGroupAddon>
        )}
      </InputGroup>

      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        {navGroups().map((group) => (
          <div key={group.label?.id ?? 'main'} className="flex flex-col gap-px">
            {group.label ? (
              <div className="px-2 pt-1 pb-1 text-[11px] font-medium text-muted-foreground">
                {translate(group.label)}
              </div>
            ) : null}
            {group.sections.map((item) => {
              const Icon = item.icon
              const isActive = matchedSections === null && item.id === section
              const isDimmed = matchedSections !== null && !matchedSections.has(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    'flex h-8 items-center gap-2 rounded-md px-2 text-left text-[13px] text-sidebar-foreground/80 focus-ring hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-inset',
                    isActive && 'bg-sidebar-accent text-sidebar-foreground',
                    isDimmed && 'opacity-50'
                  )}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  {translate(item.label)}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </nav>
  )
}
