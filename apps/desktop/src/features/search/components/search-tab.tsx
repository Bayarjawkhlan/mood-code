import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useEditor } from '@/features/editor/store'
import { OpenInOneEditor } from '@/features/excerpts/components/open-in-one-editor'
import { openSearch } from '@/features/excerpts/sources'
import type { RightSidebarTabProps } from '@/features/right-sidebar/types'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { isIdeWindow } from '@/lib/window'
import { CaseUpperIcon, ChevronRightIcon, EllipsisIcon, EyeOffIcon, FilePenLineIcon, RefreshCwIcon } from 'lucide-react'
import { LISTED_MATCHES, SEARCH_DEBOUNCE_MS, SEARCH_TOGGLES } from '../constants'
import { historyOf } from '../history'
import { problemText } from '../problems'
import { useSearch } from '../store'
import {
  askToReplaceAll,
  cancelSearch,
  loadRecent,
  matchesIn,
  rememberSearch,
  replaceable,
  searchKey,
  sendToThread,
  startSearch,
  stopReplacing,
  watchResults
} from '../utils'
import { ChangesHeader } from './changes-header'
import { LeftOut } from './left-out'
import { OptionToggle } from './option-toggle'
import { PlacesHeader } from './places-header'
import { ReplaceDialog } from './replace-dialog'
import { ReportCard } from './report-card'
import { ReviewDialog } from './review-dialog'
import { SearchField } from './search-field'
import { SearchMenu } from './search-menu'
import { SearchResults } from './search-results'

const PROBLEM_ID = 'search-problem'

