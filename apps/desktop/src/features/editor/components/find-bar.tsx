import type { EditorView } from '@codemirror/view'
import { Trans, useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { OptionToggle } from '@/features/search/components/option-toggle'
import { SearchField } from '@/features/search/components/search-field'
import { SEARCH_TOGGLES } from '@/features/search/constants'
import { problemText } from '@/features/search/problems'
import { IconButton, IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CaseUpperIcon,
  ChevronRightIcon,
  ListFilterIcon,
  ReplaceAllIcon,
  ReplaceIcon,
  XIcon
} from 'lucide-react'
import {
  askFind,
  closeFind,
  currentIndex,
  findNext,
  findPrevious,
  replaceAllInFile,
  replaceCurrent,
  selectAllMatches,
  setReplacing,
  subscribeFind,
  toggleScope
} from '../find'
import { countOf } from '../find-marks'
import { findStateOf } from '../find-state'
import type { FindState } from '../find-state'

const FindCount = ({ find, current }: { find: FindState; current: number }) => {
  const { t, i18n } = useLingui()
  const count = countOf(find.marks)
  const total = i18n.number(count) + (find.hasMore ? '+' : '')
  const position = i18n.number(current + 1)
  const replaced = find.replaced
  const label = () => {
    if (find.ask.pattern === '' || find.problem) return ''
    if (replaced !== null) return t`${replaced} replaced`
    if (find.status === 'slow') return t`Takes too long`
    if (count === 0) return find.status === 'searching' ? '' : t`No results`
    return current === -1 ? t`${total} found` : t`${position} of ${total}`
  }
  const isEmpty = count === 0 && find.status === 'ready' && replaced === null
  return (
    <span
      role='status'
      className={cn(
        'min-w-16 shrink-0 px-1 text-[12px] whitespace-nowrap text-muted-foreground tabular-nums',
        isEmpty && 'text-destructive'
      )}
    >
      {label()}
    </span>
  )
}

export const FindBar = ({ view }: { view: EditorView }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const subscribe = useCallback((listener: () => void) => subscribeFind(view, listener), [view])
  const find = useSyncExternalStore(subscribe, () => findStateOf(view.state))
  const current = useSyncExternalStore(subscribe, () => currentIndex(view.state))

  const patternRef = useRef<HTMLTextAreaElement>(null)
  const replacementRef = useRef<HTMLTextAreaElement>(null)
  const problemId = useId()

  const { ask, focusRequest, isReplacing, problem, scope } = find
  const isReadOnly = view.state.readOnly
  const hasMarks = find.marks.length > 0

  useEffect(() => {
    if (focusRequest === 0) return
    const { ask: asked, isReplacing: isReplacingNow } = findStateOf(view.state)
    const field = isReplacingNow && asked.pattern !== '' ? replacementRef.current : patternRef.current
    field?.focus()
    field?.select()
  }, [focusRequest, view])

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeFind(view)
    } else if (event.key === 'Enter' && event.altKey) {
      event.preventDefault()
      selectAllMatches(view)
    } else if (event.key === 'Enter' && event.metaKey && isReplacing) {
      event.preventDefault()
      void replaceAllInFile(view)
    }
  }

  const problemLine = problem ? (
    <p
      id={problemId}
      role='alert'
      className='col-span-full w-0 min-w-full px-0.5 text-[12px] break-words text-destructive'
    >
      {problemText(problem)}
    </p>
  ) : null
  const isGroupProblem = problem?.type === 'unknownGroup'
  const replaceLabel = isReplacing ? t`Hide replace` : t`Show replace`
  return (
    <TooltipProvider>
      <div
        data-find-bar
        role='search'
        aria-label={t`Find in file`}
        onKeyDown={handleKeyDown}
        // WebKit takes the focus from the field on a click on a button and gives it to nobody.
        onMouseDown={(event) => {
          if (event.target instanceof Element && event.target.closest('button')) event.preventDefault()
        }}
        className='@container flex items-start gap-1 px-2 py-1.5 font-sans text-[13px] text-foreground'
      >
        {isReadOnly ? null : (
          <IconTooltip label={replaceLabel} command='editor.replace'>
            <button
              type='button'
              aria-label={replaceLabel}
              aria-expanded={isReplacing}
              onClick={() => setReplacing(view, !isReplacing)}
              className='-ml-1 flex h-7 w-4 shrink-0 items-center justify-center rounded text-muted-foreground focus-ring hover:text-foreground'
            >
              <ChevronRightIcon className={cn('size-3.5', isReplacing && 'rotate-90')} />
            </button>
          </IconTooltip>
        )}
        <div className='grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] items-start gap-x-1 gap-y-1.5 @md:grid-cols-[minmax(0,28rem)_max-content]'>
          <SearchField
            inputRef={patternRef}
            value={ask.pattern}
            label={t`Find in file`}
            placeholder={t`Find`}
            isOneLine
            onChange={(pattern) => askFind(view, { pattern })}
            onSubmit={(isBackwards) => (isBackwards ? findPrevious(view) : findNext(view))}
            problemId={problem && !isGroupProblem ? problemId : null}
          >
            {SEARCH_TOGGLES.map((toggle) => (
              <OptionToggle
                key={toggle.id}
                label={translate(toggle.label)}
                icon={toggle.icon}
                isOn={ask[toggle.id]}
                onChange={(isOn) => askFind(view, { [toggle.id]: isOn })}
              />
            ))}
          </SearchField>
          <div className='flex min-h-7 flex-wrap items-center gap-0.5'>
            <FindCount find={find} current={current} />
            <IconButton
              size='icon-xs'
              label={t`Find previous`}
              command='editor.findPrevious'
              disabled={!hasMarks}
              onClick={() => findPrevious(view)}
            >
              <ArrowUpIcon />
            </IconButton>
            <IconButton
              size='icon-xs'
              label={t`Find next`}
              command='editor.findNext'
              disabled={!hasMarks}
              onClick={() => findNext(view)}
            >
              <ArrowDownIcon />
            </IconButton>
            <OptionToggle
              label={t`Only in the selection`}
              icon={ListFilterIcon}
              isOn={scope !== null}
              onChange={() => toggleScope(view)}
              className='size-6 min-w-6'
            />
            <IconButton size='icon-xs' label={t`Close`} onClick={() => closeFind(view)}>
              <XIcon />
            </IconButton>
          </div>
          {isGroupProblem ? null : problemLine}
          {isReplacing && !isReadOnly ? (
            <>
              <SearchField
                inputRef={replacementRef}
                value={ask.replacement}
                label={t`Replace with`}
                placeholder={t`Replace`}
                isOneLine
                onChange={(replacement) => askFind(view, { replacement })}
                onSubmit={(isBackwards) => (isBackwards ? findPrevious(view) : void replaceCurrent(view))}
                problemId={isGroupProblem ? problemId : null}
              >
                <OptionToggle
                  label={t`Preserve case`}
                  icon={CaseUpperIcon}
                  isOn={ask.preserveCase}
                  onChange={(preserveCase) => askFind(view, { preserveCase })}
                />
              </SearchField>
              <div className='flex min-h-7 flex-wrap items-center gap-1'>
                <Button size='xs' variant='outline' disabled={!hasMarks} onClick={() => void replaceCurrent(view)}>
                  <ReplaceIcon />
                  <Trans>Replace</Trans>
                </Button>
                <Button size='xs' variant='outline' disabled={!hasMarks} onClick={() => void replaceAllInFile(view)}>
                  <ReplaceAllIcon />
                  <Trans>Replace all</Trans>
                </Button>
              </div>
              {isGroupProblem ? problemLine : null}
            </>
          ) : null}
        </div>
      </div>
    </TooltipProvider>
  )
}
