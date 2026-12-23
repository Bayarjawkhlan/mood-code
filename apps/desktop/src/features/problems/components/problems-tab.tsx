import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useDeferredValue, useMemo } from 'react'
import type { ChangeEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { OpenInOneEditor } from '@/features/excerpts/components/open-in-one-editor'
import { openProblems } from '@/features/excerpts/sources'
import type { RightSidebarTabProps } from '@/features/right-sidebar/types'
import { OptionToggle } from '@/features/search/components/option-toggle'
import { isIdeWindow } from '@/lib/window'
import { CircleXIcon, TriangleAlertIcon } from 'lucide-react'
import { NO_PROBLEMS, filterFiles } from '../list'
import { useProblems } from '../store'
import type { ProblemFile } from '../types'
import { fixWithAgent, relativeName, stopCheck } from '../utils'
import { CheckButton } from './check-button'
import { CheckNote } from './check-note'
import { ProblemList } from './problem-list'

const countOf = (files: ReadonlyArray<ProblemFile>) => files.reduce((sum, file) => sum + file.problems.length, 0)

export const ProblemsTab = ({ location }: RightSidebarTabProps) => {
  const { t } = useLingui()
  const { root } = location
  const { files, errors, warnings } = useProblems((state) => state.byRoot[root] ?? NO_PROBLEMS)
  const check = useProblems((state) => state.checks[root])
  const filter = useProblems((state) => state.filter)
  const setFilter = useProblems((state) => state.setFilter)
  const wanted = useDeferredValue(filter)
  const shown = useMemo(() => filterFiles(files, wanted, (path) => relativeName(root, path)), [files, wanted, root])

  const total = errors + warnings
  const count = countOf(shown)
  const isRunning = check?.isRunning ?? false
  const errorText = plural(errors, { one: '# error', other: '# errors' })
  const warningText = plural(warnings, { one: '# warning', other: '# warnings' })

  const handleFix = isIdeWindow ? null : (picked: ReadonlyArray<ProblemFile>) => fixWithAgent(location, picked)

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex shrink-0 flex-col gap-1.5 px-2 pt-2 pb-1.5'>
        <div className='relative'>
          <Input
            value={filter.text}
            aria-label={t`Filter problems`}
            placeholder={t`Filter by file or message`}
            spellCheck={false}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setFilter({ text: event.target.value })}
            className='h-7 pr-14 text-[13px]'
          />
          <span className='absolute inset-y-0 right-1 flex items-center gap-0.5'>
            <OptionToggle
              label={t`Show errors`}
              icon={CircleXIcon}
              isOn={filter.errors}
              onChange={(isOn) => setFilter({ errors: isOn })}
            />
            <OptionToggle
              label={t`Show warnings`}
              icon={TriangleAlertIcon}
              isOn={filter.warnings}
              onChange={(isOn) => setFilter({ warnings: isOn })}
            />
          </span>
        </div>
        <div className='flex flex-wrap gap-1.5'>
          {isRunning ? (
            <Button size='xs' variant='outline' onClick={() => stopCheck(root)}>
              <Spinner className='size-3' />
              <Trans>Stop checking</Trans>
            </Button>
          ) : (
            <CheckButton location={location} />
          )}
          {handleFix && count > 0 ? (
            <Button size='xs' onClick={() => handleFix(shown)}>
              <Trans>Fix with an agent…</Trans>
            </Button>
          ) : null}
          {count > 0 ? <OpenInOneEditor command='excerpts.problems' onOpen={() => openProblems(shown)} /> : null}
        </div>
        <div className='flex flex-col gap-0.5 px-0.5 text-[12px] text-muted-foreground'>
          {total > 0 ? (
            <p aria-live='polite'>
              {count === total ? `${errorText}, ${warningText}` : t`${count} of ${total} problems`}
            </p>
          ) : null}
          {check ? <CheckNote root={root} check={check} /> : null}
        </div>
      </div>
      {total === 0 && !isRunning ? (
        <Empty className='flex-1 justify-start gap-2 p-4 pt-8'>
          <EmptyHeader>
            <EmptyTitle className='text-[13px]'>
              <Trans>No problems found</Trans>
            </EmptyTitle>
            <EmptyDescription className='text-[12px]'>
              <Trans>
                Language servers and linters report on the files you open. “Check the project” runs the project’s own
                TypeScript and cargo over all of it.
              </Trans>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ProblemList root={root} files={shown} onFix={handleFix} />
      )}
    </div>
  )
}