export const SearchTab = ({ location }: RightSidebarTabProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const query = useSearch((state) => state.query)
  const replacement = useSearch((state) => state.replacement)
  const options = useSearch((state) => state.options)
  const showReplace = useSearch((state) => state.showReplace)
  const showFilters = useSearch((state) => state.showFilters)
  const include = useSearch((state) => state.include)
  const exclude = useSearch((state) => state.exclude)
  const openOnly = useSearch((state) => state.openOnly)
  const ignoredFiles = useSearch((state) => state.ignoredFiles)
  const histories = useSearch((state) => state.histories)
  const status = useSearch((state) => state.status)
  const problem = useSearch((state) => state.problem)
  const error = useSearch((state) => state.error)
  const report = useSearch((state) => state.report)
  const reviewing = useSearch((state) => state.reviewing)
  const places = useSearch((state) => state.places)
  const changes = useSearch((state) => state.changes)
  const pendingFocus = useSearch((state) => state.pendingFocus)
  const setQuery = useSearch((state) => state.setQuery)
  const setReplacement = useSearch((state) => state.setReplacement)
  const toggleOption = useSearch((state) => state.toggleOption)
  const setShowReplace = useSearch((state) => state.setShowReplace)
  const setShowFilters = useSearch((state) => state.setShowFilters)
  const setInclude = useSearch((state) => state.setInclude)
  const setExclude = useSearch((state) => state.setExclude)
  const setOpenOnly = useSearch((state) => state.setOpenOnly)
  const setIgnoredFiles = useSearch((state) => state.setIgnoredFiles)
  const fileCount = useSearch((state) => state.files.length)
  const clearFocusRequest = useSearch((state) => state.clearFocusRequest)
  // Only open files: the search follows the tabs.
  const groups = useEditor((state) => (openOnly && showFilters ? state.groups : null))

  const queryRef = useRef<HTMLTextAreaElement>(null)
  const replacementRef = useRef<HTMLTextAreaElement>(null)
  const { root } = location

  useEffect(() => watchResults(root), [root])

  useEffect(() => {
    void loadRecent(root)
  }, [root])

  useEffect(() => {
    const state = useSearch.getState()
    if (searchKey(root, state) === state.searchedKey) return
    cancelSearch()
    const timer = setTimeout(() => void startSearch(root), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [root, query, replacement, options, showReplace, showFilters, include, exclude, openOnly, ignoredFiles, groups])

  useEffect(() => {
    if (!pendingFocus) return
    const input = pendingFocus === 'replacement' ? replacementRef.current : queryRef.current
    input?.focus()
    input?.select()
    clearFocusRequest()
  }, [pendingFocus, clearFocusRequest])

  const handleOpenAll = () => openSearch(query, useSearch.getState().files)

  const handleSubmit = () => {
    rememberSearch(root)
    void startSearch(root)
  }

  if (places) {
    return (
      <div className='flex min-h-0 flex-1 flex-col'>
        <PlacesHeader places={places} />
        <SearchResults root={root} />
      </div>
    )
  }

  if (changes) {
    return (
      <div className='flex min-h-0 flex-1 flex-col'>
        <ChangesHeader changes={changes} />
        <SearchResults root={changes.root} />
        {reviewing === null ? null : <ReviewDialog root={changes.root} path={reviewing} />}
      </div>
    )
  }

  const history = historyOf(histories, root)
  const isGroupProblem = problem?.type === 'unknownGroup'
  const isGlobProblem = problem?.type === 'glob'
  const problemLine =
    problem || error ? (
      <p id={PROBLEM_ID} role='alert' className='px-0.5 text-[12px] break-words text-destructive'>
        {problem ? problemText(problem) : error}
      </p>
    ) : null
  const replaceLabel = showReplace ? t`Hide replace` : t`Show replace`
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex shrink-0 flex-col gap-1.5 px-2 pt-2 pb-1.5'>
        <div className='flex items-start gap-1'>
          <IconTooltip label={replaceLabel} command='view.replace'>
            <button
              type='button'
              aria-label={replaceLabel}
              aria-expanded={showReplace}
              onClick={() => setShowReplace(!showReplace)}
              className='-ml-1 flex h-7 w-4 shrink-0 items-center justify-center rounded text-muted-foreground focus-ring hover:text-foreground'
            >
              <ChevronRightIcon className={cn('size-3.5', showReplace && 'rotate-90')} />
            </button>
          </IconTooltip>
          <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
            <SearchField
              inputRef={queryRef}
              value={query}
              label={t`Search in files`}
              placeholder={t`Search`}
              onChange={setQuery}
              onSubmit={handleSubmit}
              history={history.query}
              problemId={(problem || error) && !isGroupProblem && !isGlobProblem ? PROBLEM_ID : null}
            >
              {SEARCH_TOGGLES.map((toggle) => (
                <OptionToggle
                  key={toggle.id}
                  label={translate(toggle.label)}
                  icon={toggle.icon}
                  isOn={options[toggle.id]}
                  onChange={() => toggleOption(toggle.id)}
                />
              ))}
            </SearchField>
            {isGroupProblem || isGlobProblem ? null : problemLine}
            {showReplace ? (
              <SearchField
                inputRef={replacementRef}
                value={replacement}
                label={t`Replace with`}
                placeholder={t`Replace`}
                onChange={setReplacement}
                onSubmit={handleSubmit}
                history={history.replacement}
                problemId={isGroupProblem ? PROBLEM_ID : null}
              >
                <OptionToggle
                  label={t`Preserve case`}
                  icon={CaseUpperIcon}
                  isOn={options.preserveCase}
                  onChange={() => toggleOption('preserveCase')}
                />
              </SearchField>
            ) : null}
            {isGroupProblem ? problemLine : null}
          </div>
          <OptionToggle
            label={t`Files to include and exclude`}
            icon={EllipsisIcon}
            isOn={showFilters}
            onChange={setShowFilters}
            className='my-0.5 size-6 min-w-6'
          />
        </div>
        {showFilters ? (
          <>
            <SearchField
              value={include}
              label={t`Files to include`}
              placeholder={t`files to include (e.g. src, *.ts)`}
              onChange={setInclude}
              onSubmit={handleSubmit}
              history={history.include}
              problemId={isGlobProblem ? PROBLEM_ID : null}
            >
              <OptionToggle label={t`Only open files`} icon={FilePenLineIcon} isOn={openOnly} onChange={setOpenOnly} />
            </SearchField>
            <SearchField
              value={exclude}
              label={t`Files to exclude`}
              placeholder={t`files to exclude (e.g. *.test.ts, dist)`}
              onChange={setExclude}
              onSubmit={handleSubmit}
              history={history.exclude}
              problemId={isGlobProblem ? PROBLEM_ID : null}
            >
              <OptionToggle
                label={t`Ignored files too`}
                icon={EyeOffIcon}
                isOn={ignoredFiles}
                onChange={setIgnoredFiles}
              />
            </SearchField>
            {isGlobProblem ? problemLine : null}
          </>
        ) : null}
        {showReplace ? <ReplaceBar onSend={isIdeWindow ? null : () => sendToThread(location)} root={root} /> : null}
      </div>
      <div className='flex h-6 shrink-0 items-center gap-1.5 pr-1.5 pl-3 text-[12px] text-muted-foreground'>
        <SearchSummaryText />
        {status === 'done' ? <LeftOut root={root} /> : null}
        {status === 'searching' ? <Spinner className='size-3' /> : null}
        <span className='flex-1' />
        {query ? (
          <IconTooltip label={t`Search again`}>
            <button
              type='button'
              aria-label={t`Search again`}
              onClick={() => void startSearch(root)}
              className='icon-action size-6! shrink-0 focus-ring'
            >
              <RefreshCwIcon />
            </button>
          </IconTooltip>
        ) : null}
        {fileCount > 0 ? <OpenInOneEditor command='excerpts.search' onOpen={handleOpenAll} /> : null}
        <SearchMenu location={location} />
      </div>
      {report ? <ReportCard root={root} shown={report} /> : null}
      <SearchResults root={root} />
      <ReplaceDialog root={root} />
      {reviewing === null ? null : <ReviewDialog root={root} path={reviewing} />}
    </div>
  )
}

const ReplaceBar = ({ root, onSend }: { root: string; onSend: (() => void) | null }) => {
  const files = useSearch((state) => state.files)
  const ticks = useSearch((state) => state.ticks)
  const limited = useSearch((state) => state.limited)
  const canReplace = useSearch((state) => replaceable(root, state) !== null)
  const isCounting = useSearch((state) => state.isCounting)
  const writing = useSearch((state) => state.writing)

  if (writing) {
    const { done, total } = writing
    return (
      <div className='flex h-6 items-center gap-2 text-[12px] text-muted-foreground'>
        <Spinner className='size-3' />
        <span className='flex-1 truncate tabular-nums' role='status'>
          <Trans>
            {done} of {total} files
          </Trans>
        </span>
        <Button size='xs' variant='outline' onClick={() => stopReplacing()}>
          <Trans>Stop</Trans>
        </Button>
      </div>
    )
  }
  if (files.length === 0) return null
  const matches = matchesIn(files, ticks)
  return (
    <div className='flex flex-wrap gap-1.5'>
      <Button size='xs' disabled={matches === 0 || !canReplace} onClick={() => void askToReplaceAll(root)}>
        {isCounting ? <Spinner className='size-3' /> : null}
        {limited ? (
          <Trans>Replace all…</Trans>
        ) : (
          <Plural value={matches} one='Replace # match…' other='Replace # matches…' />
        )}
      </Button>
      {onSend ? (
        <Button size='xs' variant='outline' disabled={matches === 0} onClick={onSend}>
          <Trans>Send to a thread…</Trans>
        </Button>
      ) : null}
    </div>
  )
}

const SearchSummaryText = () => {
  const { t } = useLingui()
  const files = useSearch((state) => state.files)
  const status = useSearch((state) => state.status)
  const limited = useSearch((state) => state.limited)
  const query = useSearch((state) => state.query)
  const hasReport = useSearch((state) => state.report !== null)

  if (!query || status === 'error') return null
  const matches = files.reduce((total, file) => total + file.count, 0)
  if (matches === 0) {
    if (status !== 'done') return null
    return <span>{hasReport ? <Trans>Nothing left to replace</Trans> : <Trans>No results</Trans>}</span>
  }
  const fileCount = plural(files.length, { one: '# file', other: '# files' })
  const results = plural(limited ? LISTED_MATCHES : matches, { one: '# result', other: '# results' })
  return (
    <span
      className='truncate'
      aria-live='polite'
      title={limited ? t`The list stops there. Narrow the search to see the rest.` : undefined}
    >
      {limited ? t`First ${results} in ${fileCount}` : t`${results} in ${fileCount}`}
    </span>
  )
}
