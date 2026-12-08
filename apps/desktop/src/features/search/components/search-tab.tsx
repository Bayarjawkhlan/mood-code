import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { Toggle } from '@/components/ui/toggle'
import type { RightSidebarTabProps } from '@/features/right-sidebar/types'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { EllipsisIcon, RefreshCwIcon } from 'lucide-react'
import { SEARCH_DEBOUNCE_MS, SEARCH_TOGGLES } from '../constants'
import { useSearch } from '../store'
import { cancelSearch, searchKey, startSearch } from '../utils'
import { SearchResults } from './search-results'

const TOGGLE_CLASS =
  'size-5 min-w-5 rounded-[4px] p-0 text-muted-foreground data-[state=on]:bg-foreground/15 data-[state=on]:text-foreground [&_svg]:size-3.5!'

export const SearchTab = ({ location }: RightSidebarTabProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const query = useSearch((state) => state.query)
  const options = useSearch((state) => state.options)
  const showFilters = useSearch((state) => state.showFilters)
  const include = useSearch((state) => state.include)
  const exclude = useSearch((state) => state.exclude)
  const status = useSearch((state) => state.status)
  const error = useSearch((state) => state.error)
  const pendingFocus = useSearch((state) => state.pendingFocus)
  const setQuery = useSearch((state) => state.setQuery)
  const toggleOption = useSearch((state) => state.toggleOption)
  const setShowFilters = useSearch((state) => state.setShowFilters)
  const setInclude = useSearch((state) => state.setInclude)
  const setExclude = useSearch((state) => state.setExclude)
  const clearFocusRequest = useSearch((state) => state.clearFocusRequest)

  const inputRef = useRef<HTMLInputElement>(null)
  const root = location.root

  useEffect(() => {
    const state = useSearch.getState()
    if (searchKey(root, state) === state.searchedKey) return
    cancelSearch()
    const timer = setTimeout(() => void startSearch(root), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [root, query, options, showFilters, include, exclude])

  useEffect(() => {
    if (!pendingFocus) return
    inputRef.current?.focus()
    inputRef.current?.select()
    clearFocusRequest()
  }, [pendingFocus, clearFocusRequest])

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') void startSearch(root)
  }

  const isInvalid = status === 'error'
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex shrink-0 flex-col gap-1.5 px-2 pt-2 pb-1.5'>
        <div className='flex items-center gap-1'>
          <InputGroup className='h-7 flex-1'>
            <InputGroupInput
              ref={inputRef}
              value={query}
              aria-label={t`Search in files`}
              aria-invalid={isInvalid}
              aria-describedby={isInvalid ? 'search-error' : undefined}
              placeholder={t`Search`}
              spellCheck={false}
              autoComplete='off'
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleKeyDown}
              className='h-7 text-[13px]'
            />
            <InputGroupAddon align='inline-end' className='gap-0.5 py-0'>
              {SEARCH_TOGGLES.map((toggle) => (
                <IconTooltip key={toggle.id} label={translate(toggle.label)}>
                  <Toggle
                    size='sm'
                    aria-label={translate(toggle.label)}
                    pressed={options[toggle.id]}
                    onPressedChange={() => toggleOption(toggle.id)}
                    className={TOGGLE_CLASS}
                  >
                    <toggle.icon />
                  </Toggle>
                </IconTooltip>
              ))}
            </InputGroupAddon>
          </InputGroup>
          <IconTooltip label={t`Files to include and exclude`}>
            <Toggle
              size='sm'
              aria-label={t`Files to include and exclude`}
              pressed={showFilters}
              onPressedChange={setShowFilters}
              className={cn(TOGGLE_CLASS, 'size-6 min-w-6')}
            >
              <EllipsisIcon />
            </Toggle>
          </IconTooltip>
        </div>
        {isInvalid ? (
          <p id='search-error' role='alert' className='px-0.5 text-[12px] break-words text-destructive'>
            {error}
          </p>
        ) : null}
        {showFilters ? (
          <>
            <InputGroup className='h-7'>
              <InputGroupInput
                value={include}
                aria-label={t`Files to include`}
                placeholder={t`files to include (e.g. src, *.ts)`}
                spellCheck={false}
                autoComplete='off'
                onChange={(event) => setInclude(event.target.value)}
                className='h-7 text-[12px]'
              />
            </InputGroup>
            <InputGroup className='h-7'>
              <InputGroupInput
                value={exclude}
                aria-label={t`Files to exclude`}
                placeholder={t`files to exclude (e.g. *.test.ts, dist)`}
                spellCheck={false}
                autoComplete='off'
                onChange={(event) => setExclude(event.target.value)}
                className='h-7 text-[12px]'
              />
            </InputGroup>
          </>
        ) : null}
      </div>
      <div className='flex h-6 shrink-0 items-center gap-1.5 pr-1.5 pl-3 text-[12px] text-muted-foreground'>
        <SearchSummaryText />
        {status === 'searching' ? <Spinner className='size-3' /> : null}
        <span className='flex-1' />
        {query ? (
          <IconTooltip label={t`Search again`}>
            <button
              type='button'
              aria-label={t`Search again`}
              onClick={() => void startSearch(root)}
              className='icon-action size-6! focus-ring'
            >
              <RefreshCwIcon />
            </button>
          </IconTooltip>
        ) : null}
      </div>
      <SearchResults root={root} />
    </div>
  )
}

const SearchSummaryText = () => {
  const { t } = useLingui()
  const files = useSearch((state) => state.files)
  const status = useSearch((state) => state.status)
  const limited = useSearch((state) => state.limited)
  const query = useSearch((state) => state.query)

  if (!query || status === 'error') return null
  const matches = files.reduce((total, file) => total + file.matches.length, 0)
  if (status === 'done' && matches === 0) {
    return (
      <span>
        <Trans>No results</Trans>
      </span>
    )
  }
  const results = plural(matches, { one: '# result', other: '# results' })
  const fileCount = plural(files.length, { one: '# file', other: '# files' })
  const summary = t`${results} in ${fileCount}`
  return (
    <span className='truncate' aria-live='polite'>
      {limited ? t`${summary} (results limited to the first 2,000)` : summary}
    </span>
  )
}
