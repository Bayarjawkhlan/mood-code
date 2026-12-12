import { useLingui } from '@lingui/react/macro'
import { Kbd } from '@/components/ui/kbd'
import { useProviders } from '@/features/models/store'
import { hasPendingUpdate } from '@/features/models/update-rules'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { SearchIcon } from 'lucide-react'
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
  const hasCliUpdate = useProviders((state) => hasPendingUpdate(state.instances, state.statuses))

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || !query) return
    event.preventDefault()
    onQueryChange('')
  }

  return (
    <nav aria-label={t`Settings sections`} className='flex min-h-0 w-56 shrink-0 flex-col border-r border-line bg-rail'>
      <div className='p-2'>
        <label className='flex h-7 items-center gap-2 input-field px-2 text-muted-foreground'>
          <SearchIcon aria-hidden className='size-3.5 shrink-0' />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t`Search settings`}
            aria-label={t`Search settings`}
            spellCheck={false}
            autoComplete='off'
            className='min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground'
          />
          {query ? null : <Kbd className='bg-transparent font-mono text-[10.5px]'>⌘,</Kbd>}
        </label>
      </div>

      <div className='flex min-h-0 flex-col gap-3 overflow-y-auto px-2 pt-1 pb-4'>
        {navGroups().map((group) => (
          <div key={group.label?.id ?? 'about'} className='flex flex-col'>
            {group.label ? <div className='px-2.5 pt-1 pb-1.5 label'>{translate(group.label)}</div> : null}
            {group.sections.map((item) => {
              const isActive = matchedSections === null && item.id === section
              const isDimmed = matchedSections !== null && !matchedSections.has(item.id)
              return (
                <button
                  key={item.id}
                  type='button'
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    'flex h-7 items-center rounded-sm px-2.5 text-left text-[13px] text-fg2 focus-ring hover:bg-raise hover:text-foreground focus-visible:ring-inset',
                    isActive && 'bg-raise text-foreground',
                    isDimmed && 'opacity-40'
                  )}
                >
                  {translate(item.label)}
                  {item.id === 'accounts' && hasCliUpdate ? (
                    <>
                      <span aria-hidden className='ml-auto size-1.5 rounded-full bg-signal' />
                      <span className='sr-only'>{t`Update available`}</span>
                    </>
                  ) : null}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </nav>
  )
}
