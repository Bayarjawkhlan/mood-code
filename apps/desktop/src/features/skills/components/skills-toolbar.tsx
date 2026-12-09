import { Plural, useLingui } from '@lingui/react/macro'
import type { RefObject } from 'react'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Kbd } from '@/components/ui/kbd'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/lib/i18n'
import type { Skill } from '@/lib/ipc'
import { SearchIcon } from 'lucide-react'
import { SKILL_TABS } from '../constants'
import { useSkills } from '../store'
import type { SkillFilters as Filters, SkillTab } from '../types'
import { SkillFilters } from './skill-filters'

type SkillsToolbarProps = {
  skills: ReadonlyArray<Skill>
  filters: Filters
  resultCount: number
  searchRef: RefObject<HTMLInputElement | null>
}

export const SkillsToolbar = ({ skills, filters, resultCount, searchRef }: SkillsToolbarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const setTab = useSkills((state) => state.setTab)
  const setQuery = useSkills((state) => state.setQuery)

  const isSearching = filters.query.trim() !== ''
  return (
    <div className='flex shrink-0 items-center gap-2 border-b px-4 py-2'>
      <Tabs value={filters.tab} onValueChange={(value) => setTab(value as SkillTab)}>
        <TabsList>
          {SKILL_TABS.map((item) => (
            <TabsTrigger key={item.id} value={item.id}>
              {translate(item.label)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className='flex-1' />
      {isSearching ? (
        <span className='text-xs text-muted-foreground tabular-nums'>
          <Plural value={resultCount} one='# result' other='# results' />
        </span>
      ) : null}
      <SkillFilters skills={skills} filters={filters} />
      <InputGroup className='h-7 w-56'>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          ref={searchRef}
          type='search'
          aria-label={t`Search skills`}
          placeholder={t`Search skills`}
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
    </div>
  )
}
